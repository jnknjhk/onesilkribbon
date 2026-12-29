const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8').replace(/\r\n/g, '\n')
const compile = (source, bindings, result) => new Function(...Object.keys(bindings),
  source.replace(/^import .*$/gm, '').replace(/^export /gm, '') + `; return ${result}`,
)(...Object.values(bindings))
const variants = compile(read('lib/product-variants.js'), { FABRIC_COLLECTION: 'silk-fabric' }, '({skuAttributes,matchSku,merchantVariantAttributes})')
const pricing = compile(read('lib/pricing.js'), {}, '({gbpToPence})')
const selection = compile(read('lib/product-selection.js'), variants, '({productOptionGroups,selectionIsComplete,selectedOptionRows})')
const product = { id: 'product-1', name: 'Fine silk ribbon', collection: 'fine-silk-ribbons', attribute_config: [
  { name: 'COLOR', options: [{ value: 'Blue' }, { value: 'Red' }] },
  { name: 'WIDTH', options: ['4mm', '7mm'] },
] }
const sku = { id: 'sku-1', sku_code: 'RIBBON-BLUE-7', price_gbp: '5.90', stock_qty: 10, attributes: { COLOR: 'Blue', WIDTH: '7mm' } }

test('selection summary uses actual custom SKU attributes and hides unknown default labels', () => {
  assert.deepEqual(selection.selectedOptionRows(product, sku), [
    { label: 'Colour', value: 'Blue' }, { label: 'Width', value: '7mm' },
  ])
  assert.deepEqual(selection.selectedOptionRows({}, { colour: '默认', width_mm: 4, length_m: 10 }), [
    { label: 'Width', value: '4mm' }, { label: 'Length', value: '10m' },
  ])
  assert.deepEqual(selection.selectedOptionRows(product, null), [])
})

test('cleared or invalid dropdowns are incomplete even when a partial match still finds a SKU', () => {
  const groups = selection.productOptionGroups(product, [sku])
  const attrs = { COLOR: 'Blue', WIDTH: '' }
  assert.equal(variants.matchSku(product, [sku], attrs, sku), sku)
  assert.equal(selection.selectionIsComplete(groups, attrs), false)
  assert.equal(selection.selectionIsComplete(groups, { COLOR: 'Blue', WIDTH: '99mm' }), false)
  assert.equal(selection.selectionIsComplete(groups, sku.attributes), true)
})

test('legacy options require only the selectable groups and retain known length and width', () => {
  const old = [{ colour: 'Blue', width_mm: 4, length_m: 10 }, { colour: 'Blue', width_mm: 7, length_m: 10 }]
  const groups = selection.productOptionGroups({}, old)
  assert.deepEqual(groups, [{ name: 'Width', options: ['4mm', '7mm'] }])
  assert.equal(selection.selectionIsComplete(groups, { Width: '7mm' }), true)
  assert.equal(selection.selectionIsComplete(groups, {}), false)
  assert.equal(selection.selectionIsComplete([], {}), true)
})

test('missing imported attributes recover only an exact configured SKU code, including quoted widths', () => {
  const legacyProduct = { ...product, slug: 'cinnamon-rose', attribute_config: [
    { name: 'Width', options: ['0.5"', '1"'] }, { name: 'Length', options: ['1 Yard', '3 Yard'] },
  ] }
  const legacySku = { ...sku, sku_code: 'cinnamon-rose-0.5"-1 Yard', colour: '0.5"', width_mm: 7, length_m: 10, attributes: {} }
  const attributes = variants.skuAttributes(legacyProduct, legacySku)
  assert.deepEqual(attributes, { Width: '0.5"', Length: '1 Yard' })
  assert.equal(selection.selectionIsComplete(selection.productOptionGroups(legacyProduct, [legacySku]), attributes), true)
  assert.equal(variants.matchSku(legacyProduct, [legacySku], attributes, legacySku), legacySku)
  assert.deepEqual(variants.merchantVariantAttributes(legacyProduct, legacySku), { size: '0.5" × 1 Yard' })
  assert.deepEqual(legacySku.attributes, {}, 'recovery does not mutate database records')
  assert.equal(legacySku.price_gbp, '5.90')
  assert.deepEqual(variants.skuAttributes(legacyProduct, { ...legacySku, sku_code: 'cinnamon-rose-0.5"-3Yard' }), { Width: '0.5"', Length: '3 Yard' })
})

