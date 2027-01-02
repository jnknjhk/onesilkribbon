const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { NextRequest, NextResponse } = require('next/server')
const { publicOrigin } = require('../lib/public-origin.js')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const strip = source => source
  .replace(/^'use client'\r?\n/, '')
  .replace(/^import .*$/gm, '')
  .replace(/^export (?=const |function |async function)/gm, '')
function loadSource(file, bindings, exported) {
  return new Function(...Object.keys(bindings), strip(read(file)) + `;return ${exported}`)(...Object.values(bindings))
}
function helpers() {
  return new Function(strip(read('admin/api/_helpers.js')) + ';return { fetchAll, pageRange }')()
}

// ── #55 customer order detail includes discount_gbp ──────────────────────────
test('#55 customer order detail selects discount_gbp without leaking internal fields', async () => {
  const stored = {
    id: 'order-1', order_number: 'OSR-1', status: 'paid', subtotal_gbp: '20.00',
    discount_gbp: '5.00', shipping_gbp: '0.00', total_gbp: '15.00', notes: 'PRIVATE', payment_intent_id: 'pi_private',
  }
  const calls = []
  const db = {
    from(table) {
      const call = { table, columns: '' }
      calls.push(call)
      const q = {
        select: columns => { call.columns = columns; return q },
        eq: () => q, order: () => q,
        maybeSingle: async () => ({
          data: table === 'orders'
            ? Object.fromEntries(call.columns.split(',').map(key => [key, stored[key]]))
            : [],
          error: null,
        }),
        then: (resolve, reject) => Promise.resolve({ data: [], error: null }).then(resolve, reject),
      }
      return q
    },
  }
  const { GET } = loadSource('app/api/user/orders/route.js', {
    supabaseAdmin: db, getUser: async () => ({ id: 'user-1' }), errorResponse: () => Response.json({}, { status: 500 }),
    claimGuestOrders: async () => 0, currentShipment: (events) => events,
  }, '{ GET }')
  const response = await GET({ url: 'https://example.test/api/user/orders?id=order-1' })
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.order.discount_gbp, '5.00')
  assert.equal(body.order.notes, undefined)
  assert.equal(body.order.payment_intent_id, undefined)
  assert.match(calls[0].columns, /discount_gbp/)
})

// ── #58 OrderDetail refund restock unit for fractional fabric metres ─────────
test('#58 refund toast uses metres for fractional fabric restocks and pieces otherwise', () => {
  const source = read('admin/pages/orders/OrderDetail.jsx')
  assert.match(source, /function RefundModal\(\{ order, items = \[\],(?: refunds = \[\],)? onClose, onDone \}\)/)
  assert.match(source, /<RefundModal order=\{order\} items=\{items\}/)
  assert.match(source, /hasFractionalQuantity/)
  assert.match(source, /!Number\.isInteger\(qty\)/)
  assert.match(source, /'米' : '件'/)
  assert.doesNotMatch(source, /已加回 \$\{res\.restocked\.ok\} 件库存/)
})

