const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const strip = source => source.replace(/^import .*$/gm, '').replace(/^export /gm, '')
const helpers = new Function(strip(read('admin/api/_helpers.js')) +
  ';return { fetchAll, pageRange, isMissingRpc }')()

function loadCouponsGet(supabaseAdmin) {
  return new Function(
    'supabaseAdmin', 'verifyAdmin', 'recordAdminAction', 'errorResponse', 'fetchAll', 'pageRange', 'isMissingRpc',
    `${strip(read('admin/api/coupons.js'))};return GET`
  )(
    supabaseAdmin,
    async () => ({ email: 'owner@example.com' }),
    async () => {},
    (error, options) => Response.json({ error: error?.message || 'error' }, { status: options?.status || 500 }),
    helpers.fetchAll, helpers.pageRange, helpers.isMissingRpc
  )
}

const couponRows = [
  { id: '11111111-1111-4111-8111-111111111111', code: 'OSR-K8XM7PR4',
    description: 'Welcome discount for john_doe@example.com', active: true, max_uses: 1, uses_count: 1,
    expires_at: null, created_at: '2026-12-04T00:00:00Z', discount_type: 'percentage', discount_value: 10, min_order_gbp: 0 },
  { id: '22222222-2222-4222-8222-222222222222', code: 'SUMMER20',
    description: 'Summer sale', active: true, max_uses: null, uses_count: 0,
    expires_at: null, created_at: '2026-12-05T00:00:00Z', discount_type: 'percentage', discount_value: 20, min_order_gbp: 0 },
]

function legacyDb(rpcError) {
  const rpcCalls = []
  const fromCalls = []
  const tables = {
    coupons: couponRows,
    welcome_coupon_claims: [],
    checkout_reservations: [
      { order_number: 'o1', coupon_code: 'OSR-K8XM7PR4', created_at: '2026-12-05T00:00:00Z' },
      { order_number: 'o2', coupon_code: 'OSR-K8XM7PR4', created_at: '2026-12-06T00:00:00Z' },
      { order_number: 'o3', coupon_code: 'OSR-K8XM7PR4', created_at: '2026-12-03T00:00:00Z' },
    ],
    orders: [
      { order_number: 'o1', status: 'paid', discount_gbp: 2, total_gbp: 20, created_at: '2026-12-05T00:00:00Z' },
      { order_number: 'o2', status: 'pending', discount_gbp: 1, total_gbp: 10, created_at: '2026-12-06T00:00:00Z' },
      { order_number: 'o3', status: 'delivered', discount_gbp: 5, total_gbp: 50, created_at: '2026-12-03T00:00:00Z' },
    ],
  }
  const db = {
    rpc: async (name, args) => {
      rpcCalls.push({ name, args })
      return rpcError ? { data: null, error: rpcError } : { data: { coupons: [], total: 0, summary: {} }, error: null }
    },
    from(table) {
      const source = tables[table]
      if (!source) throw new Error('unexpected table ' + table)
      const sorted = list => table === 'coupons'
        ? [...list].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)) ||
          String(b.id).localeCompare(String(a.id)))
        : list
      const state = { table, filters: [] }
      const q = {
        select() { return q },
        order() { return q },
        eq(column, value) { state.filters.push(row => row[column] === value); return q },
        gte(column, value) { state.filters.push(row => Date.parse(row[column]) >= Date.parse(value)); return q },
        in(column, values) { state.filters.push(row => values.includes(row[column])); return q },
        range: async (from, to) => {
          fromCalls.push({ table, from, to })
          const data = sorted(source.filter(row => state.filters.every(fn => fn(row)))).slice(from, to + 1)
          return { data, error: null, count: data.length }
        },
        single: async () => ({
          data: source.find(row => state.filters.every(fn => fn(row))) || null,
          error: null,
        }),
        then(resolve, reject) {
          const data = sorted(source.filter(row => state.filters.every(fn => fn(row))))
          return Promise.resolve({ data, error: null }).then(resolve, reject)
        },
      }
      return q
    },
  }
  return { db, rpcCalls, fromCalls }
}

test('coupon list GET uses admin_coupon_page RPC and returns the UI response shape', async () => {
  const calls = []
  let fromCalled = false
  const db = {
    rpc: async (name, args) => {
      calls.push({ name, args })
      return {
        data: {
          coupons: [{ id: 'c1', code: 'SUMMER20', description: 'Summer sale', automatic: false, archived: false,
            maskedEmail: '', uses_count: 0, active: true }],
          total: 5,
          page: 2,
          pageSize: 2,
          totalPages: 3,
          summary: { total: 5, valid: 3, uses: 3, archived: 1 },
        },
        error: null,
      }
    },
    from: () => { fromCalled = true; throw new Error('table scan should not run when RPC works') },
  }
  const GET = loadCouponsGet(db)
  const response = await GET({
    url: 'https://admin.test/api/admin/coupons?filter=marketing&q=john_doe%40example.com%2C%0A&page=2&pageSize=2',
  })
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.deepEqual(body, {
    coupons: [{ id: 'c1', code: 'SUMMER20', description: 'Summer sale', automatic: false, archived: false,
      maskedEmail: '', uses_count: 0, active: true }],
    total: 5,
    page: 2,
    pageSize: 2,
    totalPages: 3,
    summary: { total: 5, valid: 3, uses: 3, archived: 1 },
  })
  assert.equal(fromCalled, false)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].name, 'admin_coupon_page')
  assert.equal(calls[0].args.p_filter, 'marketing')
  assert.equal(calls[0].args.p_q, 'john_doe@example.com')
  assert.equal(calls[0].args.p_limit, 2)
  assert.equal(calls[0].args.p_offset, 2)
  assert.ok(!Number.isNaN(Date.parse(calls[0].args.p_now)), 'now is sent as an ISO timestamp')

  const defaults = await GET({ url: 'https://admin.test/api/admin/coupons' })
  assert.equal(defaults.status, 200)
  assert.equal(calls[1].args.p_filter, 'current')
  assert.equal(calls[1].args.p_q, '')
  assert.equal(calls[1].args.p_limit, 30)
  assert.equal(calls[1].args.p_offset, 0)
})