test('missing attributes are not guessed from unknown, conflicting, ambiguous or unbounded codes', () => {
  const configured = { ...product, slug: 'ribbon' }
  assert.deepEqual(variants.skuAttributes(configured, { ...sku, attributes: {}, sku_code: 'ribbon-unknown' }), {})
  assert.deepEqual(variants.skuAttributes(configured, { ...sku, attributes: { COLOR: 'Red' }, sku_code: 'ribbon-Blue-7mm' }), { COLOR: 'Red' })
  const ambiguous = { slug: 'ribbon', attribute_config: [{ name: 'A', options: ['a-b', 'a'] }, { name: 'B', options: ['c', 'b-c'] }] }
  assert.deepEqual(variants.skuAttributes(ambiguous, { ...sku, attributes: {}, sku_code: 'ribbon-a-b-c' }), {})
  const spaced = { slug: 'ribbon', attribute_config: [{ name: 'Colour', options: ['Light Blue', 'LightBlue'] }] }
  assert.deepEqual(variants.skuAttributes(spaced, { ...sku, attributes: {}, sku_code: 'ribbon-LightBlue' }), {})
  const large = { slug: 'ribbon', attribute_config: [{ name: 'A', options: Array.from({ length: 1001 }, (_, i) => String(i)) }] }
  assert.deepEqual(variants.skuAttributes(large, { ...sku, attributes: {}, sku_code: 'ribbon-1' }), {})
})

function analytics({ consent = true, ready = true, pathname = '/collections/fine-silk-ribbons/ribbon', origin = 'https://onesilkribbon.com' } = {}) {
  const sent = []
  const state = { consent }
  const window = { location: { origin, pathname, search: '?email=PRIVATE&proof=SECRET', hash: '#TOKEN' } }
  if (ready) window.gtag = (...args) => sent.push(args)
  const methods = compile(read('lib/storefront-analytics.js'), {
    ...variants, ...pricing, window, hasConsented: () => state.consent,
  }, '({trackProductEvent,flushProductEvents,isPrivateAnalyticsPath,GA_ID})')
  return { ...methods, state, window, sent }
}

test('product events use the actual SKU and quantity, exact GBP value and an allowlist of public fields', () => {
  const h = analytics()
  assert.equal(h.trackProductEvent('add_to_cart', { ...product, customer_email: 'PRIVATE', description: 'SECRET' }, { ...sku, token: 'TOKEN' }, 3), true)
  assert.equal(h.sent.length, 1)
  const [command, event, data] = h.sent[0]
  assert.equal(command, 'event')
  assert.equal(event, 'add_to_cart')
  assert.equal(data.currency, 'GBP')
  assert.equal(data.value, 17.7)
  assert.equal(data.items[0].price, 5.9)
  assert.equal(data.items[0].quantity, 3)
  assert.equal(data.items[0].item_id, sku.sku_code)
  assert.equal(data.items[0].item_variant, 'Blue, 7mm')
  assert.equal(data.page_location, 'https://onesilkribbon.com/collections/fine-silk-ribbons/ribbon')
  assert.equal(data.page_referrer, '')
  assert.doesNotMatch(JSON.stringify(data), /PRIVATE|SECRET|TOKEN|customer_email|description|token|\?email/)
})