// ── #74 expired Stripe reservation sweep is invoked from admin recovery ──────
test('#74 payment recovery and maintenance GET invoke reconcileExpiredStripeReservations', async () => {
  const calls = []
  const paymentMock = {
    from: () => {
      const q = {
        select: () => q, eq: () => q, is: () => q, or: () => q, order: () => q, limit: () => q,
        range: async () => ({ data: [], error: null }),
        then: (resolve, reject) => Promise.resolve({ data: [], error: null }).then(resolve, reject),
      }
      return q
    },
    rpc: async () => ({ data: [], error: null }),
  }
  const paymentRecovery = loadSource('app/api/admin/payment-recovery/route.js', {
    verifyAdmin: async () => ({ email: 'owner@example.test' }),
    supabaseAdmin: paymentMock,
    fetchAll: async query => { const result = await query(); return { data: result?.data || [], error: result?.error || null } },
    isMissingRelation: error => ['PGRST205', '42P01'].includes(error?.code),
    isMissingRpc: error => ['PGRST202', '42883'].includes(error?.code),
    errorResponse: (err, options) => Response.json({ error: err.message }, { status: options?.status || 500 }),
    disputeAlertState: () => 'pending',
    completeOrder: async () => {}, deliverNotifications: async () => {}, recoverPayPal: async () => {},
    reconcileStripeReservation: async () => {},
    reconcileExpiredStripeReservations: async () => { calls.push('payment-recovery'); return {} },
    retryDisputeAlert: async () => {},
  }, '{ GET }')
  const response = await paymentRecovery.GET()
  assert.equal(response.status, 200)
  assert.deepEqual(calls, ['payment-recovery'])

  const maintenanceDb = {
    from() {
      const q = {
        select: () => q, eq: () => q, lt: () => q, in: () => q, order: () => q,
        range: async () => ({ data: [], error: null }),
        then: (resolve, reject) => Promise.resolve({ data: [], error: null }).then(resolve, reject),
      }
      return q
    },
  }
  const { GET: maintenanceGet } = loadSource('admin/api/maintenance.js', {
    supabaseAdmin: maintenanceDb,
    verifyAdmin: async () => ({ email: 'owner@example.test' }),
    errorResponse: (err) => { throw err },
    REVENUE_STATUSES: ['paid', 'shipped', 'delivered'],
    fetchAll: helpers().fetchAll,
    recordAdminAction: async () => {},
    reconcileExpiredStripeReservations: async () => { calls.push('maintenance'); return {} },
  }, '{ GET }')
  const maintenanceResponse = await maintenanceGet()
  assert.equal(maintenanceResponse.status, 200)
  assert.deepEqual(calls, ['payment-recovery', 'maintenance'])
})

// ── #76 cancel redirects use publicOrigin(request) (www + slash safety) ──────
test('#76 checkout cancel redirects reuse publicOrigin for www hosts and trailing-slash env', async t => {
  const previousSite = process.env.NEXT_PUBLIC_SITE_URL
  t.after(() => {
    if (previousSite === undefined) delete process.env.NEXT_PUBLIC_SITE_URL
    else process.env.NEXT_PUBLIC_SITE_URL = previousSite
  })
  process.env.NEXT_PUBLIC_SITE_URL = 'https://onesilkribbon.com/'
  const { checkoutCancelRedirect } = loadSource('lib/checkout-cancel-response.js', {
    NextResponse, publicOrigin, verifyCancelProof: () => true,
  }, '({ checkoutCancelRedirect })')
  const wwwRequest = new NextRequest('https://internal:3100/api/stripe/cancel?order=OSR-1&proof=x', {
    headers: { host: 'www.onesilkribbon.com' },
  })
  let response = checkoutCancelRedirect('cancelled', wwwRequest)
  assert.equal(response.headers.get('location'), 'https://www.onesilkribbon.com/checkout?payment_error=cancelled')
  assert.ok(!response.headers.get('location').includes('//checkout'))

  process.env.NEXT_PUBLIC_SITE_URL = 'https://staging.example/'
  response = checkoutCancelRedirect('cancelled', new NextRequest('https://internal:3100/api/stripe/cancel'))
  assert.equal(response.headers.get('location'), 'https://staging.example/checkout?payment_error=cancelled')

  // Both cancel routes pass the request through so www stays on the same origin.
  process.env.NEXT_PUBLIC_SITE_URL = 'https://onesilkribbon.com/'
  for (const file of ['app/api/stripe/cancel/route.js', 'app/api/paypal/cancel/route.js']) {
    const source = read(file)
    assert.match(source, /checkoutCancelRedirect\([^)]*req\)/, file)
  }
  const stripeSource = strip(read('app/api/stripe/cancel/route.js'))
  const { GET } = new Function('NextResponse', 'publicOrigin', 'checkoutCancelOrder', 'checkoutCancelRedirect', 'reconcileStripeReservation',
    stripeSource + ';return { GET }')(
    NextResponse, publicOrigin, () => 'OSR-1', checkoutCancelRedirect, async () => ({ status: 'cancelled' }),
  )
  response = await GET(wwwRequest)
  assert.equal(response.headers.get('location'), 'https://www.onesilkribbon.com/checkout?payment_error=cancelled')
})

