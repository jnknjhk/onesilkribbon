const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const strip = source => source.replace(/^import .*$/gm, '').replace(/^export /gm, '')
const helpers = new Function(strip(read('admin/api/_helpers.js')) +
  ';return { fetchAll, pageRange, cleanSearch, isMissingRpc }')()
const status = new Function(strip(read('admin/lib/status.js')) +
  ';return { ORDER_TABS, DEFAULT_ORDER_TAB, tabStatuses, CAN }')()


test('coupon writes validate an explicit allowlist, bounds and record audit actions', async () => {
  const inserted = []
  const updates = []
  const audits = []
  const db = {
    from(table) {
      const q = {
        insert: async row => { inserted.push({ table, row }); return { error: null } },
        update: row => { updates.push({ table, row }); return { eq: async () => ({ error: null }) } },
        delete: () => q,
        select: () => q,
        eq: () => q,
        limit: () => q,
        single: async () => ({ data: { code: 'SAVE', description: 'Summer', uses_count: 0 }, error: null }),
        then: (resolve, reject) => Promise.resolve({ data: [], error: null }).then(resolve, reject),
      }
      return q
    },
  }
  const admin = { email: 'owner@example.test' }
  const source = strip(read('admin/api/coupons.js'))
  const { POST, PATCH, DELETE } = new Function(
    'supabaseAdmin', 'verifyAdmin', 'recordAdminAction', 'errorResponse', 'fetchAll', 'pageRange',
    source + ';return { POST, PATCH, DELETE }')(
    db, async () => admin, async (actor, action, meta) => { audits.push({ actor, action, ...meta }) },
    (err, options) => Response.json({ error: err.message }, { status: options?.status || 500 }),
    helpers.fetchAll, helpers.pageRange,
  )
  const send = body => POST({ json: async () => body })
  const payload = {
    code: ' summer20 ', description: 'Summer', discount_type: 'percentage', discount_value: 20,
    min_order_gbp: 0, max_uses: 5, expires_at: '2026-12-31T23:59:59.999Z', active: true,
  }
  let response = await send({ action: 'create', payload })
  assert.equal(response.status, 200)
  assert.equal(inserted.length, 1)
  assert.deepEqual(Object.keys(inserted[0].row).sort(), [
    'active', 'code', 'description', 'discount_type', 'discount_value', 'expires_at', 'max_uses', 'min_order_gbp',
  ])
  assert.equal(inserted[0].row.code, 'SUMMER20')
  assert.equal(audits[0].action, 'coupon.create')
  assert.equal(audits[0].targetType, 'coupon')
  assert.equal(audits[0].detail.code, 'SUMMER20')

  for (const bad of [
    { ...payload, uses_count: 100 },
    { ...payload, discount_value: -5 },
    { ...payload, discount_value: 150 },
    { ...payload, min_order_gbp: -1 },
    { ...payload, max_uses: 0 },
    { ...payload, expires_at: 'not-a-date' },
    { ...payload, active: 'yes' },
    { ...payload, code: 'WELCOME-' + 'A'.repeat(32) },
  ]) {
    const rejected = await send({ action: 'create', payload: bad })
    assert.equal(rejected.status, 400, JSON.stringify(bad))
    assert.ok((await rejected.json()).error)
  }
  assert.equal(inserted.length, 1, 'invalid payloads never reach the insert')
  assert.equal(audits.length, 1)
  assert.equal((await send({ action: 'delete', payload })).status, 400)

  const id = '11111111-2222-4333-8444-555555555555'
  response = await send({ action: 'update', id, payload })
  assert.equal(response.status, 200)
  assert.equal(audits.at(-1).action, 'coupon.update')
  assert.equal(updates[0].row.code, 'SUMMER20')
  assert.equal((await send({ action: 'update', id: 'bad-id', payload })).status, 400)

  response = await PATCH({ json: async () => ({ id, active: false }) })
  assert.equal(response.status, 200)
  assert.equal(audits.at(-1).action, 'coupon.toggle')
  assert.deepEqual(updates.at(-1), { table: 'coupons', row: { active: false } })
  assert.equal((await PATCH({ json: async () => ({ id: 'bad-id', active: true }) })).status, 400)
  assert.equal((await PATCH({ json: async () => ({ id, active: 'true' }) })).status, 400)

  response = await DELETE({ json: async () => ({ id }) })
  assert.equal(response.status, 200)
  assert.equal(audits.at(-1).action, 'coupon.delete')
  assert.equal((await DELETE({ json: async () => ({ id: 'bad-id' }) })).status, 400)
})

