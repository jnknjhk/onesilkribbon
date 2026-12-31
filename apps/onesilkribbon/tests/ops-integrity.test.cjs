const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')

function manifestMigrations() {
  const text = read('supabase/migrations/MANIFEST.md')
  return [...text.matchAll(/^\|\s*\d+\s*\|\s*`([^`]+\.sql)`\s*\|/gm)].map(m => m[1])
}

function diskMigrations() {
  return fs.readdirSync(path.join(root, 'supabase/migrations')).filter(f => f.endsWith('.sql')).sort()
}

test('MANIFEST lists every migration exactly once, in a runnable order list', () => {
  const manifest = manifestMigrations()
  const disk = diskMigrations()
  assert.deepEqual([...manifest].sort(), disk)
  assert.equal(new Set(manifest).size, manifest.length, 'MANIFEST 里有重复文件')
  assert.ok(manifest.includes('2026-11-25-payment-disputes.sql'))
  assert.ok(manifest.includes('2026-11-25-customer-directory-and-erasure.sql'))
  // 已知的执行顺序依赖（文件名排序不成立）
  assert.ok(manifest.indexOf('2026-10-14-inventory-coupons.sql') > manifest.indexOf('2026-10-14-payment-reliability.sql'))
})

test('bootstrap test runs the same migrations as MANIFEST', () => {
  const source = read('tests/database-bootstrap.test.cjs')
  // The bootstrap test reads the manifest itself; a duplicated list would drift.
  assert.match(source, /read\('migrations\/MANIFEST\.md'\)/)
  const listed = [...source.matchAll(/'([0-9][^']*\.sql)'/g)].map(m => m[1])
  assert.deepEqual(listed, [])
})

test('backup and restore share one table list and include money/audit tables', async () => {
  const { TABLES } = await import('../scripts/backup-tables.mjs')
  const names = TABLES.map(t => t.name)
  for (const required of [
    'orders', 'order_items', 'products', 'product_skus',
    'payment_refunds', 'payment_disputes', 'payment_receipts',
    'refund_requests', 'admin_audit_log', 'checkout_requests',
  ]) {
    assert.ok(names.includes(required), `备份清单缺少 ${required}`)
  }
  assert.equal(new Set(names).size, names.length, '备份清单有重复表')

  assert.match(read('scripts/backup-export.mjs'), /from '\.\/backup-tables\.mjs'/)
  assert.match(read('scripts/restore-import.mjs'), /from '\.\/backup-tables\.mjs'/)
})

test('escapeLike neutralises SQL and PostgREST wildcards', () => {
  const source = read('admin/api/_helpers.js').replace(/^export /gm, '')
  const { escapeLike } = new Function(source + ';return { escapeLike }')()
  assert.equal(escapeLike('a*b_c%d\\e@x.com'), 'a\\*b\\_c\\%d\\\\e@x.com')
  assert.equal(escapeLike(null), '')
})

function loadRoute(file, bindings, names) {
  const source = read(file).replace(/^import .*$/gm, '').replace(/^export /gm, '')
  return new Function(...Object.keys(bindings), source + `;return {${names}}`)(...Object.values(bindings))
}

const errorResponse = (error, options) => Response.json(
  { error: error?.message || 'error', tag: options?.tag },
  { status: options?.status || 500 }
)
const jsonRequest = body => ({ json: async () => body })

test('route wrappers stay wired at module boundaries', () => {
  // 路由层必须把 PATCH 暴露出去，否则后台按钮 405
  assert.match(read('app/api/admin/subscribers/route.js'), /export \{ GET, PATCH \}/)
})

test('customers list reads customer_directory and customer lookup escapes LIKE wildcards', async () => {
  const calls = []
  const supabaseAdmin = { from(table) {
    const state = { table, ilike: [] }
    calls.push(state)
    const q = {
      select: () => q,
      neq: () => q, or: () => q, not: () => q, is: () => q, order: () => q, range: () => q, limit: () => q,
      eq: () => q,
      ilike: (column, value) => { state.ilike.push([column, value]); return q },
      maybeSingle: async () => ({ data: null, error: null }),
      then: (resolve, reject) => Promise.resolve({
        data: table === 'customer_directory'
          ? [{ email: 'buyer@example.test', name: 'Buyer', city: 'London', country: 'GB', orders: 1, spent: '20.00', last_order: '2026-01-01', user_id: null, has_account: false, subscribed: true }]
          : [],
        error: null,
        count: 1,
      }).then(resolve, reject),
    }
    return q
  } }
  const { GET } = loadRoute('admin/api/customers.js', {
    supabaseAdmin, verifyAdmin: async () => ({ email: 'admin@example.test' }), errorResponse,
    cleanSearch: value => value, escapeLike: value => String(value).replace(/[\\%_*]/g, char => '\\' + char),
    pageRange: () => ({ page: 1, pageSize: 30, from: 0, to: 29 }),
    planErasure: async () => ({}), eraseCustomer: async () => ({ ok: true }),
    ERASED_EMAIL: 'deleted-customer@invalid', recordAdminAction: async () => {}, auditEmail: value => value,
  }, 'GET')
  const list = await GET(new Request('https://onesilkribbon.test/api/admin/customers'))
  assert.equal(list.status, 200)
  const body = await list.json()
  assert.equal(body.customers[0].email, 'buyer@example.test')
  assert.ok(calls.some(call => call.table === 'customer_directory'))

  calls.length = 0
  const detail = await GET(new Request('https://onesilkribbon.test/api/admin/customers?email=a*b_c%25d%5Ce@x.com'))
  assert.equal(detail.status, 404)
  const ordersCall = calls.find(call => call.table === 'orders')
  assert.deepEqual(ordersCall.ilike, [['customer_email', 'a\\*b\\_c\\%d\\\\e@x.com']])
})

test('admin subscriber PATCH clears verification state on unsubscribe and records the action', async () => {
  const run = async ({ id, email, unsubscribed, found = [{ id: 'sub-1', email: 'buyer@example.test', status: 'unsubscribed' }], fail = false, authorized = true }) => {
    const updates = []
    const actions = []
    const inserts = []
    const legacyDeletes = []
    let filters = {}
    let table = null
    const supabaseAdmin = { from(name) {
      if (!table) table = name
      let operation = null
      const q = {
        update: row => { operation = 'update'; updates.push(row); return q },
        insert: row => { operation = 'insert'; inserts.push(row); return q },
        delete: () => { operation = 'delete'; legacyDeletes.push(name); return q },
        ilike: (column, value) => { filters[column] = value; return q },
        select: () => q,
        eq: (column, value) => { filters[column] = value; return q },
        limit: async () => {
          if (operation === 'insert') {
            return { data: [{ id: 'sub-new', email: inserts.at(-1).email, status: inserts.at(-1).status }], error: null }
          }
          return { data: fail ? null : found, error: fail ? new Error('db down') : null }
        },
      }
      return q
    } }
    const { PATCH } = loadRoute('admin/api/subscribers.js', {
      supabaseAdmin, verifyAdmin: async () => authorized ? { email: 'admin@example.test' } : null,
      errorResponse, fetchAll: async () => ({ data: [] }), escapeLike: value => value,
      auditEmail: value => 'hash:' + value,
      recordAdminAction: async (...args) => actions.push(args),
      normalizeEmail: value => String(value || '').trim().toLowerCase(),
    }, 'PATCH')
    const response = await PATCH(jsonRequest({ id, email, unsubscribed }))
    return { response, updates, actions, inserts, legacyDeletes, table, filters, body: await response.json() }
  }
  const unsub = await run({ email: ' Buyer@Example.test ', unsubscribed: true })
  assert.equal(unsub.response.status, 200)
  assert.equal(unsub.table, 'subscribers')
  assert.deepEqual(unsub.filters, { email: 'buyer@example.test' })
  assert.deepEqual(unsub.updates, [{
    status: 'unsubscribed', verified: false, verify_token: null, token_expires_at: null,
  }])
  assert.deepEqual(unsub.legacyDeletes, ['newsletter_subscribers'])
  assert.deepEqual(unsub.actions, [[{ email: 'admin@example.test' }, 'subscriber.unsubscribe', {
    targetType: 'subscriber', targetId: 'sub-1', detail: { email: 'hash:buyer@example.test' },
  }]])

  const resub = await run({ id: 'sub-1', unsubscribed: false })
  assert.deepEqual(resub.updates, [{ status: 'active', verified: true }])
  assert.equal(resub.actions[0][1], 'subscriber.resubscribe')
  assert.equal((await run({ id: 'sub-1', unsubscribed: true, found: [], authorized: true })).response.status, 404)
  const legacy = await run({ email: 'legacy@example.test', unsubscribed: true, found: [] })
  assert.equal(legacy.response.status, 200)
  assert.deepEqual(legacy.inserts, [{ email: 'legacy@example.test', status: 'unsubscribed', verified: false, verify_token: null, token_expires_at: null, source: 'newsletter_subscribers' }])
  assert.equal((await run({ email: 'x@example.test', unsubscribed: true, fail: true })).response.status, 500)
  assert.equal((await run({ email: 'x@example.test', unsubscribed: true, authorized: false })).response.status, 401)
  assert.equal((await run({ unsubscribed: true })).response.status, 400)
})

test('unsubscribe POST records the opt-out even for contacts missing from subscribers', async () => {
  const { NextResponse } = require('next/server')
  const run = async (existing = true) => {
    const calls = []
    const updates = []
    const inserts = []
    const supabaseAdmin = { from(table) {
      const state = { table }
      calls.push(state)
      const q = {
        update: row => { updates.push({ table, row }); return q },
        select: () => q, eq: () => q,
        insert: row => { inserts.push({ table, row }); return q },
        delete: () => { state.deleted = true; return q },
        then: (resolve, reject) => Promise.resolve(
          table === 'subscribers' ? { data: existing ? [{ id: 'sub-1' }] : [], error: null } : { error: null }
        ).then(resolve, reject),
      }
      return q
    } }
    const { POST } = loadRoute('app/api/unsubscribe/route.js', {
      publicOrigin: () => 'https://onesilkribbon.test', NextResponse, supabaseAdmin,
      resolveUnsubscribeEmail: async (_token, email) => String(email || '').trim().toLowerCase(),
    }, 'POST')
    const response = await POST(new Request('https://onesilkribbon.test/api/unsubscribe?email=Buyer%40Example.test&token=ok', {
      method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'List-Unsubscribe=One-Click',
    }))
    return { response, calls, updates, inserts, body: await response.json() }
  }
  const first = await run(true)
  assert.equal(first.response.status, 200)
  assert.deepEqual(first.body, { ok: true })
  assert.deepEqual(first.updates, [{ table: 'subscribers', row: {
    status: 'unsubscribed', verified: false, verify_token: null, token_expires_at: null,
  } }])
  assert.ok(first.calls.some(call => call.table === 'newsletter_subscribers' && call.deleted))
  assert.equal(first.inserts.length, 0)

  const missing = await run(false)
  assert.equal(missing.response.status, 200)
  assert.deepEqual(missing.inserts, [{ table: 'subscribers', row: {
    email: 'buyer@example.test', status: 'unsubscribed', verified: false, source: 'unsubscribe',
  } }])
})

test('stripe and PayPal dispute webhooks forward verified disputes to the notifier', async () => {
  const stripeNotified = []
  const supabaseAdmin = { from(table) {
    const q = {
      select: () => q, eq: () => q,
      maybeSingle: async () => {
        if (table === 'payment_receipts') return { data: { order_number: 'OSR-1' }, error: null }
        if (table === 'orders') return { data: { order_number: 'OSR-1', total_gbp: 20, status: 'paid', payment_method: 'stripe' }, error: null }
        return { data: null, error: null }
      },
    }
    return q
  } }
  const Stripe = class {
    constructor() {
      this.webhooks = { constructEvent: () => ({ type: 'charge.dispute.created', data: { object: {} } }) }
    }
  }
  const { POST: stripePost } = loadRoute('app/api/stripe/webhook/route.js', {
    Stripe, supabaseAdmin, errorResponse,
    recordPayment: async () => {}, recordExternalRefund: async () => {}, prepareOrder: async () => {},
    completeOrder: async () => {}, deliverNotifications: async () => {}, stripeProviderScope: () => '0'.repeat(64),
    mapStripeDispute: () => ({ provider: 'stripe', disputeId: 'dp_1', paymentId: 'pi_1', orderNumber: null }),
    recordAndNotifyDispute: async input => { stripeNotified.push(input) },
  }, 'POST')
  const stripeResponse = await stripePost({
    text: async () => '', headers: new Headers({ 'stripe-signature': 'sig' }),
  })
  assert.equal(stripeResponse.status, 200)
  assert.deepEqual(stripeNotified, [{ provider: 'stripe', disputeId: 'dp_1', paymentId: 'pi_1', orderNumber: 'OSR-1' }])

  const paypalNotified = []
  const paypalDb = { from(table) {
    const q = {
      select: () => q, eq: () => q,
      maybeSingle: async () => {
        if (table === 'payment_receipts') return { data: { order_number: 'OSR-PP' }, error: null }
        if (table === 'orders') return { data: { order_number: 'OSR-PP', total_gbp: 20, status: 'paid', payment_method: 'paypal' }, error: null }
        return { data: null, error: null }
      },
    }
    return q
  } }
  const { POST: paypalPost } = loadRoute('app/api/paypal/webhook/route.js', {
    supabaseAdmin: paypalDb, errorResponse,
    recoverPayPal: async () => {}, recordExternalRefund: async () => {},
    PAYPAL_BASE: 'https://paypal.test', getPayPalToken: async () => 'token',
    process: { env: { PAYPAL_WEBHOOK_ID: 'wh', PAYPAL_MODE: 'sandbox' } },
    fetch: async url => String(url).includes('verify-webhook-signature')
      ? Response.json({ verification_status: 'SUCCESS' })
      : Response.json({}),
    mapPayPalDispute: () => ({ provider: 'paypal', disputeId: 'pp-1', paymentId: 'CAP-1', orderNumber: null }),
    recordAndNotifyDispute: async input => { paypalNotified.push(input) },
  }, 'POST')
  const event = { id: 'evt-1', event_type: 'CUSTOMER.DISPUTE.CREATED', resource: {} }
  const paypalResponse = await paypalPost({
    json: async () => event,
    headers: new Headers({
      'paypal-auth-algo': 'SHA256withRSA', 'paypal-cert-url': 'https://api.sandbox.paypal.com/v1/notifications/certs/CERT-1',
      'paypal-transmission-id': 't', 'paypal-transmission-sig': 's', 'paypal-transmission-time': new Date().toISOString(),
    }),
  })
  assert.equal(paypalResponse.status, 200)
  assert.deepEqual(paypalNotified, [{ provider: 'paypal', disputeId: 'pp-1', paymentId: 'CAP-1', orderNumber: 'OSR-PP' }])
})

test('admin send-email adds unsubscribe headers/footer and audits only metadata', async () => {
  const sent = []
  const actions = []
  const unsubscribe = []
  const { POST } = loadRoute('app/api/admin/send-email/route.js', {
    isErased: order => order?.customer_email === 'deleted-customer@invalid',
    verifyAdmin: async () => ({ email: 'admin@example.test' }),
    siteConfig: { brand: 'Test Shop', tagline: 'Silk', ownerEmail: 'owner@example.test', siteUrl: 'https://shop.example.test' },
    supabaseAdmin: { from: () => {
      const q = {
        select: () => q, eq: () => q,
        maybeSingle: async () => ({ data: null, error: null }),
      }
      return q
    } },
    errorResponse,
    escapeHtml: value => value,
    sendEmail: async message => { sent.push(message) },
    unsubscribeFooter: url => `<footer data-unsubscribe="${url}">Unsubscribe</footer>`,
    normalizeEmail: value => String(value || '').trim().toLowerCase(),
    prepareUnsubscribeLinks: async (recipient, siteUrl) => {
      unsubscribe.push({ recipient, siteUrl })
      const url = `${siteUrl}/unsubscribe?token=${'a'.repeat(64)}`
      return {
        token: 'a'.repeat(64),
        pageUrl: url,
        apiUrl: `${siteUrl}/api/unsubscribe?token=${'a'.repeat(64)}`,
        headers: {
          'List-Unsubscribe': `<${siteUrl}/api/unsubscribe?token=${'a'.repeat(64)}>`,
          'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
        },
      }
    },
    auditEmail: value => 'email-hash:' + value,
    recordAdminAction: async (...args) => { actions.push(args) },
    validateEmailAttachments: () => null,
    validateEmailAttachmentDetails: () => null,
    validateEmailAttachmentContents: () => null,
    prepareEmailAttachmentUploads: async () => ({}),
    readEmailAttachments: async () => [],
    removeEmailAttachmentUploads: async () => {},
    validEmailAttachmentIds: () => true,
  }, 'POST')
  const response = await POST(new Request('https://shop.example.test/api/admin/send-email', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ to: 'Buyer@Example.test', subject: 'Private subject', body: 'Hello' }),
  }))
  assert.equal(response.status, 200)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].to, 'buyer@example.test')
  assert.deepEqual(sent[0].headers, {
    'List-Unsubscribe': `<https://shop.example.test/api/unsubscribe?token=${'a'.repeat(64)}>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  })
  assert.match(sent[0].html, new RegExp(`<footer data-unsubscribe="https://shop\\.example\\.test/unsubscribe\\?token=${'a'.repeat(64)}">`))
  assert.deepEqual(unsubscribe, [{ recipient: 'buyer@example.test', siteUrl: 'https://shop.example.test' }])
  assert.deepEqual(actions, [[{ email: 'admin@example.test' }, 'email.send', {
    targetType: 'email', targetId: 'email-hash:buyer@example.test',
    detail: { attachments: 0, linkedOrder: false, subjectLength: 'Private subject'.length },
  }]])
  assert.doesNotMatch(JSON.stringify(actions), /Private subject/)
})