// ── #77 refunded/cancelled order confirmation states ─────────────────────────
test('#77 order confirmed client renders refunded and cancelled states without thank-you copy', () => {
  const source = read('app/order-confirmed/OrderConfirmedClient.jsx')
  assert.match(source, /refunded: 'Your payment was refunded'/)
  assert.match(source, /cancelled: 'This order was cancelled'/)
  assert.match(source, /TERMINAL_STATUS_COPY/)
  assert.match(source, /status === 'refunded'/)
  assert.match(source, /status === 'cancelled'/)
  assert.match(source, /Your payment was refunded — no further action is required/)
  assert.match(source, /This order was cancelled/)
  assert.match(source, /if \(status !== 'confirmed'\) return/)
})

// ── #99 coupon list pagination/filtering best-effort ─────────────────────────
function couponDb(rows) {
  const state = { rangeCalls: [], claimQueries: [], couponQueries: [] }
  function sortRows(list) {
    return [...list].sort((a, b) => {
      const byDate = String(b.created_at).localeCompare(String(a.created_at))
      return byDate || String(b.id).localeCompare(String(a.id))
    })
  }
  return {
    state,
    from(table) {
      if (table === 'coupons') {
        const query = { columns: null, filters: [], orExpr: null }
        state.couponQueries.push(query)
        const q = {
          select(columns, options) {
            query.columns = columns
            query.options = options
            return q
          },
          order() { return q },
          gt(column, value) { query.filters.push(row => Number(row[column]) > Number(value)); return q },
          lt(column, value) { query.filters.push(row => row[column] != null && Date.parse(row[column]) < Date.parse(value)); return q },
          or(expression) {
            query.orExpr = expression
            const match = /code\.ilike\.%([^%,]+)%/.exec(expression || '')
            const term = (match?.[1] || '').toLowerCase()
            query.filters.push(row => {
              if (row.code.toLowerCase().includes(term)) return true
              return /^Welcome discount for /i.test(row.description || '') && row.description.toLowerCase().includes(term)
            })
            return q
          },
          range(from, to) {
            state.rangeCalls.push({ columns: query.columns, from, to, or: query.orExpr })
            const filtered = sortRows(rows).filter(row => query.filters.every(fn => fn(row)))
            return Promise.resolve({ data: filtered.slice(from, to + 1), error: null, count: filtered.length })
          },
        }
        return q
      }
      if (table === 'welcome_coupon_claims') {
        return {
          select: () => ({
            in: async (column, values) => {
              state.claimQueries.push({ column, values })
              return { data: [], error: null }
            },
          }),
        }
      }
      throw new Error('unexpected table ' + table)
    },
  }
}

