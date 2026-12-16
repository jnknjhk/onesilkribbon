const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { loadPaymentModule } = require('./helpers/load-payment-module.cjs')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')
const strip = source => source.replace(/^import .*$/gm, '').replace(/^export /gm, '')
const load = loadPaymentModule

const pricedWithCoupon = {
  ok: true,
  lineItems: [{ skuId: 'sku', price: '10.00', name: 'Silk', qty: 1 }],
  totals: { subtotal: '10.00', shipping: '3.95', discount: '1.00', total: '12.95', couponCode: 'SAVE' },
}
const pricedWithoutCoupon = {
  ok: true,
  lineItems: [{ skuId: 'sku', price: '10.00', name: 'Silk', qty: 1 }],
  totals: { subtotal: '10.00', shipping: '3.95', discount: '0.00', total: '13.95', couponCode: '' },
}
const pricingFailure = priced => Response.json({ code: priced.code, error: priced.error, totals: priced.totals,
  lineItems: priced.lineItems?.map(({ skuId, price }) => ({ skuId, price })) }, { status: 409 })

function stripeRoute(overrides = {}) {
  const created = []
  const updates = []
  const replies = []
  const POST = load('app/api/stripe/create-checkout-session/route.js', {
    Stripe: class { constructor() { this.checkout = { sessions: { create: async params => {
      created.push(params)
      return { id: 'cs_new', url: 'https://stripe.test/new' }
    } } } } },
    supabaseAdmin: { from(table) {
      const q = {
        update: values => { updates.push({ table, values }); return q }, eq: () => q, select: () => q, is: () => q,
        single: async () => ({ data: { id: 'x' }, error: null }),
        then: (resolve, reject) => Promise.resolve({ error: null }).then(resolve, reject),
      }
      return q
    } },
    gbpToPence: () => 2000,
    computeAuthoritativeOrder: async ({ couponCode }) => couponCode ? pricedWithCoupon : pricedWithoutCoupon,
    checkoutPriceChange: () => null,
    checkoutPricingFailure: pricingFailure,
    getAuthUser: async () => null,
    errorResponse: (err, options) => Response.json({ error: err.message }, { status: options?.status || 503 }),
    saveCheckoutDetailsToAccount: async () => {},
    newOrderNumber: () => 'new-order',
    orderRecord: () => ({}),
    checkoutForm: value => value,
    createCancelProof: () => 'proof',
    refreshCheckoutReservations: async () => {},
    prepareStripeOrder: async () => {},
    beginStripeCreation: async () => {},
    releaseFailedStripeCreation: async () => {},
    recoverStripeCheckout: async () => ({ status: 'unknown' }),
    claimCheckout: async () => ({ key: 'claim' }),
    assertCheckoutClaim: async () => true,
    saveCheckoutReply: async (key, orderNumber, reply, expiresAt) => { replies.push({ reply }) },
    discardUnusedCheckoutClaim: async () => {},
    publicOrigin: () => 'https://www.onesilkribbon.com/',
    ...overrides,
  }, 'POST')
  return { POST, created, updates, replies }
}

function paypalRoute(overrides = {}) {
  const calls = { token: 0, created: 0, inserts: 0, released: 0 }
  let createdBody = null
  const POST = load('app/api/paypal/create-order/route.js', {
    supabaseAdmin: { from(table) {
      if (table === 'orders') {
        const q = {
          select: () => q, eq: () => q,
          maybeSingle: async () => ({ data: { status: overrides.orderStatus || 'pending' }, error: null }),
        }
        return q
      }
      if (table === 'paypal_sessions') {
        return { insert: async () => { calls.inserts++; return { error: null } } }
      }
      const q = {
        insert: async () => { calls.inserts++; return { error: null } },
        update: () => q, eq: () => q, select: () => q, is: () => q,
        single: async () => ({ data: { id: 'x' }, error: null }),
        then: (resolve, reject) => Promise.resolve({ error: null }).then(resolve, reject),
      }
      return q
    } },
    computeAuthoritativeOrder: async ({ couponCode }) => couponCode ? pricedWithCoupon : pricedWithoutCoupon,
    checkoutPriceChange: () => null,
    checkoutPricingFailure: pricingFailure,
    getAuthUser: async () => null,
    errorResponse: (err, options) => Response.json({ error: err.message }, { status: options?.status || 503 }),
    newOrderNumber: () => 'OSR-NEW',
    orderRecord: () => ({}),
    prepareOrder: async () => {},
    saveCheckoutDetailsToAccount: async () => {},
    checkoutForm: value => value,
    createCancelProof: () => 'proof',
    releaseFailedPayPalCreation: async () => { calls.released++ },
    recoverPayPalCheckout: async () => ({ status: 'unknown' }),
    refreshCheckoutReservations: async () => {},
    claimCheckout: async () => ({ key: 'claim' }),
    assertCheckoutClaim: async () => true,
    saveCheckoutReply: async () => {},
    discardUnusedCheckoutClaim: async () => {},
    lineSubtotalPence: () => 2000,
    penceToGBP: () => '20.00',
    publicOrigin: () => 'https://www.onesilkribbon.com/',
    fetch: async (url, options) => {
      if (String(url).endsWith('/v1/oauth2/token')) { calls.token++; return Response.json({ access_token: 'token' }) }
      calls.created++
      createdBody = JSON.parse(options.body)
      return Response.json({ id: 'PPNEW', links: [{ rel: 'approve', href: 'https://paypal.test/approve' }] })
    },
    ...overrides,
  }, 'POST')
  return { POST, calls, body: () => createdBody }
}

