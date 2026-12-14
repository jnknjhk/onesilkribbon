const { loadPaymentModule } = require('./helpers/load-payment-module.cjs')
const { storefrontCopy } = require('../lib/storefront-copy.js')
const { readShippingSettings } = require('../lib/read-shipping-settings.js')
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
const load = loadPaymentModule

const pricing = load('lib/pricing.js', {}, '({ calculateTotals, gbpToPence, penceToGBP, cartSubtotalPence, couponDiscountPence, SHIPPING_RATE, FREE_SHIPPING_THRESHOLD })')
const pricingSource = read('lib/order-pricing.js')
  .replace(/^import .*$/gm, '')
  .replace(/^export (?=const |function |async function)/gm, '')
const makePricing = db => new Function(...Object.keys({ ...pricing, ...db, storefrontCopy, readShippingSettings }),
  pricingSource + ';return { computeAuthoritativeOrder, checkoutPricingFailure }'
)(...Object.values({ ...pricing, ...db, storefrontCopy, readShippingSettings }))

function db({ sku = {}, coupon = null } = {}) {
  return {
    FABRIC_COLLECTION: 'silk-fabric',
    addFabricLengths: (a, b) => a + b,
    fabricQuantityError: () => null,
    fabricSkuDescription: () => '',
    isFabricLength: qty => Number.isInteger(qty),
    skuAttributes: () => ({ Colour: 'Pink' }),
    supabaseAdmin: {
      from(table) {
        const q = {
          select: () => q,
          in: () => q,
          eq: (field,value) => { if (field === 'code') q.code = value; return q },
          single: async () => table === 'coupons'
            ? (coupon && q.code === coupon.code ? { data: coupon, error: null } : { data: null, error: Error('not found') })
            : { data: null, error: null },
          then: (resolve, reject) => {
            const data = table === 'product_skus'
              ? [{ id: 'sku', product_id: 'product', price_gbp: sku.price || '10', stock_qty: 5, is_active: true, colour: 'Pink', width_mm: 7, length_m: 10, attributes: {}, sku_code: 'SKU-1', ...sku }]
              : table === 'products'
                ? [{ id: 'product', name: 'Silk Ribbon', is_active: true, slug: 'silk', collection: 'fine-silk-ribbons', attribute_config: [], specifications: [] }]
                : []
            return Promise.resolve({ data, error: null }).then(resolve, reject)
          },
        }
        return q
      },
    },
  }
}

const expiredCoupon = {
  code: 'OLD', discount_type: 'percentage', discount_value: 10, min_order_gbp: 0,
  max_uses: null, uses_count: 0, expires_at: '2020-01-01T00:00:00Z',
}

test('an expired coupon returns a distinct code and a quote without the discount', async () => {
  const { computeAuthoritativeOrder } = makePricing(db({ coupon: expiredCoupon }))
  const result = await computeAuthoritativeOrder({ items: [{ skuId: 'sku', qty: 1 }], couponCode: 'OLD' })
  assert.equal(result.ok, false)
  assert.equal(result.code, 'coupon_unavailable')
  assert.match(result.error, /removed from this order/i)
  assert.equal(result.totals.discount, '0.00')
  assert.equal(result.totals.couponCode, '')
  assert.equal(result.totals.total, '13.95', 'shipping is recalculated without the coupon')
})

test('removing a coupon that had crossed free shipping restores the shipping charge correctly', async () => {
  const { computeAuthoritativeOrder } = makePricing(db({ coupon: expiredCoupon, sku: { price: '46' } }))
  const result = await computeAuthoritativeOrder({ items: [{ skuId: 'sku', qty: 1 }], couponCode: 'OLD' })
  assert.equal(result.code, 'coupon_unavailable')
  assert.equal(result.totals.shipping, '0.00')
  assert.equal(result.totals.freeShipping, true)
  assert.equal(result.totals.total, '46.00')
})

test('both payment providers return the new quote and coupon code with the conflict', async () => {
  const { checkoutPricingFailure } = makePricing(db())
  const failed = {
    ok: false, code: 'coupon_unavailable', error: 'Promo removed',
    totals: { subtotal: '10.00', shipping: '3.95', discount: '0.00', total: '13.95', couponCode: '', freeShipping: false },
    lineItems: [{ skuId: 'sku', price: '10.00' }],
  }
  for (const file of ['app/api/stripe/create-checkout-session/route.js', 'app/api/paypal/create-order/route.js']) {
    let prepared = 0
    const POST = load(file, {
      claimCheckout: async () => ({ key: 'k', recover: null }),
      assertCheckoutClaim: async () => true,
      saveCheckoutReply: async () => {}, discardUnusedCheckoutClaim: async () => {},
      newOrderNumber: () => 'order',
      checkoutForm: value => value,
      refreshCheckoutReservations: async () => {},
      getAuthUser: async () => null,
      computeAuthoritativeOrder: async () => failed,
      checkoutPricingFailure,
      prepareOrder: async () => { prepared++ },
      prepareStripeOrder: async () => { prepared++ },
      errorResponse: () => Response.json({ error: 'retry' }, { status: 503 }),
    }, 'POST')
    const response = await POST({ json: async () => ({ items: [{ skuId: 'sku', qty: 1 }], form: {}, coupon: { code: 'OLD' } }) })
    assert.equal(response.status, 409)
    const body = await response.json()
    assert.equal(body.code, 'coupon_unavailable')
    assert.equal(body.totals.total, '13.95')
    assert.deepEqual(body.lineItems, [{ skuId: 'sku', price: '10.00' }])
    assert.equal(prepared, 0, 'no stock or provider action for an invalid coupon')
  }
})

test('checkout offers an explicit remove/replace path and re-confirms the new total', () => {
  const page = read('app/checkout/page.jsx')
  assert.match(page, /coupon_unavailable/)
  assert.match(page, /handlePricingConflict/)
  assert.match(page, /removeCoupon/)
  assert.match(page, />\s*Remove\s*</)
  assert.match(page, /setUpdatedQuote\(null\)/)
})

test('short and historic welcome codes resolve to the actual stored code before payment', async () => {
  for (const code of ['OSR-K8XM7PR4', 'WELCOME-' + 'A'.repeat(32), 'OSRK8XM7PR4']) {
    const { computeAuthoritativeOrder } = makePricing(db({ coupon: { ...expiredCoupon, code, expires_at:null } }))
    const result = await computeAuthoritativeOrder({ items:[{skuId:'sku',qty:1}], couponCode:' ' + code.toLowerCase().replace('-','') + ' ' })
    assert.equal(result.totals.couponCode,code)
    assert.equal(Number(result.totals.discount),1)
  }
})