test('#99 coupon list paginates and filters in the database, querying claims only for the page', async () => {
  const now = Date.now()
  const rows = [
    { id: '1', code: 'OSR-ABC12345', description: 'Welcome discount for a@example.com', active: true, max_uses: 1,
      uses_count: 1, expires_at: null, created_at: '2026-12-05T00:00:00Z', discount_type: 'percentage', discount_value: 10, min_order_gbp: 0 },
    { id: '2', code: 'SUMMER20', description: 'Summer sale', active: true, max_uses: null,
      uses_count: 0, expires_at: null, created_at: '2026-12-04T00:00:00Z', discount_type: 'percentage', discount_value: 20, min_order_gbp: 0 },
    { id: '3', code: 'SAVE10', description: 'Discount', active: true, max_uses: 2,
      uses_count: 1, expires_at: null, created_at: '2026-12-03T00:00:00Z', discount_type: 'fixed', discount_value: 5, min_order_gbp: 0 },
    { id: '4', code: 'WELCOME-' + 'A'.repeat(32), description: 'Welcome discount', active: true, max_uses: 1,
      uses_count: 0, expires_at: null, created_at: '2026-12-02T00:00:00Z', discount_type: 'percentage', discount_value: 10, min_order_gbp: 0 },
    { id: '5', code: 'FALL20', description: 'Autumn sale', active: true, max_uses: 1,
      uses_count: 1, expires_at: new Date(now - 86400000).toISOString(), created_at: '2026-12-01T00:00:00Z', discount_type: 'percentage', discount_value: 20, min_order_gbp: 0 },
  ]
  const db = couponDb(rows)
  const { GET } = loadSource('admin/api/coupons.js', {
    supabaseAdmin: db,
    verifyAdmin: async () => ({ email: 'owner@example.test' }),
    recordAdminAction: async () => {},
    errorResponse: (err, options) => Response.json({ error: err.message }, { status: options?.status || 500 }),
    fetchAll: helpers().fetchAll,
    pageRange: helpers().pageRange,
  }, '{ GET }')

  const response = await GET({ url: 'https://admin.test/api/admin/coupons?filter=all&page=2&pageSize=2' })
  assert.equal(response.status, 200)
  const data = await response.json()
  assert.equal(data.total, 5)
  assert.equal(data.page, 2)
  assert.equal(data.totalPages, 3)
  assert.deepEqual(data.coupons.map(c => c.code), ['SAVE10', 'WELCOME-' + 'A'.repeat(32)])
  assert.deepEqual(data.summary, { total: 5, valid: 3, uses: 3, archived: 1 })
  assert.deepEqual(db.state.claimQueries, [{ column: 'coupon_code', values: ['SAVE10'] }])
  const pageQuery = db.state.couponQueries.find(q => q.columns === '*')
  assert.equal(pageQuery.options?.count, 'exact')
  assert.ok(db.state.rangeCalls.some(call => call.columns === '*' && call.from === 2 && call.to === 3))

  // used filter pushes the predicate to PostgREST and paginates there.
  const usedResponse = await GET({ url: 'https://admin.test/api/admin/coupons?filter=used&page=1&pageSize=2' })
  assert.equal(usedResponse.status, 200)
  const used = await usedResponse.json()
  assert.equal(used.total, 3)
  assert.deepEqual(used.coupons.map(c => c.code), ['OSR-ABC12345', 'SAVE10'])

  // current + q can be pushed down because search includes archived rows.
  const searchResponse = await GET({ url: 'https://admin.test/api/admin/coupons?filter=current&q=summer&page=1&pageSize=1' })
  assert.equal(searchResponse.status, 200)
  const searched = await searchResponse.json()
  assert.equal(searched.total, 1)
  assert.deepEqual(searched.coupons.map(c => c.code), ['SUMMER20'])
  assert.ok(db.state.rangeCalls.some(call => call.columns === '*' && call.or && call.or.includes('summer')))
})

