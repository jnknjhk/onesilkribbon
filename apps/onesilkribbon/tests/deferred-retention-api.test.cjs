const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const strip = source => source
  .replace(/^'use client'\r?\n/, '')
  .replace(/^import .*$/gm, '')
  .replace(/^export (?=async function|function|const)/gm, '')

function loadRoute(file, bindings, exported) {
  return new Function(...Object.keys(bindings), strip(read(file)) + `;return {${exported}}`)(
    ...Object.values(bindings)
  )
}

function maintenanceHarness({ authorized = true, rpcResult = { data: null, error: null } } = {}) {
  const rpcCalls = []
  const audits = []
  const failedErrors = []
  const supabaseAdmin = {
    rpc: async (...args) => {
      rpcCalls.push(args)
      return typeof rpcResult === 'function' ? rpcResult(...args) : rpcResult
    },
    from(table) {
      const q = {
        select: () => q, eq: () => q, lt: () => q, in: () => q, order: () => q, limit: () => q,
        range: async () => ({ data: [], error: null }),
        then: (resolve, reject) => Promise.resolve({ data: [], error: null }).then(resolve, reject),
      }
      void table
      return q
    },
  }
  const { GET, POST } = loadRoute('admin/api/maintenance.js', {
    supabaseAdmin,
    verifyAdmin: async () => authorized ? { email: 'owner@example.test' } : null,
    errorResponse: (error, options) => {
      failedErrors.push({ error, options })
      return Response.json({ error: error.message || 'safe error' }, { status: options?.status || 500 })
    },
    REVENUE_STATUSES: ['paid', 'shipped', 'delivered'],
    fetchAll: async () => ({ data: [], error: null }),
    recordAdminAction: async (admin, action, payload) => { audits.push({ admin, action, payload }) },
    reconcileExpiredStripeReservations: async () => ({}),
  }, 'GET,POST')
  return { GET, POST, rpcCalls, audits, failedErrors }
}

const jsonRequest = body => ({ json: async () => body })
const COUNTS = {
  attemptsDeleted: 2,
  requestsDeleted: 3,
  emailSubjectsCleared: 4,
  emailRecipientsRedacted: 5,
}

test('maintenance POST pruneOperationalData calls RPC without ids, returns counts and records an audit log', async () => {
  const h = maintenanceHarness({ rpcResult: { data: COUNTS, error: null } })
  const response = await h.POST(jsonRequest({ action: 'pruneOperationalData' }))
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { success: true, counts: COUNTS })
  assert.deepEqual(h.rpcCalls, [['admin_prune_operational_data']])
  assert.deepEqual(h.audits, [{
    admin: { email: 'owner@example.test' },
    action: 'maintenance.prune_operational_data',
    payload: { detail: COUNTS },
  }])
  assert.doesNotMatch(JSON.stringify(h.audits), /@example\.(org|com)/)
})

test('maintenance POST pruneOperationalData requires admin auth and reports missing migration safely', async () => {
  const unauthorized = maintenanceHarness({ authorized: false, rpcResult: { data: COUNTS, error: null } })
  const denied = await unauthorized.POST(jsonRequest({ action: 'pruneOperationalData' }))
  assert.equal(denied.status, 401)
  assert.equal(unauthorized.rpcCalls.length, 0)
  assert.equal(unauthorized.audits.length, 0)

  for (const code of ['PGRST202', '42883']) {
    const missing = maintenanceHarness({ rpcResult: { data: null, error: { code, message: 'function not found' } } })
    const response = await missing.POST(jsonRequest({ action: 'pruneOperationalData' }))
    assert.equal(response.status, 503)
    assert.match((await response.json()).error, /2026-12-18-retention-cleanup\.sql/)
    assert.equal(missing.audits.length, 0)
  }

  const failing = maintenanceHarness({ rpcResult: { data: null, error: { code: 'XX000', message: 'database offline' } } })
  const failed = await failing.POST(jsonRequest({ action: 'pruneOperationalData' }))
  assert.equal(failed.status, 500)
  assert.equal(failing.failedErrors.length, 1)
  assert.equal(failing.audits.length, 0)
})

test('maintenance POST other actions still require selected ids', async () => {
  const h = maintenanceHarness()
  const response = await h.POST(jsonRequest({ action: 'deleteSessions', ids: [] }))
  assert.equal(response.status, 400)
  assert.deepEqual(await response.json(), { error: '没有选中任何记录' })
  assert.equal(h.rpcCalls.length, 0)
  assert.equal(h.audits.length, 0)
})

test('maintenance GET advertises retention policy periods used by the manual action', async () => {
  const h = maintenanceHarness()
  const response = await h.GET()
  assert.equal(response.status, 200)
  assert.deepEqual((await response.json()).retentionPolicy, {
    attemptsHours: 48,
    requestsDays: 30,
    emailSubjectMonths: 12,
    emailRecipientMonths: 24,
  })
})

test('settings maintenance UI exposes manual cleanup and explains the only automatic deletion', () => {
  const page = read('admin/pages/settings/SettingsPage.jsx')
  assert.match(page, /pruneOperationalData/)
  assert.match(page, /立即清理/)
  assert.match(page, /过期邮件与订阅日志清理/)
  assert.match(page, /每天 UTC 03:30/)
  assert.match(page, /除每天一次的隐私保留期日志清理/)
  assert.match(page, /系统不会自动删除任何东西/)
  assert.match(page, /deleted-customer@invalid/)
  assert.match(page, /订阅限流记录/)
  assert.match(page, /订阅验证请求/)
  assert.match(page, /订单、支付证据、客户记录和操作记录不会被自动删除/)
  assert.match(page, /不会删除订单、支付证据或操作记录/)
  assert.match(page, /这里列出需要你判断的数据。除每天一次的隐私保留期日志清理/)

  const audit = read('admin/pages/settings/AuditLog.jsx')
  assert.match(audit, /'maintenance\.prune_operational_data'/)
  assert.match(audit, /清理过期邮件与订阅日志/)
})

test('privacy policy states the actual operational log retention periods and that orders/payment evidence/audit logs stay', () => {
  const page = read('app/privacy/page.jsx')
  assert.match(page, /Last updated: December 2026/)
  assert.match(page, /order and payment records for 7 years/)
  assert.match(page, /48 hours/)
  assert.match(page, /30 days/)
  assert.match(page, /24 hours/)
  assert.match(page, /12 months/)
  assert.match(page, /24 months/)
  assert.match(page, /deleted-customer@invalid/)
  assert.match(page, /run automatically once a day as a scheduled privacy task/)
  assert.match(page, /do not delete orders, payment evidence or administrative audit logs/)
  assert.match(page, /Other records are not automatically deleted/)
})
