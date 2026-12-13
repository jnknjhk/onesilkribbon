const { test } = require('node:test')
const assert = require('node:assert/strict')
const { estimateProfit, initialProfit, profitError } = require('../admin/lib/profit.js')
const { loadPaymentModule } = require('./helpers/load-payment-module.cjs')
const sku = { id: 'aabbccdd-1234-4321-8765-000000000001', price_gbp: '10.00' }
const model = { ...initialProfit, rate: '9', packaging: '5', fee: '3', fixed: '1', costs: { [sku.id]: '18' } }
const shipping = { shippingRate: 5.9, freeShippingThreshold: 49, freeShippingEnabled: true }
const calc = (patch = {}, usa = false, count = 1) => estimateProfit(sku, { ...model, ...patch }, shipping, usa, count)

test('missing inputs never become fictitious free inventory or free packaging', () => {
  assert.equal(calc({ costs: {} }), null)
  assert.equal(calc({ rate: '' }), null)
  assert.deepEqual(calc({ packaging: '' }), { gross: 80 })
  assert.equal(calc({ costs: { [sku.id]: '0' } }).gross, 100)
})
test('fees include the collected delivery charge; the US range uses both logistics quotes', () => {
  assert.equal(calc().low, 34.81)
  assert.equal(calc().shipping, 5.9)
  const us = calc({}, true)
  assert.equal(us.low, -35.19)
  assert.equal(us.high, -5.19)
  assert.equal(us.minMargin.toFixed(1), '-24.6')
})
test('multi-unit free delivery only charges packaging, freight and fixed fee once', () => {
  assert.equal(calc({}, false, 5).shipping, 0)
  assert.equal(calc({}, false, 5).low, 260.5)
  assert.equal(estimateProfit({ ...sku, price_gbp: 49 }, model, shipping, false, 1).shipping, 0)
})
test('invalid settings, costs, fee rates and inverted ranges are rejected', () => {
  assert.equal(profitError(initialProfit), '')
  assert.equal(profitError(model), '')
  for (const patch of [{ usLow: '161' }, { rate: '0' }, { target: '110' }, { fee: '-1' },
    { costs: { [sku.id]: '1.001' } }, { costs: { bogus: '1' } }]) assert.ok(profitError({ ...model, ...patch }))
})
function routes(bindings) {
  return loadPaymentModule('app/api/admin/profit/route.js', { profitError, ...bindings }, '({GET,POST})')
}
test('profit reads and writes require an admin', async () => {
  const { GET, POST } = routes({ verifyAdmin: async () => null })
  assert.equal((await GET()).status, 401)
  assert.equal((await POST()).status, 401)
})
test('first save, version check, conflict and invalid input', async () => {
  let saved
  const db = { from(table) {
    assert.equal(table, 'settings')
    return {
      insert(row) { saved = row; return {} },
      update({ value }) { return { eq: () => ({ like: (_, pattern) => ({ select() {
        if (!saved.value.startsWith(pattern.slice(0, -1))) return { data: [] }
        saved.value = value
        return { data: [{ key: saved.key }] }
      } }) }) } },
    }
  } }
  const { POST } = routes({ db, verifyAdmin: async () => ({}), randomUUID: require('node:crypto').randomUUID, recordAdminAction: async () => {} })
  const send = (revision, body = model) => POST({ json: async () => ({ revision, model: body }) })
  assert.equal((await send(null, { ...model, rate: '-5' })).status, 400)
  const { revision } = await (await send(null)).json()
  assert.deepEqual(JSON.parse(saved.value).model, model)
  assert.equal((await send(revision)).status, 200)
  assert.equal((await send(revision)).status, 409)
})

test('bulk search distinguishes widths, length units and decimal measurements', () => {
  const { matchesProfitSearch } = require('../admin/lib/profit.js')
  assert.equal(matchesProfitSearch('2mm and 4mm', '2mm', { width_mm: 4 }), false)
  assert.equal(matchesProfitSearch('2mm and 4mm', '2mm', { attributes: { width: '4mm' } }), false)
  assert.equal(matchesProfitSearch('5m', '10m', { attributes: { length: '5m' }, length_m: 10 }), false)
  assert.equal(matchesProfitSearch('Black · 2 mm', '2mm'), true)
  assert.equal(matchesProfitSearch('12mm · 10m', '2mm'), false)
  assert.equal(matchesProfitSearch('1.2mm', '2mm'), false)
  assert.equal(matchesProfitSearch('2mm', '2m'), false)
})

