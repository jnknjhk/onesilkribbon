const { loadPaymentModule } = require('./helpers/load-payment-module.cjs')
const { storefrontCopy } = require('../lib/storefront-copy.js')
const { readShippingSettings } = require('../lib/read-shipping-settings.js')
const { test } = require('node:test')
const assert = require('node:assert/strict')

const load = (file, bindings, names) => loadPaymentModule(file, bindings, `{${names}}`)
const { skuAttributes } = load('lib/product-variants.js', {}, 'skuAttributes')
const money = load('lib/pricing.js', {}, 'gbpToPence,penceToGBP,calculateTotals,cartSubtotalPence,couponDiscountPence,SHIPPING_RATE,FREE_SHIPPING_THRESHOLD')
const fabric = load('lib/fabric.js', { storefrontCopy }, 'FABRIC_COLLECTION,addFabricLengths,fabricQuantityError,fabricSkuDescription,isFabricLength,productIsPubliclySellable')
function pricingMock(overrides = {}) {
  const rows = {
    product_skus: [{ id: 'sku', product_id: 'product', price_gbp: '1.01', stock_qty: 100, is_active: true }],
    products: [{ id: 'product', name: 'Real silk', is_active: true }],
    settings: [],
    coupons: { code: 'SAVE', discount_type: 'percentage', discount_value: '50', min_order_gbp: '0', max_uses: null, uses_count: 0 },
    ...overrides,
  }
  const supabaseAdmin = { from(table) {
    const result = () => ({ data: rows[table], error: null })
    const query = { select() { return query }, eq() { return query }, in: async () => result(), single: async () => result() }
    return query
  } }
  return load('lib/order-pricing.js', { ...money, supabaseAdmin, skuAttributes, ...fabric, storefrontCopy, readShippingSettings }, 'computeAuthoritativeOrder').computeAuthoritativeOrder
}
test('currency rounds decimal ties away from zero and sums exact decimals', () => {
  assert.equal(money.gbpToPence('1.005'), 101)
  assert.equal(money.gbpToPence('-1.005'), -101)
  assert.equal(money.cartSubtotalPence([{ price: '0.105', qty: 2 }]), 21)
  assert.equal(money.cartSubtotalPence([{ price: '11.45', qty: 1.1 }, { price: '11.45', qty: 1.1 }]), 2520)
  assert.equal(money.couponDiscountPence({ discount_type: 'percentage', discount_value: '12.5' }, 804), 101)
  assert.equal(money.couponDiscountPence({ discount_type: 'fixed', discount_value: '5' }, 20), 0)
  assert.equal(money.penceToGBP(101), '1.01')
  for (const value of [null, true, {}, '1x', Infinity, '']) assert.throws(() => money.gbpToPence(value))
})