test('coupon detail GET uses admin_coupon_detail RPC with server-side paging', async () => {
  const calls = []
  let fromCalled = false
  const payload = {
    email: 'john_doe@example.com',
    orders: [{ order_number: 'o2', status: 'paid', discount_gbp: 2, total_gbp: 20, created_at: '2026-12-05T00:00:00Z' }],
    total: 12,
    stats: { paid: 3, sales: 100.45, discounts: 10.05 },
  }
  const db = {
    rpc: async (name, args) => {
      calls.push({ name, args })
      return { data: payload, error: null }
    },
    from: () => { fromCalled = true; throw new Error('table scan should not run when RPC works') },
  }
  const GET = loadCouponsGet(db)
  const id = '11111111-1111-4111-8111-111111111111'
  const response = await GET({
    url: `https://admin.test/api/admin/coupons?id=${id}&pageSize=10&page=2`,
  })
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), payload)
  assert.equal(fromCalled, false)
  assert.deepEqual(calls, [{
    name: 'admin_coupon_detail',
    args: { p_id: id, p_limit: 10, p_offset: 10 },
  }])
})

test('coupon GET falls back to the previous implementation when the RPC migration is missing', async () => {
  for (const code of ['PGRST202', '42883']) {
    const { db, rpcCalls, fromCalls } = legacyDb({ code, message: 'function not found' })
    const GET = loadCouponsGet(db)
    const listResponse = await GET({ url: 'https://admin.test/api/admin/coupons?filter=current&page=1' })
    assert.equal(listResponse.status, 200, code)
    const list = await listResponse.json()
    assert.equal(rpcCalls.length, 1)
    assert.equal(rpcCalls[0].name, 'admin_coupon_page')
    assert.deepEqual(list.coupons.map(c => c.code), ['SUMMER20'])
    assert.equal(list.total, 1)
    assert.deepEqual(list.summary, { total: 2, valid: 1, uses: 1, archived: 1 })
    assert.ok(fromCalls.some(call => call.table === 'coupons'), 'legacy coupon query ran')

    const detailResponse = await GET({
      url: 'https://admin.test/api/admin/coupons?id=11111111-1111-4111-8111-111111111111&pageSize=1&page=1',
    })
    assert.equal(detailResponse.status, 200, code)
    const detail = await detailResponse.json()
    assert.equal(detail.email, 'john_doe@example.com')
    assert.equal(detail.total, 2, 'legacy detail drops reservations before the coupon creation time')
    assert.deepEqual(detail.stats, { paid: 1, sales: 20, discounts: 2 })
    assert.deepEqual(detail.orders.map(o => o.order_number), ['o2'])
    assert.equal(rpcCalls[1].name, 'admin_coupon_detail')
    assert.deepEqual(rpcCalls[1].args, {
      p_id: '11111111-1111-4111-8111-111111111111', p_limit: 1, p_offset: 0,
    })
  }
})

test('coupon GET still falls back when supabaseAdmin has no rpc client', async () => {
  const { db, fromCalls } = legacyDb(null)
  delete db.rpc
  const GET = loadCouponsGet(db)
  const response = await GET({ url: 'https://admin.test/api/admin/coupons?filter=all&page=1' })
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.deepEqual(body.coupons.map(c => c.code), ['SUMMER20', 'OSR-K8XM7PR4'])
  assert.ok(fromCalls.some(call => call.table === 'coupons'))
})

test('coupon GET surfaces non-missing RPC errors instead of silently scanning', async () => {
  let fromCalled = false
  const failing = {
    rpc: async () => ({ data: null, error: { code: 'XX000', message: 'database offline' } }),
    from: () => { fromCalled = true; throw new Error('should not fall back') },
  }
  const GET = loadCouponsGet(failing)
  const listResponse = await GET({ url: 'https://admin.test/api/admin/coupons?filter=current' })
  assert.equal(listResponse.status, 500)
  assert.equal((await listResponse.json()).error, 'database offline')
  const detailResponse = await GET({
    url: 'https://admin.test/api/admin/coupons?id=11111111-1111-4111-8111-111111111111&page=1',
  })
  assert.equal(detailResponse.status, 500)
  assert.equal((await detailResponse.json()).error, 'database offline')
  assert.equal(fromCalled, false)
})