test('paid orders use discounted total, mixed lines and fractional quantities with one shipment', () => {
  const { estimateOrder } = require('../admin/lib/profit.js')
  const order = { status: 'paid', total_gbp: '30', shipping_country: 'GB' }
  const items = [{ sku_id: sku.id, quantity: 2 }, { sku_id: 'b', quantity: 1.5 }]
  const settings = { ...model, costs: { ...model.costs, b: '10' } }
  const run = patch => estimateOrder({ ...order, ...patch }, items, settings)
  assert.equal(run().purchase, 51)
  assert.equal(run().low, 124.9)
  assert.equal(run({ shipping_country: 'United States' }).low, 54.9)
  assert.equal(run({ shipping_country: 'US' }).high, 84.9)
  assert.ok(estimateOrder(order, items, model).error)
  assert.ok(run({ shipping_country: null }).error)
  assert.ok(run({ status: 'refunded' }).error)
})

test('order read skips the catalog and returns uncached saved assumptions', async () => {
  const { GET } = routes({
    verifyAdmin: async () => ({}), db: { rpc: async () => ({ error: { code: 'PGRST202' } }) }, isMissingRpc: e => e.code === 'PGRST202', shippingSettingsFromApi: () => shipping,
    readSettings: async () => ({ admin_profit_v1: JSON.stringify({ revision: 'saved', model }) }),
  })
  const response = await GET({ nextUrl: new URL('https://example.org/?view=model') })
  assert.equal(response.status, 200)
  assert.match(response.headers.get('cache-control'), /no-store/)
  assert.deepEqual((await response.json()).model, model)
})

test('a frozen paid order ignores later exchange and price changes, preserving zero actual fees', () => {
  const { orderCostReport } = require('../admin/lib/profit.js')
  const order = { status: 'paid', total_gbp: '30', shipping_country: 'GB' }
  const items = [{ sku_id: sku.id, quantity: 2, cost: '18.00' }]
  const captured = { snapshot: { ...order, model: { ...model, costs: undefined }, items } }
  const changed = { ...model, rate: '8' }
  assert.equal(orderCostReport(order, items, changed, captured).low, 139.9)
  assert.equal(orderCostReport(order, items, changed, null).low, 110.8)
  assert.equal(orderCostReport(order, items, changed, { ...captured, actual_shipping: 0, actual_fee: 0 }).low, 229)
  assert.match(orderCostReport(order, items, changed, { snapshot: { ...captured.snapshot, items: [] } }).basis, /资料不全/)
})

test('fabric accepts tenths only and unit goods still require integers', () => {
  const fabric = { ...sku, products: { collection: 'silk-fabric' } }
  assert.equal(estimateProfit(fabric, model, shipping, false, 1.5).low, 69.46)
  assert.equal(estimateProfit(fabric, model, shipping, false, 1.05), null)
  assert.equal(calc({}, false, 1.5), null)
})

test('order expense updates reject unknown admins, invalid amounts and stale versions', async () => {
  const patch = admin => loadPaymentModule('app/api/admin/profit/route.js', {
    verifyAdmin: async () => admin, validCost: require('../admin/lib/profit.js').validCost,
    randomUUID: require('node:crypto').randomUUID,
    db: { from: () => ({ update() { return this }, eq() { return this }, select() { return this }, maybeSingle: async () => ({ data: null }) }) },
  }, 'PATCH')
  const req = fee => ({ json: async () => ({ orderId: sku.id, revision: sku.id, freight: '80', fee }) })
  assert.equal((await patch(null)(req('0'))).status, 401)
  assert.equal((await patch({})(req('-1'))).status, 400)
  assert.equal((await patch({})(req('0'))).status, 409)
})

test('store settings reject unrelated keys and malformed amounts before writing', async () => {
  const post = loadPaymentModule('admin/api/settings.js', { verifyAdmin: async () => true })
  for (const body of [{ admin_profit_v1: 'test' }, { shipping_rate: '-1' }, { low_stock_threshold: '2.1' },
    { free_shipping_enabled: 'yes' }, { free_shipping_threshold: '9.999' }, { other: 'x' }]) {
    assert.equal((await post({ json: async () => body })).status, 400)
  }
})