test('discount half-cent boundaries match PostgreSQL numeric, including fractional percentages', async () => {
  const { PGlite } = require('@electric-sql/pglite')
  const db = new PGlite()
  try {
    for (const subtotal of [30,35,45,75,105,145,303,804,999,10001]) for (const rate of ['10','12.5','33.33','100']) {
      const result = await db.query("select least(round($1::numeric*$2::numeric/100,2),greatest(0,$1::numeric-0.30))::text amount",
        [money.penceToGBP(subtotal),rate])
      assert.equal(money.couponDiscountPence({discount_type:'percentage',discount_value:rate},subtotal),
        money.gbpToPence(result.rows[0].amount),`${subtotal} pence / ${rate}%`)
    }
  } finally { await db.close() }
})
test('gross subtotal is retained while shipping and total use net merchandise', () => {
  assert.deepEqual(money.calculateTotals('45', { shippingRate: '3.95', freeShippingThreshold: '45' }, '5'), {
    subtotal: '45.00', shipping: '3.95', total: '43.95', freeShipping: false, amountToFreeShipping: '5.00',
  })
})
test('authoritative pricing ignores forged prices and computes exact discount without writes', async () => {
  const result = await pricingMock()({ items: [{ skuId: 'sku', qty: 3, price: 999 }], couponCode: 'SAVE' })
  assert.equal(result.ok, true)
  assert.equal(result.totals.subtotal, '3.03')
  assert.equal(result.totals.discount, '1.52')
  assert.equal(result.totals.total, '5.46')
  for (const skuId of [null, {}, [], 1]) assert.equal((await pricingMock()({ items: [{ skuId, qty: 1 }] })).ok, false)
})
test('fabric checkout enforces 0.1 metre increments, stock and the continuous cut limit', async () => {
  const fabricProduct = {
    id: 'fabric', name: '16 Momme Silk Crêpe de Chine', is_active: true, collection: 'silk-fabric',
    specifications: [{ key: 'Max continuous cut', value: '6 m' }, { key: 'Width', value: '114 cm' }],
    attribute_config: [{ name: 'Colour', options: ['Oyster'] }],
  }
  const fabricSku = { id: 'fabric-sku', product_id: 'fabric', price_gbp: '28.00', stock_qty: 10, is_active: true, colour: 'Oyster' }
  const price = pricingMock({ product_skus: [fabricSku], products: [fabricProduct] })
  const ok = await price({ items: [{ skuId: 'fabric-sku', qty: 5 }] })
  assert.equal(ok.ok, true)
  assert.equal(ok.totals.subtotal, '140.00')
  assert.equal(ok.lineItems[0].unit, 'm')
  assert.match(ok.lineItems[0].skuDesc, /sold by the metre/)
  assert.match(ok.lineItems[0].skuDesc, /continuous cut 5 m/)
  const fractional = await price({ items: [{ skuId: 'fabric-sku', qty: 1.1 }, { skuId: 'fabric-sku', qty: 1.2 }] })
  assert.equal(fractional.lineItems[0].qty, 2.3)
  assert.equal(fractional.totals.subtotal, '64.40')
  for (const qty of [0, 0.9, 1.05, 7, 11]) {
    const result = await price({ items: [{ skuId: 'fabric-sku', qty }] })
    assert.equal(result.ok, false, `qty ${qty} must be rejected`)
  }
  const merged = await price({ items: [{ skuId: 'fabric-sku', qty: 4 }, { skuId: 'fabric-sku', qty: 3 }] })
  assert.equal(merged.ok, false)
  assert.match(merged.error, /longest continuous cut is 6 m/)
  const mergedWithinLimit = await price({ items: [{ skuId: 'fabric-sku', qty: 2 }, { skuId: 'fabric-sku', qty: 3 }] })
  assert.equal(mergedWithinLimit.ok, true)
  assert.equal(mergedWithinLimit.lineItems[0].qty, 5)
  assert.match(mergedWithinLimit.lineItems[0].skuDesc, /continuous cut 5 m/)
  const threeMetres = await price({ items: [{ skuId: 'fabric-sku', qty: 3 }] })
  assert.equal(threeMetres.ok, true)
  assert.equal(threeMetres.totals.subtotal, '84.00')
  assert.match(threeMetres.lineItems[0].skuDesc, /continuous cut 3 m/)
  const noCut = pricingMock({
    product_skus: [fabricSku],
    products: [{ ...fabricProduct, specifications: [{ key: 'Width', value: '114 cm' }] }],
  })
  assert.equal((await noCut({ items: [{ skuId: 'fabric-sku', qty: 1 }] })).ok, false)
})