const body = extra => ({
  items: [{ skuId: 'sku', qty: 1 }],
  form: { email: 'buyer@example.com', country: 'GB' },
  coupon: { code: 'SAVE' },
  totals: {},
  requestKey: 'req',
  ...extra,
})

test('provider redirect URLs use publicOrigin with a trailing slash removed', async () => {
  const stripe = stripeRoute()
  const response = await stripe.POST({ json: async () => body(), headers: new Headers() })
  assert.equal(response.status, 200)
  assert.equal(stripe.created.length, 1)
  const { success_url, cancel_url } = stripe.created[0]
  assert.match(success_url, /^https:\/\/www\.onesilkribbon\.com\/api\/payment-confirmation\?order=new-order&session_id=\{CHECKOUT_SESSION_ID\}$/)
  assert.match(cancel_url, /^https:\/\/www\.onesilkribbon\.com\/api\/stripe\/cancel\?order=new-order&proof=proof$/)
  assert.ok(!success_url.includes('com//'))

  const paypal = paypalRoute()
  const paypalResponse = await paypal.POST({ json: async () => body(), headers: new Headers() })
  assert.equal(paypalResponse.status, 200)
  const context = paypal.body().application_context
  assert.match(context.return_url, /^https:\/\/www\.onesilkribbon\.com\/api\/paypal\/capture\?order=OSR-NEW$/)
  assert.match(context.cancel_url, /^https:\/\/www\.onesilkribbon\.com\/api\/paypal\/cancel\?order=OSR-NEW&proof=proof$/)
  assert.ok(!context.cancel_url.includes('com//'))
})

test('coupon race during preparation returns coupon_unavailable with a fresh quote', async () => {
  const raced = Object.assign(new Error('Promo code already reserved or used'), { code: 'P0001' })
  for (const [kind, build] of [['stripe', () => stripeRoute({ prepareStripeOrder: async () => { throw raced } })],
    ['paypal', () => paypalRoute({ prepareOrder: async () => { throw raced } })]]) {
    const h = build()
    const response = await h.POST({ json: async () => body(), headers: new Headers() })
    assert.equal(response.status, 409, kind)
    const data = await response.json()
    assert.equal(data.code, 'coupon_unavailable')
    assert.equal(data.totals.couponCode, '')
    assert.equal(data.totals.total, '13.95')
    assert.deepEqual(data.lineItems, [{ skuId: 'sku', price: '10.00' }])
    if (kind === 'stripe') assert.equal(h.created.length, 0)
    else assert.equal(h.calls.created, 0)
  }
})

test('PayPal create-order re-checks the checkout claim after preparing', async () => {
  let claimChecks = 0
  const h = paypalRoute({
    assertCheckoutClaim: async () => { claimChecks++; return claimChecks < 2 },
  })
  const response = await h.POST({ json: async () => body(), headers: new Headers() })
  assert.equal(response.status, 409)
  assert.equal((await response.json()).code, 'checkout_restarted')
  assert.equal(claimChecks, 2)
  assert.equal(h.calls.token, 0, 'losing the claim must stop before contacting PayPal')
  assert.equal(h.calls.created, 0)
})

test('PayPal create-order refuses to save a session when the order is no longer pending', async () => {
  const h = paypalRoute({ orderStatus: 'cancelled' })
  const response = await h.POST({ json: async () => body(), headers: new Headers() })
  assert.equal(response.status, 503)
  assert.equal(h.calls.inserts, 0)
  assert.equal(h.calls.released, 1, 'the orphaned local reservation is released')
})

