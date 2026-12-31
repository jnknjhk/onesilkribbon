const { loadPaymentModule } = require('./helpers/load-payment-module.cjs')
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHmac, timingSafeEqual, createHash } = require('node:crypto')
const { NextRequest, NextResponse } = require('next/server')

process.env.SUPABASE_SERVICE_KEY = 'test-cancel-key'
process.env.NEXT_PUBLIC_SITE_URL = 'https://onesilkribbon.com'
process.env.PAYPAL_MODE = 'sandbox'
process.env.NEXT_PUBLIC_PAYPAL_CLIENT_ID = 'test-client'
process.env.PAYPAL_SECRET = 'test-secret'

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')
const load = loadPaymentModule

test('cancel proof only validates the matching order and rejects tampering', () => {
  const create = load('lib/payment-proof.js', { createHmac, timingSafeEqual, createHash }, 'createCancelProof')
  const verify = load('lib/payment-proof.js', { createHmac, timingSafeEqual, createHash }, 'verifyCancelProof')
  const createConfirmation = load('lib/payment-proof.js', { createHmac, timingSafeEqual, createHash }, 'createPaymentProof')
  const proof = create('OSR-TEST')
  assert.equal(verify(proof, 'OSR-TEST'), true)
  assert.equal(verify(proof, 'OSR-OTHER'), false)
  assert.equal(verify(proof.slice(0, -1) + (proof.endsWith('a') ? 'b' : 'a'), 'OSR-TEST'), false)
  assert.equal(verify('not-a-proof', 'OSR-TEST'), false)
  assert.equal(verify(createConfirmation('OSR-TEST'), 'OSR-TEST'), false)
})

test('Stripe cancel redirects to the basket only after the provider confirms cancellation', async () => {
  const make = overrides => load('app/api/stripe/cancel/route.js', {
    NextResponse,
    verifyCancelProof: () => true,
    reconcileStripeReservation: async () => ({ status: 'cancelled' }),
    ...overrides,
  }, 'GET')
  const request = () => new NextRequest('https://onesilkribbon.com/api/stripe/cancel?order=OSR-TEST&proof=x')

  let response = await make()(request())
  assert.equal(response.status, 307)
  assert.equal(response.headers.get('location'), 'https://onesilkribbon.com/checkout?payment_error=cancelled')
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer')
  assert.equal(response.headers.get('cache-control'), 'no-store')

  let reconciled = 0
  response = await make({
    verifyCancelProof: () => false,
    reconcileStripeReservation: async () => { reconciled++; return { status: 'cancelled' } },
  })(request())
  assert.equal(response.headers.get('location'), 'https://onesilkribbon.com/checkout?payment_error=cancel_failed')
  assert.equal(reconciled, 0)

  response = await make({ verifyCancelProof: () => false })(request())
  assert.equal(response.headers.get('location'), 'https://onesilkribbon.com/checkout?payment_error=cancel_failed')

  response = await make({ reconcileStripeReservation: async () => ({ status: 'paid' }) })(request())
  assert.equal(response.headers.get('location'), 'https://onesilkribbon.com/checkout?payment_error=already_paid')

  response = await make({ reconcileStripeReservation: async () => { throw new Error('provider down') } })(request())
  assert.equal(response.headers.get('location'), 'https://onesilkribbon.com/checkout?payment_error=cancel_failed')
})