test('payment recovery route still responds when the disputes table is missing', async () => {
  const supabaseAdmin = {
    from(table) {
      const result = table === 'payment_disputes'
        ? { data: null, error: { code: 'PGRST205', message: 'Could not find the table' } }
        : { data: [], error: null }
      const q = {
        select: () => q, eq: () => q, is: () => q, or: () => q, order: () => q, limit: () => q,
        then: (resolve, reject) => Promise.resolve(result).then(resolve, reject),
      }
      return q
    },
    rpc: async () => ({ data: [], error: null }),
  }
  const { GET } = loadRoute('app/api/admin/payment-recovery/route.js', {
    verifyAdmin: async () => ({ email: 'owner@example.test' }), supabaseAdmin,
    fetchAll: async query => {
      const result = await query()
      return { data: result?.data || [], error: result?.error || null }
    },
    isMissingRelation: error => ['PGRST205', '42P01'].includes(error?.code),
    isMissingRpc: error => ['PGRST202', '42883'].includes(error?.code),
    errorResponse, disputeAlertState: () => 'pending',
    completeOrder: async () => {}, deliverNotifications: async () => {}, recoverPayPal: async () => {},
    reconcileStripeReservation: async () => {}, retryDisputeAlert: async () => {},
  }, 'GET')
  const response = await GET()
  assert.equal(response.status, 200)
  assert.deepEqual((await response.json()).disputes, [])
})