test('coupon preview counts active and capturing reservations against max_uses', async () => {
  const pricingBindings = load('lib/pricing.js', {}, '({ calculateTotals, gbpToPence, penceToGBP, cartSubtotalPence, couponDiscountPence, SHIPPING_RATE, FREE_SHIPPING_THRESHOLD })')
  const source = strip(read('lib/order-pricing.js'))
  const make = (reserved, coupon) => {
    const db = {
      FABRIC_COLLECTION: 'silk-fabric', addFabricLengths: (a, b) => a + b, fabricQuantityError: () => null,
      fabricSkuDescription: () => '', isFabricLength: qty => Number.isInteger(qty), skuAttributes: () => ({ Colour: 'Pink' }),
      supabaseAdmin: { from(table) {
        const q = {
          select: () => q, in: () => q, eq: () => q,
          single: async () => table === 'coupons'
            ? { data: coupon, error: coupon ? null : new Error('not found') }
            : { data: null, error: null },
          then: (resolve, reject) => {
            let result = { data: [], error: null }
            if (table === 'checkout_reservations') result = { count: reserved, error: null }
            if (table === 'product_skus') result = { data: [{ id: 'sku', product_id: 'product', price_gbp: '10.00', stock_qty: 5, is_active: true, colour: 'Pink', width_mm: 7, length_m: 10, attributes: {}, sku_code: 'SKU-1' }], error: null }
            if (table === 'products') result = { data: [{ id: 'product', name: 'Silk Ribbon', is_active: true, slug: 'silk', collection: 'fine-silk-ribbons', attribute_config: [], specifications: [] }], error: null }
            return Promise.resolve(result).then(resolve, reject)
          },
        }
        return q
      } },
    }
    return new Function(...Object.keys({ ...pricingBindings, ...db, storefrontCopy: require('../lib/storefront-copy.js').storefrontCopy, readShippingSettings: require('../lib/read-shipping-settings.js').readShippingSettings }),
      source + ';return computeAuthoritativeOrder')(...Object.values({ ...pricingBindings, ...db, storefrontCopy: require('../lib/storefront-copy.js').storefrontCopy, readShippingSettings: require('../lib/read-shipping-settings.js').readShippingSettings }))
  }
  const coupon = {
    code: 'SAVE', discount_type: 'percentage', discount_value: 10, min_order_gbp: 0,
    max_uses: 1, uses_count: 0, expires_at: null,
  }
  const free = await make(0, coupon)({ items: [{ skuId: 'sku', qty: 1 }], couponCode: 'SAVE' })
  assert.equal(free.ok, true)
  assert.equal(free.totals.discount, '1.00')
  const held = await make(1, coupon)({ items: [{ skuId: 'sku', qty: 1 }], couponCode: 'SAVE' })
  assert.equal(held.ok, false)
  assert.equal(held.code, 'coupon_unavailable')
  assert.equal(held.totals.discount, '0.00')
})

test('reconcileExpiredStripeReservations verifies expired attempts through Stripe before release', async () => {
  process.env.STRIPE_SECRET_KEY = 'sk_test_p2_5_expiry'
  const scope = crypto.createHash('sha256').update(process.env.STRIPE_SECRET_KEY).digest('hex')
  const old = new Date(Date.now() - 60 * 60 * 1000).toISOString()
  const releases = []
  const queries = []
  const ordersTable = { order_number: 'expired-order', payment_method: 'stripe', status: 'pending', total_gbp: 20, payment_intent_id: 'cs_expired', created_at: old }
  const attemptTable = { order_number: 'expired-order', expires_at: old, provider_scope: scope, provider_started_at: old, created_at: old, session_id: 'cs_expired' }
  const supabaseAdmin = {
    from(table) {
      const state = { table, filters: [], columns: null }
      queries.push(state)
      const q = {
        select(columns) { state.columns = columns; return q },
        eq(column, value) { state.filters.push(['eq', column, value]); return q },
        not(column, op, value) { state.filters.push(['not', column, op, value]); return q },
        lt(column, value) { state.filters.push(['lt', column, value]); return q },
        order() { return q }, limit() { return q },
        is() { return q }, update() { return q },
        maybeSingle: async () => ({ data: table === 'orders' ? ordersTable : attemptTable, error: null }),
        then: (resolve, reject) => Promise.resolve({ data: [{ order_number: 'expired-order' }], error: null }).then(resolve, reject),
      }
      return q
    },
    rpc: async (name, args) => { releases.push({ name, args }); return { data: null, error: null } },
  }
  const stripe = { checkout: { sessions: {
    retrieve: async () => ({ id: 'cs_expired', status: 'expired', payment_status: 'unpaid',
      currency: 'gbp', amount_total: 2000, metadata: { orderNumber: 'expired-order' } }),
    list: async () => ({ data: [], has_more: false }),
    expire: async () => { throw new Error('already expired') },
  } } }
  const { reconcileExpiredStripeReservations } = load('lib/stripe-reservations.js', {
    Stripe: class {}, createHash: crypto.createHash, supabaseAdmin,
    recordPayment: async () => {}, completeOrder: async () => {}, deliverNotifications: async () => {},
    checkoutClaimActive: async () => false,
  }, '({ reconcileExpiredStripeReservations })')
  const summary = await reconcileExpiredStripeReservations({ stripe, limit: 5 })
  assert.equal(summary.checked, 1)
  assert.equal(summary.released, 1)
  assert.equal(summary.errors, 0)
  assert.equal(releases.length, 1)
  assert.equal(releases[0].name, 'release_checkout_reservation')
  assert.equal(releases[0].args.p_order_number, 'expired-order')
  const outer = queries.find(query => query.columns?.includes('orders!inner'))
  assert.ok(outer, 'the sweep selects only pending stripe attempts with an expired deadline')
  assert.ok(outer.filters.some(filter => filter[0] === 'eq' && filter[1] === 'orders.status' && filter[2] === 'pending'))
  assert.ok(outer.filters.some(filter => filter[0] === 'not' && filter[1] === 'provider_started_at'))
  assert.ok(outer.filters.some(filter => filter[0] === 'lt' && filter[1] === 'expires_at'))
})