test('PayPal cancel releases the local reservation only when no capture exists', async () => {
  const make = ({ session = { paypal_order_id: 'PP1' }, provider = { status: 'CREATED' }, rpcError = null, getPayPalOrder } = {}) => {
    const calls = { rpc: [], recovered: 0 }
    const db = {
      from: () => ({
        select: () => ({
          eq: () => ({ maybeSingle: async () => ({ data: session, error: null }) }),
        }),
      }),
      rpc: async (name, args) => {
        calls.rpc.push({ name, args })
        return { error: rpcError }
      },
    }
    const GET = load('app/api/paypal/cancel/route.js', {
      NextResponse,
      verifyCancelProof: () => true,
      supabaseAdmin: db,
      getPayPalOrder: getPayPalOrder || (async () => provider),
      recoverPayPal: async () => { calls.recovered++ },
    }, 'GET')
    return { calls, GET }
  }
  const request = () => new NextRequest('https://onesilkribbon.com/api/paypal/cancel?order=OSR-TEST&proof=x')

  let h = make()
  let response = await h.GET(request())
  assert.equal(response.headers.get('location'), 'https://onesilkribbon.com/checkout?payment_error=cancelled')
  assert.deepEqual(h.calls.rpc, [{
    name: 'release_checkout_reservation',
    args: { p_order_number: 'OSR-TEST', p_reason: 'PayPal 付款已取消' },
  }])
  assert.equal(h.calls.recovered, 0)

  h = make({ provider: { status: 'COMPLETED', purchase_units: [] } })
  response = await h.GET(request())
  assert.equal(response.headers.get('location'), 'https://onesilkribbon.com/checkout?payment_error=already_paid')
  assert.equal(h.calls.rpc.length, 0)
  assert.equal(h.calls.recovered, 1)

  h = make({ session: null })
  response = await h.GET(request())
  assert.equal(response.headers.get('location'), 'https://onesilkribbon.com/checkout?payment_error=cancelled')
  assert.equal(h.calls.rpc.length, 1)

  h = make({ getPayPalOrder: async () => { throw new Error('PayPal order not found') } })
  response = await h.GET(request())
  assert.equal(response.headers.get('location'), 'https://onesilkribbon.com/checkout?payment_error=cancelled')
  assert.equal(h.calls.rpc.length, 1)

  h = make({ rpcError: new Error('Payment evidence exists; reconcile before cancellation') })
  response = await h.GET(request())
  assert.equal(response.headers.get('location'), 'https://onesilkribbon.com/checkout?payment_error=already_paid')
})

test('checkout blocks a second submit before React re-renders', () => {
  const checkout = read('app/checkout/page.jsx')
  assert.match(checkout, /submittingRef\.current = true/)
  assert.match(checkout, /Promise\.resolve\(request\)\.finally/)
  assert.match(read('app/api/paypal/create-order/route.js'), /releaseFailedPayPalCreation/)
  assert.match(read('app/api/stripe/create-checkout-session/route.js'), /createCancelProof/)
})

function paymentHarness(paymentMethod, fetchResponse, handlePricingConflict = () => false) {
  const source = read('app/checkout/page.jsx')
  const start = source.indexOf('  const handlePayment =')
  const handlers = source.slice(start, source.indexOf('  const country = getCountry(form.country)', start))
  const items = [{ skuId: 'sku', qty: 1 }]
  const attempt = { requestKey: 'request-key', storageKey: 'request-storage-key' }
  const form = { firstName: 'Test' }
  const calls = []
  const state = { drafts: [], stockError: '', paymentError: '', loading: false }
  const bindings = {
    paymentMethod, items, form, handlePricingConflict,
    user: { accessToken: 'test-token' },
    validate: () => true, shippingSettings: {}, pricingReady: true, loading: false, couponLoading: false, coupon:{code:'OSR-K8XM7PR4'}, submittingRef: { current: false },
    preparePaymentRequest: async () => ({ body: JSON.stringify({ requestKey: attempt.requestKey }), attempt }),
    setLoading: value => { state.loading = value },
    setStockError: value => { state.stockError = value },
    setPaymentRequestError: value => { state.paymentError = value },
    saveCheckoutDraft: value => state.drafts.push(value),
    sessionStorage: { setItem: (key, value) => { state.snapshot = { key, value: JSON.parse(value) } } },
    window: { location: { set href(url) { state.redirect = url } } },
    fetch: (endpoint, options) => {
      calls.push({ endpoint, ...options })
      return fetchResponse()
    },
  }
  const actions = new Function(...Object.keys(bindings), handlers + '\nreturn {handlePayment,handleSubmit}')(...Object.values(bindings))
  return { ...actions, state, calls, items, attempt, form }
}

test('checkout preserves the provider endpoint and basket reference with or without an explicit reference', async () => {
  for (const [method, endpoint, url, urlKey, explicitKey, snapshotKey, fallback] of [
    ['stripe', '/api/stripe/create-checkout-session', 'https://stripe.test/c/pay/cs_old', 'url', 'sessionId', 'sessionId', 'cs_old'],
    ['paypal', '/api/paypal/create-order', 'https://paypal.test/checkout?token=PPOLD', 'approvalUrl', 'checkoutToken', 'token', 'PPOLD'],
  ]) {
    for (const reference of [undefined, 'explicit-reference']) {
      const h = paymentHarness(method, () => Response.json({ [urlKey]: url, [explicitKey]: reference }))
      await h.handlePayment()
      assert.deepEqual(h.calls, [{
        endpoint, method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-token' },
        body: JSON.stringify({ requestKey: h.attempt.requestKey }),
      }])
      assert.deepEqual(h.state.drafts, [h.form])
      assert.deepEqual(h.state.snapshot, {
        key: 'osr-checkout-basket', value: { items: h.items, attempt: h.attempt, couponCode:'OSR-K8XM7PR4', [snapshotKey]: reference || fallback },
      })
      assert.equal(h.state.redirect, url)
    }
  }
})