test('select_item uses the same sanitized item payload and allowlist rules as other ecommerce events', () => {
  const h = analytics()
  assert.equal(h.trackProductEvent('select_item', { ...product, customer_email: 'PRIVATE', description: 'SECRET' }, { ...sku, token: 'TOKEN' }), true)
  assert.equal(h.sent.length, 1)
  const [command, event, data] = h.sent[0]
  assert.equal(command, 'event')
  assert.equal(event, 'select_item')
  assert.equal(data.currency, 'GBP')
  assert.equal(data.value, 5.9)
  assert.equal(data.page_location, 'https://onesilkribbon.com/collections/fine-silk-ribbons/ribbon')
  assert.equal(data.page_referrer, '')
  assert.deepEqual(data.items, [{
    item_id: sku.sku_code,
    item_name: product.name,
    item_brand: 'One Silk Ribbon',
    item_category: 'fine-silk-ribbons',
    item_variant: 'Blue, 7mm',
    price: 5.9,
    quantity: 1,
  }])
  assert.doesNotMatch(JSON.stringify(data), /PRIVATE|SECRET|TOKEN|customer_email|description|token|\?email/)

  const invalid = analytics()
  assert.equal(invalid.trackProductEvent('purchase', product, sku), false)
  assert.equal(invalid.trackProductEvent('select_item', product, { ...sku, is_active: false }), false)
  for (const price_gbp of ['bad', -1, 0, null]) {
    assert.equal(invalid.trackProductEvent('select_item', product, { ...sku, price_gbp }), false, String(price_gbp))
  }
  assert.equal(invalid.trackProductEvent('select_item', product, { ...sku, id: '' }), false)
  assert.equal(invalid.trackProductEvent('select_item', { ...product, id: '' }, sku), false)
  assert.equal(invalid.trackProductEvent('select_item', { ...product, name: '' }, sku), false)
  assert.equal(invalid.trackProductEvent('select_item', product, sku, 1.5), false)
  assert.equal(invalid.trackProductEvent('select_item', product, sku, 0), false)
  assert.deepEqual(invalid.sent, [])
  assert.equal(analytics({ consent: false }).trackProductEvent('select_item', product, sku), false)
  assert.equal(analytics({ pathname: '/checkout' }).trackProductEvent('select_item', product, sku), false)
  assert.equal(analytics({ origin: 'http://localhost:3100' }).trackProductEvent('select_item', product, sku), false)
})

test('no consent, denied storage, previews and private pages cannot create ecommerce events', () => {
  const denied = analytics({ consent: false })
  assert.equal(denied.trackProductEvent('view_item', product, sku), false)
  denied.state.consent = true
  denied.flushProductEvents()
  assert.deepEqual(denied.sent, [], 'events from before consent are not replayed')
  for (const pathname of ['/checkout', '/checkout/payment', '/account/orders/1', '/auth/confirm', '/order-confirmed', '/track-order', '/admin', '/login', '/api/settings', '/collections']) {
    const h = analytics({ pathname })
    assert.equal(h.trackProductEvent('view_item', product, sku), false, pathname)
    assert.deepEqual(h.sent, [])
  }
  assert.equal(analytics({ origin: 'http://localhost:3100' }).trackProductEvent('view_item', product, sku), false)
  const blocked = compile(read('lib/storefront-analytics.js'), { ...variants, ...pricing,
    window: {}, hasConsented: () => { throw Error('Storage denied') },
  }, 'trackProductEvent')
  assert.equal(blocked('view_item', product, sku), false)
})

test('only consented events wait for the tag and they are discarded on withdrawal or private navigation', () => {
  const h = analytics({ ready: false })
  assert.equal(h.trackProductEvent('view_item', product, sku), true)
  h.window.gtag = (...args) => h.sent.push(args)
  h.flushProductEvents()
  assert.equal(h.sent.length, 1)
  h.flushProductEvents()
  assert.equal(h.sent.length, 1)
  for (const mode of ['withdraw', 'private', 'another-product']) {
    const queued = analytics({ ready: false })
    queued.trackProductEvent('add_to_cart', product, sku)
    if (mode === 'withdraw') queued.state.consent = false
    else queued.window.location.pathname = mode === 'private' ? '/checkout' : '/collections/fine-silk-ribbons/another'
    queued.flushProductEvents()
    queued.state.consent = true
    queued.window.location.pathname = '/collections/fine-silk-ribbons/ribbon'
    queued.window.gtag = (...args) => queued.sent.push(args)
    queued.flushProductEvents()
    assert.deepEqual(queued.sent, [], mode)
  }
})

test('ecommerce queue is bounded and invalid values, unavailable SKUs and unknown events are ignored', () => {
  const h = analytics({ ready: false })
  for (let i = 0; i < 30; i++) h.trackProductEvent('add_to_cart', product, sku)
  h.window.gtag = (...args) => h.sent.push(args)
  h.flushProductEvents()
  assert.equal(h.sent.length, 20)
  const invalid = analytics()
  for (const quantity of [0, -1, 1.5, '2', Infinity, Number.MAX_SAFE_INTEGER]) assert.equal(invalid.trackProductEvent('add_to_cart', product, sku, quantity), false)
  for (const price_gbp of ['bad', -1, 0, null]) assert.equal(invalid.trackProductEvent('view_item', product, { ...sku, price_gbp }), false)
  assert.equal(invalid.trackProductEvent('purchase', product, sku), false)
  assert.equal(invalid.trackProductEvent('view_item', product, { ...sku, is_active: false }), false)
  assert.deepEqual(invalid.sent, [])
})