test('coupon list only queries claims for coupons not already identified as welcome codes', async () => {
  const rows = [
    { id: '1', code: 'OSR-ABC12345', description: 'Welcome discount for a@example.com', active: true,
      discount_type: 'percentage', discount_value: 10, min_order_gbp: 0, max_uses: 1, uses_count: 1,
      expires_at: null, created_at: '2026-12-01T00:00:00Z' },
    { id: '2', code: 'SALE', description: 'Summer sale', active: true, discount_type: 'fixed',
      discount_value: 5, min_order_gbp: 0, max_uses: null, uses_count: 0, expires_at: null,
      created_at: '2026-12-02T00:00:00Z' },
  ]
  let couponRanges = 0
  const claimQueries = []
  const db = { from(table) {
    if (table === 'coupons') {
      const q = { select: () => q, order: () => q, range: async () => {
        couponRanges++
        return couponRanges === 1 ? { data: rows, error: null } : { data: [], error: null }
      } }
      return q
    }
    if (table === 'welcome_coupon_claims') {
      const q = {
        select: () => q,
        order: () => { throw new Error('claims must not be fetched in full') },
        in: async (column, values) => { claimQueries.push({ column, values }); return { data: [], error: null } },
      }
      return q
    }
    throw new Error('unexpected table ' + table)
  } }
  const { GET } = new Function(
    'supabaseAdmin', 'verifyAdmin', 'recordAdminAction', 'errorResponse', 'fetchAll', 'pageRange',
    strip(read('admin/api/coupons.js')) + ';return { GET }')(
    db, async () => ({ email: 'owner@example.test' }), async () => {},
    (err, options) => Response.json({ error: err.message }, { status: options?.status || 500 }),
    helpers.fetchAll, helpers.pageRange,
  )
  const response = await GET({ url: 'https://admin.test/api/admin/coupons?page=1&filter=current&q=' })
  assert.equal(response.status, 200)
  const data = await response.json()
  assert.deepEqual(data.coupons.map(c => c.code), ['SALE'])
  assert.deepEqual(data.summary, { total: 2, valid: 1, uses: 1, archived: 1 })
  assert.deepEqual(claimQueries, [{ column: 'coupon_code', values: ['SALE'] }])
  assert.equal(couponRanges, 2, 'coupons are read through the paginated helper')
})

