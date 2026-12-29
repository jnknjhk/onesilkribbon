const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')

function analytics({ pathname = '/collections/silk-fabric/silk-chiffon', consent = true, ready = true, pinterestReady = false } = {}) {
  const sent = []
  const pinterestSent = []
  const window = { location: { origin: 'https://onesilkribbon.com', pathname, search: '?email=PRIVATE&token=SECRET', hash: '#X' } }
  if (ready) window.gtag = (...args) => sent.push(args)
  if (pinterestReady) window.pintrk = (...args) => pinterestSent.push(args)
  const storage = new Map()
  const localStorage = {
    getItem: key => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => storage.set(key, String(value)),
  }
  const source = read('lib/storefront-analytics.js')
  const methods = new Function('hasConsented', 'gbpToPence', 'merchantVariantAttributes', 'window', 'localStorage',
    source.replace(/^import .*$/gm, '').replace(/^export /gm, '') +
      '; return { trackProductEvent, trackBeginCheckout, trackConfirmedPurchase, flushProductEvents, isPrivateAnalyticsPath, GA_ID, PINTEREST_TAG_ID }'
  )(() => consent, value => Math.round(Number(value) * 100), () => ({ color: 'Ivory' }), window, localStorage)
  return { ...methods, sent, pinterestSent, window, storage }
}

const fabricProduct = { id: 'fabric-1', name: '19 Momme Silk Chiffon', collection: 'silk-fabric' }
const fabricSku = { id: 'fabric-sku-1', sku_code: 'F-CHIFFON-1', price_gbp: '12.34', is_active: true }
const ribbonProduct = { id: 'ribbon-1', name: 'Fine Silk Ribbon', collection: 'fine-silk-ribbons' }

test('silk fabric add_to_cart accepts fractional metres with an exact integer-pence value', () => {
  const h = analytics()
  assert.equal(h.trackProductEvent('add_to_cart', fabricProduct, fabricSku, 1.5), true)
  assert.equal(h.sent.length, 1)
  const [command, event, data] = h.sent[0]
  assert.equal(command, 'event')
  assert.equal(event, 'add_to_cart')
  assert.equal(data.currency, 'GBP')
  assert.equal(data.value, 18.51)
  assert.equal(data.items[0].price, 12.34)
  assert.equal(data.items[0].quantity, 1.5)
  assert.equal(data.items[0].item_id, 'F-CHIFFON-1')
  assert.equal(data.page_location, 'https://onesilkribbon.com/collections/silk-fabric/silk-chiffon')
  assert.doesNotMatch(JSON.stringify(data), /PRIVATE|SECRET|\?email/)

  const tenth = analytics()
  assert.equal(tenth.trackProductEvent('add_to_cart', fabricProduct, { ...fabricSku, price_gbp: '3.33' }, 0.1), true)
  assert.equal(tenth.sent[0][2].value, 0.33)
  assert.equal(tenth.sent[0][2].items[0].quantity, 0.1)

  const whole = analytics()
  assert.equal(whole.trackProductEvent('add_to_cart', fabricProduct, fabricSku, 2), true)
  assert.equal(whole.sent[0][2].value, 24.68)
  assert.equal(whole.trackProductEvent('view_item', fabricProduct, fabricSku), true)
  assert.equal(whole.sent.length, 2)
})

test('fractional quantities stay rejected for non-fabric goods and invalid fabric values', () => {
  const h = analytics({ pathname: '/collections/fine-silk-ribbons/ribbon' })
  for (const quantity of [1.5, 0, -1, '2', Infinity, Number.MAX_SAFE_INTEGER]) {
    assert.equal(h.trackProductEvent('add_to_cart', ribbonProduct, fabricSku, quantity), false, String(quantity))
  }
  assert.deepEqual(h.sent, [])

  const fabric = analytics()
  for (const quantity of [0, -0.5, NaN, Infinity, '1.5', 1.2345]) {
    assert.equal(fabric.trackProductEvent('add_to_cart', fabricProduct, fabricSku, quantity), false, String(quantity))
  }
  for (const price_gbp of ['bad', -1, 0, null]) {
    assert.equal(fabric.trackProductEvent('add_to_cart', fabricProduct, { ...fabricSku, price_gbp }, 1.5), false, String(price_gbp))
  }
  assert.equal(fabric.trackProductEvent('add_to_cart', fabricProduct, { ...fabricSku, is_active: false }, 1.5), false)
  assert.equal(fabric.trackProductEvent('purchase', fabricProduct, fabricSku, 1.5), false)
  assert.deepEqual(fabric.sent, [])
})