test('a disabled or failing analytics tag never throws into shopping handlers', () => {
  const h = analytics()
  h.window[`ga-disable-${h.GA_ID}`] = true
  h.trackProductEvent('view_item', product, sku)
  assert.deepEqual(h.sent, [])
  h.window[`ga-disable-${h.GA_ID}`] = false
  h.window.gtag = () => { throw Error('Blocked tag') }
  assert.doesNotThrow(() => h.flushProductEvents())
  assert.doesNotThrow(() => h.trackProductEvent('add_to_cart', product, sku))
})

function hookHarness({ accepted = true, track } = {}) {
  const recorded = []
  const listeners = new Map()
  const refs = []
  let cursor = 0
  let pendingEffect = null
  let cleanup = null
  let allow = accepted
  const trackProductEvent = track || ((...args) => {
    if (!allow) return false
    recorded.push(args)
    return true
  })
  const useProductAnalytics = compile(read('lib/use-product-analytics.js'), {
    useRef: initial => {
      if (!refs[cursor]) refs[cursor] = { current: initial }
      return refs[cursor++]
    },
    useEffect: fn => { pendingEffect = fn },
    CONSENT_EVENT: 'consent',
    trackProductEvent,
    window: {
      addEventListener: (name, fn) => listeners.set(name, fn),
      removeEventListener: (name, fn) => {
        if (listeners.get(name) === fn) listeners.delete(name)
      },
    },
  }, 'useProductAnalytics')
  const render = (nextProduct, nextSku) => {
    cursor = 0
    pendingEffect = null
    useProductAnalytics(nextProduct, nextSku)
    if (cleanup) cleanup()
    cleanup = pendingEffect ? pendingEffect() : null
  }
  return {
    render,
    unmount: () => { if (cleanup) cleanup(); cleanup = null },
    consent: () => listeners.get('consent')?.(),
    storage: () => listeners.get('storage')?.(),
    setAccepted: value => { allow = value },
    recorded, listeners,
  }
}

test('product view is recorded once per mount after consent, and SKU changes send select_item', () => {
  const h = hookHarness({ accepted: false })
  h.render(product, sku)
  assert.equal(h.recorded.length, 0)
  h.setAccepted(true)
  h.consent()
  h.storage()
  assert.deepEqual(h.recorded.map(args => args[0]), ['view_item'])
  assert.equal(h.recorded[0][1], product)
  assert.equal(h.recorded[0][2], sku)
  // Same SKU identity churn on rerender does not duplicate view_item or select_item.
  h.render({ ...product }, { ...sku })
  assert.equal(h.recorded.length, 1)
  const next = { ...sku, id: 'sku-2', sku_code: 'RIBBON-RED-4', price_gbp: '6.20', attributes: { COLOR: 'Red', WIDTH: '4mm' } }
  h.render(product, next)
  assert.deepEqual(h.recorded.map(args => args[0]), ['view_item', 'select_item'])
  assert.equal(h.recorded[1][1], product)
  assert.equal(h.recorded[1][2], next)
  // Changing back to a previously viewed SKU sends select_item for the new selection.
  h.render(product, { ...sku })
  assert.deepEqual(h.recorded.map(args => args[0]), ['view_item', 'select_item', 'select_item'])
  assert.equal(h.recorded[2][2].id, sku.id)
  h.render(product, { ...sku })
  assert.equal(h.recorded.length, 3)
  h.unmount()
  assert.equal(h.listeners.size, 0)
})