// ── #100/#106 journal & site-image audit calls, labels and Chinese errors ────
test('#100 journal and site-image writes record audit actions and #106 uses Chinese route errors', async () => {
  const audits = []
  let fail = false
  const journalDb = {
    from: () => {
      const q = {
        insert: () => q, update: () => q, delete: () => q, eq: () => q, select: () => q,
        single: () => q,
        then: (resolve, reject) => Promise.resolve(fail ? { error: { code: 'TEST' } } : { data: { id: 'post-1' }, error: null }).then(resolve, reject),
      }
      return q
    },
  }
  const { isAllowedImageUrl } = loadSource('admin/api/_helpers.js', {}, '{ isAllowedImageUrl }')
  const { POST: journalPost } = loadSource('admin/api/journal.js', {
    supabase: journalDb, verifyAdmin: async () => ({ email: 'owner@example.test' }),
    errorResponse: () => Response.json({ error: 'retry' }, { status: 500 }),
    fetchAll: () => {}, isAllowedImageUrl, pageRange: () => ({}), revalidatePath: () => {}, revalidateTag: () => {},
    STOREFRONT_JOURNAL_CACHE_TAG: 'storefront-journal',
    recordAdminAction: async (admin, action, meta) => { audits.push({ action, ...meta }) },
  }, '{ POST }')
  for (const action of ['create', 'update', 'delete']) {
    const post = action === 'create' ? { slug: 'hello', title: 'Hello', is_published: true }
      : { id: 'post-1', slug: 'hello', title: 'Hello', is_published: true }
    assert.equal((await journalPost({ json: async () => ({ action, post }) })).status, 200)
  }
  assert.deepEqual(audits.map(item => item.action), ['journal.create', 'journal.update', 'journal.delete'])
  assert.ok(audits.every(item => item.targetType === 'journal_post'))
  fail = true
  const beforeFailAudit = audits.length
  assert.equal((await journalPost({ json: async () => ({ action: 'update', post: { id: 'post-1', slug: 'x', title: 'X', is_published: true } }) })).status, 500)
  assert.equal(audits.length, beforeFailAudit)

  const imageAudits = []
  const imageDb = {
    from: () => ({
      upsert: async () => ({ error: null }),
      update: () => ({ eq: async () => ({ error: null }) }),
    }),
  }
  const { POST: imagePost, DELETE: imageDelete } = loadSource('admin/api/site-images.js', {
    supabase: imageDb, verifyAdmin: async () => ({ email: 'owner@example.test' }),
    errorResponse: () => Response.json({ error: 'retry' }, { status: 500 }),
    isAllowedImageUrl,
    revalidateSiteImages: () => {},
    recordAdminAction: async (admin, action, meta) => { imageAudits.push({ action, ...meta }) },
  }, '{ POST, DELETE }')
  assert.equal((await imagePost({ json: async () => ({ key: 'home_hero_1', url: 'https://cdn.example/a.jpg' }) })).status, 200)
  assert.equal((await imageDelete({ json: async () => ({ key: 'home_hero_1' }) })).status, 200)
  assert.deepEqual(imageAudits.map(item => item.action), ['site-image.set', 'site-image.clear'])
  assert.ok(imageAudits.every(item => item.targetType === 'site_image' && item.targetId === 'home_hero_1'))

  const auditLog = read('admin/pages/settings/AuditLog.jsx')
  const start = auditLog.indexOf('const ACTIONS = {')
  const end = auditLog.indexOf('\n}', start)
  const ACTIONS = new Function(auditLog.slice(start, end + 2) + ';return ACTIONS')()
  for (const action of ['journal.create', 'journal.update', 'journal.delete', 'site-image.set', 'site-image.clear']) {
    assert.ok(ACTIONS[action]?.label && ACTIONS[action].tone, action)
    assert.notEqual(ACTIONS[action].label, action)
  }

  for (const file of ['admin/api/resend-email.js', 'app/api/admin/ship/route.js', 'admin/api/site-images.js',
    'admin/api/journal.js', 'admin/api/maintenance.js', 'app/api/admin/payment-recovery/route.js']) {
    assert.doesNotMatch(read(file), /error: '(Order not found|Missing key|Missing key or url|Unknown action|Dispute not found|Missing order number)'/, file)
  }
})

// ── #111/#116 AdminShell sign-out guard and accessible badge label ───────────
test('#111/#116 AdminShell confirms unsaved changes on sign-out and announces toShip count', () => {
  const source = read('admin/shell/AdminShell.jsx')
  assert.match(source, /import \{[^}]*confirmLeaveUnsaved[^}]*\} from '\.\.\/ui'/)
  assert.match(source, /async function signOut\(\) \{\s*if \(!confirmLeaveUnsaved\(\)\) return/)
  assert.match(source, /aria-label=\{label === '订单' && toShip > 0 \? `\$\{label\}，\$\{toShip\} 个待发货` : label\}/)
})