test('fabric product analytics accepts select_item for colour SKU changes with quantity one', () => {
  const h = analytics()
  const secondSku = { ...fabricSku, id: 'fabric-sku-2', sku_code: 'F-CHIFFON-2', price_gbp: '15.00' }
  assert.equal(h.trackProductEvent('select_item', fabricProduct, fabricSku), true)
  assert.equal(h.trackProductEvent('select_item', fabricProduct, secondSku), true)
  assert.deepEqual(h.sent.map(event => event[1]), ['select_item', 'select_item'])
  const [, event, data] = h.sent[1]
  assert.equal(event, 'select_item')
  assert.equal(data.currency, 'GBP')
  assert.equal(data.value, 15)
  assert.equal(data.items[0].item_id, 'F-CHIFFON-2')
  assert.equal(data.items[0].item_name, '19 Momme Silk Chiffon')
  assert.equal(data.items[0].item_brand, 'One Silk Ribbon')
  assert.equal(data.items[0].item_category, 'silk-fabric')
  assert.equal(data.items[0].item_variant, 'Ivory')
  assert.equal(data.items[0].price, 15)
  assert.equal(data.items[0].quantity, 1)
  assert.equal(h.trackProductEvent('select_item', fabricProduct, { ...fabricSku, is_active: false }), false)
  assert.equal(h.trackProductEvent('select_item', fabricProduct, { ...fabricSku, price_gbp: '0' }), false)
})

test('fabric product client passes the selected colour SKU to product analytics', () => {
  const client = read('components/fabric/FabricProductClient.jsx')
  assert.match(client, /const colour = colours\.find\(item => item\.skuId === colourId\) \|\| colours\[0\]/)
  assert.match(client, /const analyticsSku = skus\.find\(item => item\.id === colour\?\.skuId\) \|\| null/)
  const colourAt = client.indexOf('const colour = colours.find')
  const skuAt = client.indexOf('const analyticsSku = skus.find')
  const hookAt = client.indexOf('useProductAnalytics(product, analyticsSku)')
  const emptyAt = client.indexOf('if (!colour)')
  assert.ok(colourAt > 0 && skuAt > colourAt && hookAt > skuAt && emptyAt > hookAt)
})

test('unsubscribe URLs are private analytics paths and never wait in the product event queue', () => {
  const h = analytics({ pathname: '/unsubscribe', ready: false })
  assert.equal(h.isPrivateAnalyticsPath('/unsubscribe'), true)
  assert.equal(h.isPrivateAnalyticsPath('/unsubscribe/confirm'), true)
  assert.equal(h.isPrivateAnalyticsPath('/api/unsubscribe'), true)
  assert.equal(h.isPrivateAnalyticsPath('/collections/silk-fabric/silk-chiffon'), false)
  assert.equal(h.trackProductEvent('view_item', fabricProduct, fabricSku), false)
  h.trackProductEvent('add_to_cart', fabricProduct, fabricSku, 1.5)
  h.window.gtag = (...args) => h.sent.push(args)
  h.flushProductEvents()
  assert.deepEqual(h.sent, [])
})

test('Pinterest Tag mirrors consent-gated product view and add-to-cart events without leaking private paths', () => {
  const h = analytics({ pinterestReady: true })
  assert.equal(h.PINTEREST_TAG_ID, '2613048201876')
  assert.equal(h.trackProductEvent('view_item', fabricProduct, fabricSku), true)
  assert.equal(h.trackProductEvent('select_item', fabricProduct, fabricSku), true)
  assert.equal(h.trackProductEvent('add_to_cart', fabricProduct, fabricSku, 1.5), true)
  assert.deepEqual(h.pinterestSent.map(entry => entry.slice(0, 2)), [
    ['track', 'pagevisit'],
    ['track', 'addtocart'],
  ])
  const addPayload = h.pinterestSent[1][2]
  assert.equal(addPayload.currency, 'GBP')
  assert.equal(addPayload.value, 18.51)
  assert.equal(addPayload.order_quantity, 1.5)
  assert.equal(addPayload.line_items[0].product_id, 'F-CHIFFON-1')
  assert.equal(addPayload.line_items[0].product_price, 12.34)
  assert.equal(addPayload.line_items[0].product_quantity, 1.5)
  assert.doesNotMatch(JSON.stringify(addPayload), /PRIVATE|SECRET|\?email/)

  const unconsented = analytics({ consent: false, pinterestReady: true })
  assert.equal(unconsented.trackProductEvent('add_to_cart', fabricProduct, fabricSku, 1.5), false)
  assert.deepEqual(unconsented.pinterestSent, [])

  const disabled = analytics({ pinterestReady: true })
  disabled.window[`pintrk-disable-${disabled.PINTEREST_TAG_ID}`] = true
  assert.equal(disabled.trackProductEvent('add_to_cart', fabricProduct, fabricSku, 1.5), true)
  assert.deepEqual(disabled.pinterestSent, [])
})