test('preview rejects malformed bodies and hides all coupon details on invalid codes', async () => {
  const POST = load('app/api/coupon/route.js', { computeAuthoritativeOrder: pricingMock() }, 'POST').POST
  for (const body of [null, [], { code: {} }, { code: 'SAVE', subtotal: 999 }, { code: 'SAVE', items: [] }]) {
    const response = await POST({ json: async () => body })
    assert.equal(response.status, 400)
    assert.deepEqual(await response.json(), { error: 'Invalid promo code' })
  }
  const response = await POST({ json: async () => ({ code: 'SAVE', subtotal: 999, items: [{ skuId: 'sku', qty: 3 }] }) })
  assert.deepEqual(await response.json(), { valid: true, code: 'SAVE', discountAmount: 1.52 })
  assert.equal((await POST({ json: async () => { throw Error('bad json') } })).status, 400)
})
test('invalid, exhausted, expired and minimum coupons get identical public errors', async () => {
  for (const coupon of [null,
    { code: 'SAVE', expires_at: '2000-01-01' },
    { code: 'SAVE', max_uses: 1, uses_count: 1 },
    { code: 'SAVE', max_uses: null, min_order_gbp: 999 },
    { code: 'SAVE', max_uses: null, discount_type: 'percentage', discount_value: -10 },
  ]) {
    const POST = load('app/api/coupon/route.js', { computeAuthoritativeOrder: pricingMock({ coupons: coupon }) }, 'POST').POST
    const response = await POST({ json: async () => ({ code: 'SAVE', items: [{ skuId: 'sku', qty: 1 }] }) })
    assert.deepEqual(await response.json(), { error: 'Invalid promo code' })
  }
})
test('cart quantities merge before stock checks and malformed values fail closed', async () => {
  const run = pricingMock()
  const result = await run({ items: [{ skuId: 'sku', qty: 1 }, { skuId: 'sku', qty: 2 }] })
  assert.equal(result.lineItems.length, 1)
  assert.equal(result.totals.subtotal, '3.03')
  for (const qty of [true, null, {}, [], 0, -1, 1.5, Infinity, 'abc']) {
    assert.equal((await run({ items: [{ skuId: 'sku', qty }] })).ok, false)
  }
  assert.equal((await run({ items: [{ skuId: 'sku', qty: 60 }, { skuId: 'sku', qty: 60 }] })).ok, false)
})
function searchMock({ fail = {}, name = 'Silk' } = {}) {
  const calls = []
  const rows = Array.from({ length: 8 }, (_, id) => ({
    id, name, slug: 'silk', images: [], collection: 'ribbon', description: 'private', secret: 'hidden',
    specifications: [], attribute_config: [], is_active: true,
  }))
  const skus = rows.map((row, index) => ({
    id: `sku-${index}`, product_id: row.id, price_gbp: 10, is_active: true,
  }))
  const supabase = { from(table) {
    if (table === 'product_skus') {
      const call = { table, eqs: {}, inIds: null }
      const query = {
        select() { return query },
        eq(key, value) { call.eqs[key] = value; return query },
        in(key, ids) { call.inIds = ids; return query },
        order() { return query },
        gt() { return query },
        async limit(n) {
          let data = skus.filter(row => Object.entries(call.eqs).every(([key, value]) => row[key] === value))
          if (call.inIds) data = data.filter(row => call.inIds.includes(row.product_id))
          return { data: data.slice(0, n), error: null }
        },
      }
      return query
    }
    assert.equal(table, 'products')
    let column = ''
    const call = {}
    const query = { select(fields) { Object.assign(call, { fields }); calls.push(call); return query },
      eq(key, value) { assert.equal(key, 'is_active'); assert.equal(value, true); return query },
      ilike(name, pattern) { column = name; Object.assign(call, { column, pattern }); return query },
      async limit(n) { assert.ok(n >= 8); if (fail[column] === 'reject') throw Error('private error')
        return { error: fail[column] === 'error' ? Error('private error') : null, data: rows } },
    }
    return query
  } }
  return { calls, GET: load('app/api/search/route.js', { supabase, NextResponse: Response, storefrontCopy, productIsPubliclySellable: fabric.productIsPubliclySellable, displayImageUrl: src => src }, 'GET').GET }
}
test('search uses three escaped filters, deduplicates and allowlists eight public results', async () => {
  const { GET, calls } = searchMock()
  const body = await (await GET({ url: 'https://example.test/?q=' + encodeURIComponent('a\\%_,x)') })).json()
  assert.deepEqual(calls.map(c => c.column), ['name', 'description', 'collection'])
  assert.equal(calls[0].pattern, '%a\\\\\\%\\_,x)%')
  assert.equal(body.partial, false)
  assert.equal(body.results.length, 8)
  assert.deepEqual(Object.keys(body.results[0]), ['id', 'name', 'slug', 'images', 'collection'])
})
test('the English fabric name can find a catalogue name with its original spelling', async () => {
  const { GET, calls } = searchMock({ name: 'Silk Crêpe Satin' })
  const response = await GET({ url: 'https://example.test/?q=' + encodeURIComponent('Crepe Satin') })
  assert.ok(calls.some(call => call.column === 'name' && call.pattern === '%crêpe Satin%'))
  assert.equal((await response.json()).results[0].name, 'Silk Crepe Satin')
})

test('search alias cannot broaden literal matches; long queries return an empty list', async () => {
  const { GET, calls } = searchMock()
  assert.deepEqual((await (await GET({ url: 'https://example.test/?q=a*b' })).json()).results, [])
  assert.equal(calls[0].pattern, '%a_b%')
  const empty = searchMock()
  assert.deepEqual(await (await empty.GET({ url: 'https://example.test/?q=' + 'x'.repeat(101) })).json(), { results: [], partial: false })
  assert.equal(empty.calls.length, 0)
})
test('search distinguishes partial and total database failure from no matches', async () => {
  const partial = searchMock({ fail: { description: 'error', collection: 'reject' } })
  const partialBody = await (await partial.GET({ url: 'https://example.test/?q=silk' })).json()
  assert.equal(partialBody.partial, true)
  assert.equal(partialBody.results.length, 8)
  for (const fail of [
    { name: 'error', description: 'reject', collection: 'error' },
    { name: 'reject', description: 'reject', collection: 'reject' },
  ]) {
    const response = await searchMock({ fail }).GET({ url: 'https://example.test/?q=silk' })
    assert.equal(response.status, 503)
    const body = await response.json()
    assert.equal(body.code, 'search_unavailable')
    assert.deepEqual(body.results, [])
  }
})