test('incomplete, disabled and zero-price selections never consume the view or send select_item', () => {
  const h = analytics()
  const hook = hookHarness({ track: h.trackProductEvent })
  hook.render(product, null)
  hook.render(product, { ...sku, is_active: false })
  hook.render(product, { ...sku, price_gbp: '0' })
  assert.equal(h.sent.length, 0)
  hook.render(product, sku)
  assert.deepEqual(h.sent.map(event => event[1]), ['view_item'])
  assert.equal(h.sent[0][2].items[0].item_id, sku.sku_code)
  hook.render(product, { ...sku, id: 'off', sku_code: 'OFF', is_active: false })
  hook.render(product, { ...sku, id: 'free', sku_code: 'FREE', price_gbp: '0' })
  assert.equal(h.sent.length, 1)
  hook.render(product, null)
  assert.equal(h.sent.length, 1)
  const cheaper = { ...sku, id: 'sku-2', sku_code: 'RIBBON-BLUE-4', price_gbp: '4.10', attributes: { COLOR: 'Blue', WIDTH: '4mm' } }
  hook.render(product, cheaper)
  assert.deepEqual(h.sent.map(event => event[1]), ['view_item', 'select_item'])
  assert.equal(h.sent[1][2].items[0].item_id, 'RIBBON-BLUE-4')
  hook.render(product, { ...sku })
  assert.deepEqual(h.sent.map(event => event[1]), ['view_item', 'select_item', 'select_item'])
  assert.equal(h.sent[2][2].items[0].item_id, sku.sku_code)
  hook.unmount()
  assert.equal(hook.listeners.size, 0)
})

test('delayed consent reports the currently selected SKU as view_item before any select_item', () => {
  const h = analytics({ consent: false })
  const hook = hookHarness({ track: h.trackProductEvent })
  hook.render(product, sku)
  const next = { ...sku, id: 'sku-2', sku_code: 'RIBBON-RED-7', price_gbp: '7.40', attributes: { COLOR: 'Red', WIDTH: '7mm' } }
  hook.render(product, next)
  assert.equal(h.sent.length, 0)
  h.state.consent = true
  hook.consent()
  assert.equal(h.sent.length, 1)
  assert.equal(h.sent[0][1], 'view_item')
  assert.equal(h.sent[0][2].items[0].item_id, next.sku_code)
  assert.equal(h.sent[0][2].items[0].price, 7.4)
  assert.equal(h.sent[0][2].items[0].quantity, 1)
  hook.render(product, { ...next })
  assert.equal(h.sent.length, 1)
  hook.render(product, sku)
  assert.equal(h.sent.length, 2)
  assert.equal(h.sent[1][1], 'select_item')
  assert.equal(h.sent[1][2].items[0].item_id, sku.sku_code)
  hook.unmount()
})

function purchaseHandlers({ canPurchase = true, quantity = 2, buyingNow = false } = {}) {
  const calls = []
  const source = read('app/collections/[slug]/[productSlug]/ProductClient.jsx')
  const block = source.slice(source.indexOf('  const buildCartItem'), source.indexOf('  const navImg'))
  const methods = compile(block, {
    canPurchase, orderQty: quantity, stockQty: 3, buyingNow, selectedSku: sku, product, selectedAttrs: sku.attributes,
    safe: String, safeNum: Number, images: ['ribbon.jpg'], basketItems: [],
    addItem: item => calls.push(['basket', item]),
    trackProductEvent: (...args) => calls.push(['analytics', ...args]),
    trackBeginCheckout: (...args) => calls.push(['begin_checkout', ...args]),
    setAdded() {}, setBuyingNow() {}, clearTimeout() {}, setTimeout() {}, addedTimer: { current: null },
    router: { push: url => calls.push(['navigate', url]) },
  }, '({handleAdd,handleBuyNow})')
  return { ...methods, calls }
}

test('basket events follow successful additions and use the selected SKU and actual added quantity', () => {
  const h = purchaseHandlers()
  h.handleAdd()
  assert.deepEqual(h.calls.map(call => call[0]), ['basket', 'analytics'])
  assert.equal(h.calls[0][1].skuId, sku.id)
  assert.equal(h.calls[0][1].qty, 2)
  assert.equal(h.calls[1][1], 'add_to_cart')
  assert.equal(h.calls[1][3], sku)
  assert.equal(h.calls[1][4], 2)
  const buy = purchaseHandlers()
  buy.handleBuyNow()
  assert.deepEqual(buy.calls.map(call => call[0]), ['basket', 'analytics', 'begin_checkout', 'navigate'])
  assert.equal(buy.calls[3][1], '/checkout')
})

test('incomplete selections, invalid quantities and an already-running Buy Now cannot add or report items', () => {
  for (const options of [{ canPurchase: false }, { quantity: 0 }, { quantity: 1.5 }]) {
    const h = purchaseHandlers(options)
    h.handleAdd(); h.handleBuyNow()
    assert.deepEqual(h.calls, [])
  }
  const running = purchaseHandlers({ buyingNow: true })
  running.handleBuyNow()
  assert.deepEqual(running.calls, [])
})