test('both payment methods preserve price review, return recoverable errors, and allow retry after failure', async () => {
  for (const method of ['stripe', 'paypal']) {
    const reviewed = []
    const quote = { code: 'checkout_price_changed', totals: { total: '9.90' }, error: 'Review the new total.' }
    const replies = [
      Response.json(quote, { status: 409 }),
      Response.json({ error: 'Check your delivery details.' }, { status: 400 }),
      Response.json({ code: 'checkout_in_progress', error: 'Try the same method again.' }, { status: 409 }),
      Response.json({ error: 'Stock changed.' }, { status: 409 }),
      Response.json({}, { status: 503 }),
    ]
    const h = paymentHarness(method, () => replies.shift(), data => {
      if (data.code !== quote.code) return false
      reviewed.push(data)
      return true
    })

    h.handleSubmit()
    h.handleSubmit()
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(h.calls.length, 1)
    assert.deepEqual(reviewed, [quote])
    assert.equal(h.state.loading, false)

    for (const [paymentError, stockError] of [
      ['Check your delivery details.', ''],
      ['Try the same method again.', ''],
      ['', 'Stock changed.'],
      [`We could not open ${method === 'stripe' ? 'card' : 'PayPal'} checkout. Please try again or contact us.`, ''],
    ]) {
      h.handleSubmit()
      await new Promise(resolve => setImmediate(resolve))
      assert.equal(h.state.loading, false)
      assert.equal(h.state.paymentError, paymentError)
      assert.equal(h.state.stockError, stockError)
    }
    assert.equal(h.calls.length, 5)
    assert.equal(h.state.redirect, undefined)
    assert.equal(h.state.snapshot, undefined)
  }
})

test('PayPal create-order releases the reservation when no approval URL can be returned', async () => {
  const make = ({ orderResponse = Response.json({ id: 'PP1', links: [{ rel: 'approve', href: 'https://paypal.test/approve' }] }), insertError = null } = {}) => {
    const released = []
    let checkoutContext
    const POST = load('app/api/paypal/create-order/route.js', {
      claimCheckout: async () => ({ key: "checkout-key" }), assertCheckoutClaim: async () => true, saveCheckoutReply: async () => {}, discardUnusedCheckoutClaim: async () => {},
      supabaseAdmin: { from: () => ({ insert: async () => ({ error: insertError }) }) },
      computeAuthoritativeOrder: async () => ({
        ok: true,
        lineItems: [{ name: 'Silk', skuDesc: '7mm', qty: 1, price: '10' }],
        totals: { subtotal: '10', shipping: '0', discount: '0', total: '10', couponCode: '' },
      }),
      getAuthUser: async () => null,
      errorResponse: () => Response.json({ error: 'retry' }, { status: 503 }),
      newOrderNumber: () => 'OSR-2026-TEST',
      orderRecord: () => ({}),
      prepareOrder: async () => {},
      checkoutForm: value => value,
      createCancelProof: () => 'cancel-proof',
      releaseFailedPayPalCreation: async orderNumber => { released.push(orderNumber) },
      refreshCheckoutReservations: async () => {},
      fetch: async (url, options) => {
        if (String(url).endsWith('/v1/oauth2/token')) return Response.json({ access_token: 'token' })
        checkoutContext = JSON.parse(options.body).application_context
        return orderResponse
      },
    }, 'POST')
    return { POST, released, checkoutContext: () => checkoutContext }
  }
  const request = () => ({ json: async () => ({ items: [], form: {} }) })

  let h = make({ orderResponse: Response.json({}, { status: 500 }) })
  let response = await h.POST(request())
  assert.equal(response.status, 503)
  assert.deepEqual(h.released, ['OSR-2026-TEST'])

  h = make({ insertError: new Error('database down') })
  response = await h.POST(request())
  assert.equal(response.status, 503)
  assert.deepEqual(h.released, ['OSR-2026-TEST'])

  h = make()
  response = await h.POST(request())
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { approvalUrl: 'https://paypal.test/approve', checkoutToken: 'PP1' })
  assert.equal(h.checkoutContext().shipping_preference, 'SET_PROVIDED_ADDRESS')
  assert.deepEqual(h.released, [])
  assert.match(h.checkoutContext().cancel_url, /\/api\/paypal\/cancel\?order=OSR-2026-TEST&proof=cancel-proof/)
})
