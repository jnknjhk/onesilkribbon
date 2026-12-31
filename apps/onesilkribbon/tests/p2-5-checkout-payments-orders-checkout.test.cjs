const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')

test('basket changes clear a stale applied coupon and its quote', () => {
  const page = read('app/checkout/page.jsx')
  const effectSource = page.match(/useEffect\(\(\) => \{\n    if \(!coupon\) return[\s\S]*?\}, \[items, coupon\]\)/)
  assert.ok(effectSource, 'coupon basket binding effect is missing')
  const run = (coupon, items, applied) => {
    const calls = []
    let effect
    new Function('useEffect', 'coupon', 'items', 'appliedCouponItems', 'setCoupon', 'setUpdatedQuote', 'setCouponError',
      effectSource[0])(callback => { effect = callback }, coupon, items, applied,
      value => calls.push(['coupon', value]), value => calls.push(['quote', value]), value => calls.push(['error', value]))
    effect()
    return calls
  }
  const firstBasket = { skuId: 'sku', qty: 1 }
  const secondBasket = { skuId: 'sku', qty: 2 }
  const applied = { current: firstBasket }
  assert.deepEqual(run({ code: 'SAVE', discountAmount: 5 }, secondBasket, applied), [
    ['coupon', null],
    ['quote', null],
    ['error', 'Your basket changed. Please apply the promo code again.'],
  ])
  assert.equal(applied.current, null)

  applied.current = secondBasket
  assert.deepEqual(run({ code: 'SAVE', discountAmount: 5 }, secondBasket, applied), [])
  assert.equal(applied.current, secondBasket)

  // Every place that applies a coupon records the basket it belongs to.
  assert.match(page, /if \(data\.valid\) \{ setCoupon\(data\); appliedCouponItems\.current = items; setCouponError\(''\) \}/)
  assert.match(page, /setCoupon\(data\)[^\n]*\n\s+appliedCouponItems\.current = items/)
  assert.match(page, /appliedCouponItems\.current = null\n    setCoupon\(null\)/)
})

test('conflict quotes without totals never crash the order summary', () => {
  const page = read('app/checkout/page.jsx')
  assert.match(page, /if \(!data\?\.totals \|\| !Array\.isArray\(data\?\.lineItems\)\)/)
  assert.match(page, /setUpdatedQuote\(null\)/)
  assert.match(page, /setPaymentRequestError\(data\?\.error \|\|/)
})

test('checkout waits for cart hydration before showing the empty basket', () => {
  const page = read('app/checkout/page.jsx')
  assert.match(page, /const \[hydrated, setHydrated\] = useState\(false\)/)
  assert.match(page, /persist\.hasHydrated\(\)/)
  assert.match(page, /persist\.onFinishHydration\?\.\(finish\)/)
  assert.match(page, /if \(items\.length === 0\) \{\n    if \(!hydrated\) return <div[^>]*aria-busy="true" \/>/)
  assert.match(page, /if \(!hydrated \|\| !items\.length \|\| manualCoupon\.current\) return/)
  assert.match(page, /if \(!hydrated \|\| !hasItems \|\| closed\) return\n    const controller = new AbortController\(\)/)
  assert.match(page, /\}, \[form\.country, shippingRetry, hydrated, hasItems, closed\]\)/)
})

test('failed delivery charge loading offers a visible retry beside both buttons', () => {
  const page = read('app/checkout/page.jsx')
  assert.match(page, /const \[shippingRetry, setShippingRetry\] = useState\(0\)/)
  assert.match(page, /const shippingFailed = !shippingSettings && !!shippingError/)
  assert.match(page, /const retryShipping = \(\) => setShippingRetry\(value => value \+ 1\)/)
  assert.match(page, /\}, \[form\.country, shippingRetry, hydrated, hasItems, closed\]\)/)
  assert.match(page, /const hasItems = items\.length > 0/)
  assert.equal((page.match(/Retry delivery charges/g) || []).length, 2)
  assert.match(page, /onClick=\{retryShipping\}/)
  assert.match(page, /setDeliveryQuote\(null\); setShippingError\(/)
  // Paid fallback remains impossible before a successful delivery quote and market rates load.
  assert.match(page, /const pricingReady = Boolean\(marketReady && shippingSettings\)/)
  assert.match(page, /if \(submittingRef\.current \|\| loading \|\| couponLoading \|\| !pricingReady \|\| !validate\(\)\) return/)
  assert.match(page, /disabled=\{couponLoading \|\| loading \|\| !pricingReady\}/)
})

test('PayPal is hidden at checkout while the merchant account is unavailable; card payment is the default', () => {
  const page = read('app/checkout/page.jsx')
  assert.match(page, /const PAYPAL_ENABLED = false/)
  assert.match(page, /const PAYMENT_OPTIONS = \[/)
  assert.match(page, /PAYPAL_ENABLED \? \[\{ id: 'paypal', label: 'PayPal'/)
  assert.match(page, /\{ id: 'stripe', label: 'Pay by Card'/)
  assert.match(page, /const DEFAULT_PAYMENT_METHOD = PAYPAL_ENABLED \? 'paypal' : 'stripe'/)
  assert.match(page, /useState\(DEFAULT_PAYMENT_METHOD\)/)
  assert.match(page, /PAYMENT_OPTIONS\.map\(opt =>/)
  assert.doesNotMatch(page, /\{ id:'paypal', label:'PayPal'/)
  assert.match(page, /\/api\/stripe\/create-checkout-session/)
  assert.doesNotMatch(read('app/terms/page.jsx'), /We accept payment via PayPal/)
})