test('admin order list and packing slip item queries paginate past one response', async () => {
  const order = {
    id: 'order-1', order_number: 'OSR-1', status: 'paid', total_gbp: 20, created_at: '2026-12-01T00:00:00Z',
  }
  const items = [
    { id: 'i1', order_id: 'order-1', product_name: 'Silk', sku_description: 'Pink', quantity: 1 },
    { id: 'i2', order_id: 'order-1', product_name: 'Silk', sku_description: 'Blue', quantity: 2 },
    { id: 'i3', order_id: 'order-1', product_name: 'Silk', sku_description: 'Ivory', quantity: 3 },
  ]
  let itemPages
  let itemOrders = []
  let itemSelects = []
  const db = { from(table) {
    if (table === 'orders') {
      const q = {
        select: () => q, eq: () => q, in: () => q, order: () => q, is: () => q,
        range: async () => ({ data: [order], error: null, count: 1 }),
        maybeSingle: async () => ({ data: order, error: null }),
        then: (resolve, reject) => Promise.resolve({ data: [order], error: null }).then(resolve, reject),
      }
      return q
    }
    if (table === 'order_items') {
      const q = {
        select: columns => { itemSelects.push(columns); return q },
        in: () => q, eq: () => q,
        order: column => { itemOrders.push(column); return q },
        range: async () => {
          const page = itemPages.shift()
          return { data: page || [], error: null }
        },
      }
      return q
    }
    throw new Error('unexpected table ' + table)
  } }
  const loadOrders = () => new Function(
    'recordAdminAction', 'supabaseAdmin', 'verifyAdmin', 'errorResponse',
    'ORDER_TABS', 'DEFAULT_ORDER_TAB', 'tabStatuses', 'CAN', 'cleanSearch', 'isMissingRpc',
    'fetchAll', 'attachInternalPackingNames', 'canAccessInternalProductNames',
    strip(read('admin/api/orders.js')) + ';return { GET, PATCH }')(
    async () => {}, db, async () => ({ email: 'owner@example.test' }),
    (err, options) => Response.json({ error: err.message }, { status: options?.status || 500 }),
    status.ORDER_TABS, status.DEFAULT_ORDER_TAB, status.tabStatuses, status.CAN,
    value => value || '', () => false, helpers.fetchAll, async (_db, rows) => rows, async () => false,
  )
  let { GET, PATCH } = loadOrders()
  itemPages = [[items[0], items[1]], [items[2]], []]
  let response = await GET({ url: 'https://admin.test/api/admin/orders?tab=all' })
  assert.equal(response.status, 200)
  let data = await response.json()
  assert.equal(data.orders[0].item_count, 6)
  assert.match(data.orders[0].item_summary, /等 3 种/)
  assert.ok(itemOrders.every(column => column === 'id'))
  assert.ok(itemSelects[0].includes('order_id'))

  itemPages = [[items[0], items[1]], [items[2]], []]
  itemOrders = []
  response = await GET({ url: 'https://admin.test/api/admin/orders?numbers=OSR-1' })
  assert.equal(response.status, 200)
  data = await response.json()
  assert.equal(data.orders[0].items.length, 3)
  assert.ok(itemOrders.every(column => column === 'id'))

  let bad = await PATCH({ json: async () => ({ id: 'order-1' }) })
  assert.equal(bad.status, 400)
  assert.equal((await bad.json()).error, '缺少订单 ID 或操作类型')
  bad = await PATCH({ json: async () => ({ id: 'order-1', action: 'bogus' }) })
  assert.equal(bad.status, 400)
  assert.equal((await bad.json()).error, '不支持的操作')
})

function refundRoute(env) {
  const source = strip(read('app/api/admin/refund/route.js'))
  return new Function('Stripe', 'supabaseAdmin', 'verifyAdmin', 'recordAdminAction', 'errorResponse',
    source + ';return { POST }')(
    env.Stripe, env.supabaseAdmin, async () => ({ email: 'owner@example.test' }),
    async (actor, action, meta) => { env.audits.push({ action, ...meta }) },
    (err, options) => Response.json({ error: err.message }, { status: options?.status || 409 }),
  ).POST
}

test('a terminal failed Stripe refund is reset with audit and retried under a new idempotency key', async () => {
  const audits = []
  const updates = []
  const retrieveIds = []
  let createOptions
  const order = { id: 'order-1', payment_method: 'stripe', payment_intent_id: 'pi_test' }
  const supabaseAdmin = {
    from(table) { return {
      select: () => ({ eq: () => ({ single: async () => ({ data: order, error: null }) }) }),
      update: row => { updates.push({ table, row }); return { eq: async () => ({ error: null }) } },
    } },
    rpc: async name => {
      if (name === 'begin_order_refund') return { data: {
        manual: false, restock: true, completed_at: null, provider_id: 're_failed', provider_status: 'failed',
      }, error: null }
      if (name === 'finish_order_refund') return { data: { success: true, order: { ...order, status: 'refunded' } }, error: null }
      throw new Error('unexpected RPC ' + name)
    },
  }
  const failed = { id: 're_failed', status: 'failed', payment_intent: 'pi_test', metadata: { osr_order_id: 'order-1' } }
  const POST = refundRoute({
    audits, supabaseAdmin,
    Stripe: class { constructor() { this.refunds = {
      retrieve: async id => { retrieveIds.push(id); return failed },
      list: async () => ({ data: [failed] }),
      create: async (_body, options) => {
        createOptions = options
        return { id: 're_new', status: 'succeeded', payment_intent: 'pi_test', metadata: { osr_order_id: 'order-1' } }
      },
    } } },
  })
  const response = await POST({ json: async () => ({ orderId: 'order-1', manual: false, restock: true }) })
  assert.equal(response.status, 200)
  assert.deepEqual(retrieveIds, ['re_failed'])
  assert.deepEqual(updates[0], { table: 'refund_requests', row: { provider_id: null, provider_status: null } })
  assert.equal(createOptions.idempotencyKey, 'order-refund/order-1/re_failed')
  assert.ok(updates.some(update => update.row.provider_id === 're_new' && update.row.provider_status === 'succeeded'))
  assert.deepEqual(audits.map(audit => audit.action), ['order.refund_retry', 'order.refund'])
})