test('order pricing saves custom SKU options from the catalogue, including legacy defaults', async () => {
  const price = pricingMock({
    products: [{ id:'product', name:'Silk', is_active:true, attribute_config:[{ name:'COLOUR' }] }],
    product_skus: [{ id:'sku', product_id:'product', price_gbp:'12.00', stock_qty:1, is_active:true,
      colour:'默认', attributes:{ COLOUR:' Soft Pink ' } }],
  })
  const result = await price({ items:[{ skuId:'sku', qty:1, skuDesc:'Wrong colour' }] })
  assert.equal(result.lineItems[0].skuDesc, 'Soft Pink')
})

test('both checkout providers return a quote without reserving stock when the displayed amount changes', async () => {
  const price = pricingMock()
  const { checkoutPriceChange } = load('lib/order-pricing.js', {}, 'checkoutPriceChange')
  const items = [{ skuId:'sku', qty:1 }]
  const current = await price({items})
  assert.equal(checkoutPriceChange(current.totals, current), null)
  for (const file of ['app/api/paypal/create-order/route.js','app/api/stripe/create-checkout-session/route.js']) {
    let prepared = 0
    const { POST } = load(file, {
      claimCheckout: async () => ({ key: "checkout-key" }), assertCheckoutClaim: async () => true, saveCheckoutReply: async () => {}, discardUnusedCheckoutClaim: async () => {},
      newOrderNumber: () => 'quote-test',
      checkoutForm: form => form,
      refreshCheckoutReservations: async () => {},
      getAuthUser: async () => null,
      computeAuthoritativeOrder: price,
      checkoutPriceChange,
      prepareOrder: async () => { prepared++ },
      prepareStripeOrder: async () => { prepared++ },
    }, 'POST')
    const response = await POST({ json: async () => ({items,form:{},totals:{...current.totals,total:'0.50'}}) })
    assert.equal(response.status,409)
    const body = await response.json()
    assert.equal(body.code,'checkout_price_changed')
    assert.deepEqual(body.totals,current.totals)
    assert.deepEqual(body.lineItems,[{skuId:'sku',price:'1.01'}])
    assert.equal(prepared,0)
  }
})

test('market rules use delivery address, never the requested display currency or client totals', async () => {
  const model = {
    rules: {
      US: { mode: 'custom', shipping: '9.90', threshold: '79', free: true },
      FR: { mode: 'closed', shipping: '0', threshold: '0', free: false },
    }, manual: { USD: '1.25' },
  }
  const price = pricingMock({ settings: [
    { key: 'shipping_rate', value: '5.90' }, { key: 'free_shipping_threshold', value: '49' },
    { key: 'store_markets_v1', value: JSON.stringify({ model }) },
  ] })
  const compute = (country, qty, displayCurrency) => price({ country, items: [{ skuId: 'sku', qty }], displayCurrency })
  assert.equal((await compute('GB', 1)).totals.shipping, '5.90')
  assert.equal((await compute('GB', 50)).totals.shipping, '0.00')
  assert.equal((await compute('US', 50, 'GBP')).totals.shipping, '9.90')
  const us = await compute('US', 50)
  assert.equal(us.totals.total, '60.40')
  assert.equal(us.lineItems[0].displayQuote.rate, 1.25)
  assert.equal((await compute('US', 79)).totals.shipping, '0.00')
  assert.equal((await compute('FR', 1)).ok, false)
  assert.equal((await compute('ZZ', 1)).ok, false)
  for (const file of ['app/api/paypal/create-order/route.js','app/api/stripe/create-checkout-session/route.js']) {
    const { POST } = load(file, {
      claimCheckout: async () => ({ key: 'test' }), discardUnusedCheckoutClaim: async () => {},
      newOrderNumber: () => 'test', checkoutForm: f => f, refreshCheckoutReservations: async () => {},
      getAuthUser: async () => null, computeAuthoritativeOrder: price,
      ...load('lib/order-pricing.js', {}, 'checkoutPriceChange,checkoutPricingFailure'),
    }, 'POST')
    const run = country => POST({ json: async () => ({ items: [{ skuId: 'sku', qty: 50 }], form: { country }, totals: { total: '50.50' } }) })
    const response = await run('US')
    assert.equal(response.status, 409)
    assert.equal((await response.json()).totals.shipping, '9.90')
    assert.match((await (await run('FR')).json()).error, /Delivery/)
  }
})