test('CI builds against an isolated Supabase database without production credentials', () => {
  const ci = read('../../.github/workflows/ci.yml')
  assert.doesNotMatch(ci, /跳过构建/)
  assert.doesNotMatch(ci, /secrets\.(NEXT_PUBLIC_)?SUPABASE_/)
  assert.match(ci, /SUPABASE_INTERNAL_URL=http:\/\/127\.0\.0\.1:15421/)
  assert.match(ci, /migrations\/MANIFEST\.md/)
  assert.match(ci, /run: npm run build -w apps\/onesilkribbon/)
  assert.match(ci, /run: npm run test:coverage/)
  // 定时巡检只测公开页，不把生产后台账号或失败快照放进 CI。
  assert.doesNotMatch(ci, /E2E_ADMIN_(EMAIL|PASSWORD)/)
  assert.doesNotMatch(ci, /upload-artifact/)
  assert.match(ci, /E2E_PROD_SMOKE/)
  const playwright = read('playwright.config.js')
  assert.match(playwright, /trace: prodSmoke \? 'off' : 'on-first-retry'/)
  assert.match(playwright, /screenshot: prodSmoke \? 'off' : 'only-on-failure'/)
})

test('deployment docs cover the required environment variables', () => {
  const deploy = read('DEPLOY.md')
  for (const key of [
    'ADMIN_EMAILS', 'RESEND_API_KEY', 'EMAIL_FROM', 'UNSUBSCRIBE_SECRET',
    'NEXT_PUBLIC_SENTRY_DSN', 'STRIPE_WEBHOOK_SECRET', 'PAYPAL_WEBHOOK_ID',
  ]) {
    assert.match(deploy, new RegExp(key))
  }
  assert.doesNotMatch(deploy, /最后执行 `2026-11-06-pii-erasure-and-order-closing\.sql`/)
  assert.match(deploy, /restore-import|npm run restore/)
})