// ── #118 Tabs idPrefix + TabPanel adoption ───────────────────────────────────
test('#118 owned admin tab consumers wire Tabs idPrefix to TabPanel ids', () => {
  const expected = {
    'admin/MediaPicker.jsx': 'media-picker',
    'admin/pages/MarketsPage.jsx': 'markets',
    'admin/pages/content/ContentPage.jsx': 'content',
    'admin/pages/customers/CustomersPage.jsx': 'customers',
    'admin/pages/marketing/MarketingPage.jsx': 'marketing',
    'admin/pages/orders/OrdersList.jsx': 'orders',
    'admin/pages/settings/SettingsPage.jsx': 'settings',
    'app/admin/orders/review/page.jsx': 'order-review',
  }
  for (const [file, prefix] of Object.entries(expected)) {
    const source = read(file)
    assert.match(source, new RegExp(`import \\{[^}]*\\bTabPanel\\b[^}]*\\} from ['"]`), `${file} must import TabPanel`)
    assert.ok(source.includes(`<Tabs idPrefix="${prefix}"`), `${file} Tabs idPrefix`)
    assert.ok(source.includes(`<TabPanel idPrefix="${prefix}"`), `${file} TabPanel idPrefix`)
  }
})

// ── #249 admin coupon code strength rule preserves legacy unchanged codes ────
test('#249 new or renamed marketing codes need length >= 8 while legacy codes stay editable', async () => {
  const inserted = []
  const updates = []
  const makeDb = current => ({
    from(table) {
      const q = {
        insert: async row => { inserted.push({ table, row }); return { error: null } },
        update: row => { updates.push({ table, row }); return { eq: async () => ({ error: null }) } },
        delete: () => q, select: () => q, eq: () => q, limit: () => q,
        single: async () => ({ data: current, error: null }),
        then: (resolve, reject) => Promise.resolve({ data: [], error: null }).then(resolve, reject),
      }
      return q
    },
  })
  const load = current => loadSource('admin/api/coupons.js', {
    supabaseAdmin: makeDb(current), verifyAdmin: async () => ({ email: 'owner@example.test' }),
    recordAdminAction: async () => {},
    errorResponse: (err, options) => Response.json({ error: err.message }, { status: options?.status || 500 }),
    fetchAll: helpers().fetchAll, pageRange: helpers().pageRange,
  }, '{ POST }').POST
  const base = {
    description: 'Sale', discount_type: 'percentage', discount_value: 10,
    min_order_gbp: 0, max_uses: null, expires_at: null, active: true,
  }
  const id = '11111111-2222-4333-8444-555555555555'
  let POST = load({ code: 'OLD', description: null, uses_count: 0 })

  let response = await POST({ json: async () => ({ action: 'create', payload: { ...base, code: 'SAVE' } }) })
  assert.equal(response.status, 400)
  assert.equal(inserted.length, 0)

  response = await POST({ json: async () => ({ action: 'create', payload: { ...base, code: 'GOLD24' } }) })
  assert.equal(response.status, 400)

  response = await POST({ json: async () => ({ action: 'create', payload: { ...base, code: 'SUMMER20' } }) })
  assert.equal(response.status, 200)
  assert.equal(inserted[0].row.code, 'SUMMER20')

  // Unchanged legacy short code may still be edited (description etc.).
  POST = load({ code: 'SAVE', description: null, uses_count: 0 })
  response = await POST({ json: async () => ({ action: 'update', id, payload: { ...base, code: 'SAVE' } }) })
  assert.equal(response.status, 200)
  assert.equal(updates[0].row.code, 'SAVE')

  // Renaming a legacy code to another weak code is rejected.
  const before = updates.length
  response = await POST({ json: async () => ({ action: 'update', id, payload: { ...base, code: 'NEW' } }) })
  assert.equal(response.status, 400)
  assert.equal(updates.length, before)
})
