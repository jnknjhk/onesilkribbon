const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
function load(file, bindings, exported) {
  const source = read(file)
    .replace(/^import .*$/gm, '')
    .replace(/export async function/g, 'async function')
    .replace(/^export (?=const |function )/gm, '')
  return new Function(...Object.keys(bindings), source + `;return ${exported}`)(...Object.values(bindings))
}
const future = new Date(Date.now() + 30 * 60 * 1000).toISOString()

function stripeRouteBindings(overrides = {}) {
  const replies = []
  const counters = { prepared: 0, created: 0, claims: [] }
  const POST = load('app/api/stripe/create-checkout-session/route.js', {
    Stripe: class { constructor() {
      this.checkout = { sessions: { create: async () => { counters.created++; return { id: 'cs_new', url: 'https://stripe.test/new' } } } }
    } },
    supabaseAdmin: {
      from() {
        const q = {
          update: () => q, eq: () => q, select: () => q, is: () => q,
          single: async () => ({ data: { id: 'x' }, error: null }),
          then: (resolve, reject) => Promise.resolve({ error: null }).then(resolve, reject),
        }
        return q
      },
    },
    gbpToPence: () => 2000,
    computeAuthoritativeOrder: async () => ({ ok: true, lineItems: [], totals: { total: '20', subtotal: '20', shipping: '0', discount: '0' } }),
    checkoutPriceChange: () => null,
    checkoutPricingFailure: () => Response.json({ error: 'pricing' }, { status: 409 }),
    getAuthUser: async () => null,
    errorResponse: (err, options) => Response.json({ error: err.message }, { status: options.status }),
    saveCheckoutDetailsToAccount: async () => {},
    newOrderNumber: () => 'new-order',
    orderRecord: () => ({}),
    checkoutForm: value => value,
    createCancelProof: () => 'proof',
    refreshCheckoutReservations: async () => {},
    prepareStripeOrder: async () => { counters.prepared++ },
    beginStripeCreation: async () => {},
    releaseFailedStripeCreation: async () => {},
    recoverStripeCheckout: async () => ({ status: 'unknown' }),
    claimCheckout: async context => {
      counters.claims.push(context.orderNumber)
      return counters.claims.length === 1 ? { key: 'claim', recover: { orderNumber: 'old-order' } } : { key: 'claim-new' }
    },
    assertCheckoutClaim: async () => true,
    saveCheckoutReply: async (key, orderNumber, reply, expiresAt) => { replies.push({ key, orderNumber, reply, expiresAt }) },
    discardCheckoutClaim: async () => {},
    ...overrides,
  }, 'POST')
  return { POST, replies, counters }
}

test('a Stripe retry returns the recovered session without preparing or creating another', async () => {
  const h = stripeRouteBindings({
    recoverStripeCheckout: async () => ({
      status: 'open', url: 'https://stripe.test/old', sessionId: 'cs_old', expiresAt: future,
    }),
  })
  const response = await h.POST({ json: async () => ({ items: [], form: { email: 'x@example.test' }, requestKey: 'req' }) })
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { url: 'https://stripe.test/old', sessionId: 'cs_old' })
  assert.equal(h.counters.prepared, 0)
  assert.equal(h.counters.created, 0)
  assert.equal(h.replies.length, 1)
  assert.equal(h.replies[0].orderNumber, 'old-order')
})

test('a Stripe retry releases an unusable old session and creates exactly one replacement', async () => {
  const h = stripeRouteBindings({ recoverStripeCheckout: async () => ({ status: 'restart' }) })
  const response = await h.POST({ json: async () => ({ items: [], form: { email: 'x@example.test' }, requestKey: 'req' }) })
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { url: 'https://stripe.test/new', sessionId: 'cs_new' })
  assert.deepEqual(h.counters.claims, ['new-order', 'new-order'])
  assert.equal(h.counters.prepared, 1)
  assert.equal(h.counters.created, 1)
  assert.equal(h.replies.length, 1)
})

test('a Stripe retry never hands out a link while the old checkout is ambiguous', async () => {
  const h = stripeRouteBindings({ recoverStripeCheckout: async () => ({ status: 'unknown' }) })
  const response = await h.POST({ json: async () => ({ items: [], form: { email: 'x@example.test' }, requestKey: 'req' }) })
  assert.equal(response.status, 409)
  assert.equal((await response.json()).code, 'checkout_in_progress')
  assert.equal(h.counters.prepared, 0)
  assert.equal(h.counters.created, 0)
  assert.equal(h.replies.length, 0)
})