test('a refund blocked by legacy items without SKUs completes without restocking and is audited', async () => {
  const audits = []
  const updates = []
  let finishes = 0
  const supabaseAdmin = {
    from(table) { return {
      select: () => ({ eq: () => ({ single: async () => ({ data: { id: 'order-2', payment_method: 'stripe', payment_intent_id: 'pi_2' }, error: null }) }) }),
      update: row => { updates.push({ table, row }); return { eq: async () => ({ error: null }) } },
    } },
    rpc: async name => {
      if (name === 'begin_order_refund') return { data: {
        manual: false, restock: true, completed_at: null, provider_id: 're_ok', provider_status: 'succeeded',
      }, error: null }
      if (name === 'finish_order_refund') {
        finishes++
        return finishes === 1
          ? { data: null, error: new Error('Missing refund SKU; reconcile stock manually') }
          : { data: { success: true, order: { id: 'order-2', status: 'refunded' } }, error: null }
      }
      throw new Error('unexpected RPC ' + name)
    },
  }
  const POST = refundRoute({ audits, supabaseAdmin, Stripe: class {} })
  const response = await POST({ json: async () => ({ orderId: 'order-2', manual: false, restock: true }) })
  assert.equal(response.status, 200)
  assert.equal(finishes, 2)
  assert.deepEqual(updates, [{ table: 'refund_requests', row: { restock: false } }])
  assert.deepEqual(audits.map(audit => audit.action), ['order.refund_restock_skipped', 'order.refund'])

  const invalid = await POST({ json: async () => ({ orderId: 'order-2', manual: false, restock: 'yes' }) })
  assert.equal(invalid.status, 400)
  assert.equal((await invalid.json()).error, '退款参数无效')
})

test('admin forms guard refund retries and duplicate resends, and expire coupons at end of day', () => {
  const recovery = read('admin/pages/settings/PaymentRecovery.jsx')
  assert.match(recovery, /import \{[^}]*ConfirmDialog[^}]*\} from '\.\.\/\.\.\/ui'/)
  assert.match(recovery, /const \[confirmRefund, setConfirmRefund\] = useState\(null\)/)
  assert.match(recovery, /onClick=\{\(\) => setConfirmRefund\(row\)\}/)
  assert.doesNotMatch(recovery, /onClick=\{\(\) => retryRefund\(row\)\}/)
  assert.match(recovery, /<ConfirmDialog open=\{!!confirmRefund\}/)
  assert.match(recovery, /loading=\{busy\}/)
  assert.match(recovery, /不会向支付平台发起退款/)
  assert.match(recovery, /仅在你已确认支付平台完成退款后使用/)

  const detail = read('admin/pages/orders/OrderDetail.jsx')
  assert.equal((detail.match(/loading=\{resending\}/g) || []).length, 2)
  assert.equal((detail.match(/setResending\(true\)/g) || []).length, 2)
  assert.equal((detail.match(/if \(resending\) return/g) || []).length, 2)

  const coupons = read('admin/pages/marketing/CouponsTab.jsx')
  assert.match(coupons, /expires_at: form\.expires_at \? `\$\{form\.expires_at\}T23:59:59\.999Z` : null/)
  assert.match(coupons, /UTC 当天 23:59/)
})