test('begin_checkout and confirmed purchase track GA4 + Pinterest conversions with deduplication and scrubbed URLs', () => {
  const begin = analytics({ pathname: '/collections/hand-frayed-silk-ribbons', ready: true })
  assert.equal(begin.trackBeginCheckout([
    { skuId: 'sku-1', skuCode: 'HF-1', name: 'Burgundy Hand-Frayed Silk Ribbon', collection: 'hand-frayed-silk-ribbons', skuDesc: '1", 114cm', price: 14.5, qty: 2 },
  ], 29), true)
  assert.equal(begin.sent.length, 1)
  assert.equal(begin.sent[0][1], 'begin_checkout')
  assert.equal(begin.sent[0][2].value, 29)
  assert.equal(begin.sent[0][2].page_location, 'https://onesilkribbon.com/collections/hand-frayed-silk-ribbons')
  assert.doesNotMatch(JSON.stringify(begin.sent[0][2]), /PRIVATE|SECRET|\?email/)

  const unconsentedBegin = analytics({ consent: false, ready: true })
  assert.equal(unconsentedBegin.trackBeginCheckout([{ skuId: 'sku-1', name: 'Silk', price: 10, qty: 1 }], 10), false)

  const confirmed = analytics({ pathname: '/order-confirmed', ready: true, pinterestReady: true })
  const payload = {
    orderNumber: 'OSR-20261229-001',
    value: 58.9,
    currency: 'EUR',
    items: [{ skuId: 'sku-1', skuCode: 'HF-1', name: 'Burgundy Silk Ribbon', collection: 'hand-frayed-silk-ribbons', price: 24, qty: 2 }],
  }
  assert.equal(confirmed.trackConfirmedPurchase(payload), true)
  assert.equal(confirmed.sent.length, 1)
  assert.equal(confirmed.sent[0][1], 'purchase')
  assert.equal(confirmed.sent[0][2].transaction_id, 'OSR-20261229-001')
  assert.equal(confirmed.sent[0][2].currency, 'EUR')
  assert.equal(confirmed.sent[0][2].value, 58.9)
  assert.equal(confirmed.sent[0][2].page_location, 'https://onesilkribbon.com/order-confirmed')
  assert.doesNotMatch(JSON.stringify(confirmed.sent[0][2]), /PRIVATE|SECRET|\?email/)

  assert.equal(confirmed.pinterestSent.length, 1)
  assert.deepEqual(confirmed.pinterestSent[0].slice(0, 2), ['track', 'checkout'])
  assert.equal(confirmed.pinterestSent[0][2].order_id, 'OSR-20261229-001')
  assert.equal(confirmed.pinterestSent[0][2].currency, 'EUR')
  assert.equal(confirmed.pinterestSent[0][2].value, 58.9)
  assert.equal(confirmed.pinterestSent[0][2].order_quantity, 2)

  // Refreshing /order-confirmed must never double-count the same order
  assert.equal(confirmed.trackConfirmedPurchase(payload), false)
  assert.equal(confirmed.sent.length, 1)
  assert.equal(confirmed.pinterestSent.length, 1)

  // Unconsented or non-confirmation path must not fire
  assert.equal(analytics({ pathname: '/order-confirmed', consent: false, ready: true, pinterestReady: true }).trackConfirmedPurchase(payload), false)
  assert.equal(analytics({ pathname: '/checkout', consent: true, ready: true, pinterestReady: true }).trackConfirmedPurchase(payload), false)
})