test('a second Stripe request cannot cancel the checkout the first request is still starting', async () => {
  let claimCalls = 0
  let signalPrepared
  let releasePreparation
  const prepared = new Promise(resolve => { signalPrepared = resolve })
  const gate = new Promise(resolve => { releasePreparation = resolve })
  const counters = { prepared: 0, begun: 0, releases: 0 }
  const h = stripeRouteBindings({
    claimCheckout: async () => {
      claimCalls++
      // The first request owns the claim; the second is its retry and enters recovery.
      return claimCalls === 1 ? { key: 'claim' } : { key: 'claim', recover: { orderNumber: 'old-order' } }
    },
    prepareStripeOrder: async () => {
      counters.prepared++
      if (counters.prepared === 1) {
        signalPrepared()
        await gate
      }
    },
    beginStripeCreation: async () => { counters.begun++ },
    releaseFailedStripeCreation: async () => { counters.releases++ },
    recoverStripeCheckout: async () => ({ status: 'unknown' }),
  })

  const request = () => h.POST({ json: async () => ({ items: [], form: { email: 'x@example.test' }, requestKey: 'req' }) })
  const first = request()
  await prepared

  const retry = await request()
  assert.equal(retry.status, 409)
  assert.equal((await retry.json()).code, 'checkout_in_progress')
  assert.equal(h.counters.created, 0, 'the retry must not create a replacement session')
  assert.equal(counters.prepared, 1, 'the retry must not prepare a second order')

  releasePreparation()
  const original = await first
  assert.equal(original.status, 200)
  assert.deepEqual(await original.json(), { url: 'https://stripe.test/new', sessionId: 'cs_new' })
  assert.equal(counters.prepared, 1)
  assert.equal(counters.begun, 1)
  assert.equal(h.counters.created, 1, 'exactly one payable session exists for the request')
  assert.equal(h.replies.length, 1)
  assert.equal(counters.releases, 0, 'the live preparation is never released')
})

function paypalRouteBindings(overrides = {}) {
  const replies = []
  const counters = { prepared: 0, created: 0, claims: [] }
  const POST = load('app/api/paypal/create-order/route.js', {
    supabaseAdmin: {
      from() {
        const q = {
          insert: async () => ({ error: null }),
          update: () => q, eq: () => q, select: () => q, is: () => q,
          single: async () => ({ data: { id: 'x' }, error: null }),
          then: (resolve, reject) => Promise.resolve({ error: null }).then(resolve, reject),
        }
        return q
      },
    },
    computeAuthoritativeOrder: async () => ({ ok: true, lineItems: [], totals: { subtotal: '20', shipping: '0', discount: '0', total: '20', couponCode: '' } }),
    checkoutPriceChange: () => null,
    checkoutPricingFailure: () => Response.json({ error: 'pricing' }, { status: 409 }),
    getAuthUser: async () => null,
    errorResponse: (err, options) => Response.json({ error: err.message }, { status: options.status }),
    newOrderNumber: () => 'new-order',
    orderRecord: () => ({}),
    prepareOrder: async () => { counters.prepared++ },
    saveCheckoutDetailsToAccount: async () => {},
    checkoutForm: value => value,
    createCancelProof: () => 'proof',
    releaseFailedPayPalCreation: async () => {},
    recoverPayPalCheckout: async () => ({ status: 'unknown' }),
    refreshCheckoutReservations: async () => {},
    claimCheckout: async context => {
      counters.claims.push(context.orderNumber)
      return counters.claims.length === 1 ? { key: 'claim', recover: { orderNumber: 'old-order' } } : { key: 'claim-new' }
    },
    assertCheckoutClaim: async () => true,
    saveCheckoutReply: async (key, orderNumber, reply, expiresAt) => { replies.push({ key, orderNumber, reply, expiresAt }) },
    discardCheckoutClaim: async () => {},
    lineSubtotalPence: () => 2000,
    penceToGBP: () => '20.00',
    fetch: async url => {
      if (String(url).endsWith('/v1/oauth2/token')) return Response.json({ access_token: 'token' })
      counters.created++
      return Response.json({ id: 'PPNEW', links: [{ rel: 'approve', href: 'https://paypal.test/new' }] })
    },
    ...overrides,
  }, 'POST')
  return { POST, replies, counters }
}

test('a PayPal retry returns the recovered approval link without creating another order', async () => {
  const h = paypalRouteBindings({
    recoverPayPalCheckout: async () => ({
      status: 'open', approvalUrl: 'https://paypal.test/old', checkoutToken: 'PPOLD', expiresAt: future,
    }),
  })
  const response = await h.POST({ json: async () => ({ items: [], form: { email: 'x@example.test' }, requestKey: 'req' }) })
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { approvalUrl: 'https://paypal.test/old', checkoutToken: 'PPOLD' })
  assert.equal(h.counters.prepared, 0)
  assert.equal(h.counters.created, 0)
  assert.equal(h.replies[0].orderNumber, 'old-order')
})

test('a PayPal retry restarts only after the old order is unpayable', async () => {
  const h = paypalRouteBindings({ recoverPayPalCheckout: async () => ({ status: 'restart' }) })
  const response = await h.POST({ json: async () => ({ items: [], form: { email: 'x@example.test' }, requestKey: 'req' }) })
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { approvalUrl: 'https://paypal.test/new', checkoutToken: 'PPNEW' })
  assert.deepEqual(h.counters.claims, ['new-order', 'new-order'])
  assert.equal(h.counters.prepared, 1)
  assert.equal(h.counters.created, 1)
})
