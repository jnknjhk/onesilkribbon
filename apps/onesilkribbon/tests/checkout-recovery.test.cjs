const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
function load(file, bindings, exported) {
  const source = read(file)
    .replace(/^import .*$/gm, '')
    .replace(/export async function/g, 'async function')
    .replace(/^export (?=const |function )/gm, '')
  return new Function(...Object.keys(bindings), source + `;return ${exported}`)(...Object.values(bindings))
}

const scope = crypto.createHash('sha256').update('sk_test_checkout_recovery').digest('hex')
process.env.STRIPE_SECRET_KEY = 'sk_test_checkout_recovery'
const old = new Date(Date.now() - 60 * 60 * 1000).toISOString()
const future = new Date(Date.now() + 30 * 60 * 1000).toISOString()

function stripeHarness({ order, attempt, session, sessions, expire = true, listError = false, claimActive = false }) {
  const counters = { releases: [], updates: [], records: 0, completions: 0, notifications: 0 }
  const orders = { order_number: 'test', payment_method: 'stripe', total_gbp: 20, created_at: old, ...order }
  const db = {
    from(table) {
      const state = {}
      let update = null
      const q = {
        select: () => q,
        eq: (column, value) => { state[column] = value; return q },
        is: (column, value) => { state[column] = value; return q },
        maybeSingle: async () => ({ data: table === 'orders' ? orders : table === 'stripe_checkout_attempts' ? attempt : null, error: null }),
        single: async () => q.maybeSingle(),
        update: values => { update = values; return q },
        then: (resolve, reject) => {
          counters.updates.push({ table, values: update, state })
          return Promise.resolve({ data: null, error: null }).then(resolve, reject)
        },
      }
      return q
    },
    rpc: async (name, args) => { counters.releases.push({ name, args }); return { data: null, error: null } },
  }
  const stripe = { checkout: { sessions: {
    retrieve: async () => session,
    list: async () => {
      if (listError) throw Error('lookup unavailable')
      return { data: sessions || [], has_more: false }
    },
    expire: async id => {
      if (!expire) throw Error('expire failed')
      return { id, status: 'expired', payment_status: 'unpaid' }
    },
  } } }
  const { recoverStripeCheckout } = load('lib/stripe-reservations.js', {
    Stripe: class {}, createHash: crypto.createHash, supabaseAdmin: db,
    recordPayment: async () => { counters.records++ },
    completeOrder: async () => { counters.completions++ },
    deliverNotifications: async () => { counters.notifications++ },
    checkoutClaimActive: async () => claimActive,
  }, '({ recoverStripeCheckout })')
  return { counters, recover: () => recoverStripeCheckout('test', { stripe }) }
}

test('Stripe recovery returns the original open session and binds it without creating a second one', async () => {
  const session = {
    id: 'cs_open', status: 'open', payment_status: 'unpaid', url: 'https://stripe.test/pay',
    currency: 'gbp', amount_total: 2000, metadata: { orderNumber: 'test' },
    expires_at: Math.floor(Date.now() / 1000) + 1800,
  }
  const h = stripeHarness({
    order: { status: 'pending', payment_intent_id: null },
    attempt: { session_id: 'cs_open', provider_scope: scope, provider_started_at: old, expires_at: future, created_at: old },
    session,
  })
  const result = await h.recover()
  assert.equal(result.status, 'open')
  assert.equal(result.url, 'https://stripe.test/pay')
  assert.equal(result.sessionId, 'cs_open')
  assert.equal(h.counters.releases.length, 0)
  assert.ok(h.counters.updates.some(update => update.table === 'orders' && update.values.payment_intent_id === 'cs_open'))
  assert.ok(h.counters.updates.some(update => update.table === 'stripe_checkout_attempts' && update.values.session_id === 'cs_open'))
})

test('Stripe recovery finds an unbound session from the attempt window', async () => {
  const session = {
    id: 'cs_found', status: 'open', payment_status: 'unpaid', url: 'https://stripe.test/found',
    currency: 'gbp', amount_total: 2000, metadata: { orderNumber: 'test' },
    expires_at: Math.floor(Date.now() / 1000) + 1800,
  }
  const h = stripeHarness({
    order: { status: 'pending', payment_intent_id: null },
    attempt: { session_id: null, provider_scope: scope, provider_started_at: old, expires_at: future, created_at: old },
    sessions: [session],
  })
  const result = await h.recover()
  assert.equal(result.status, 'open')
  assert.equal(result.sessionId, 'cs_found')
})

test('Stripe recovery finalizes a paid session instead of issuing a link', async () => {
  const session = {
    id: 'cs_paid', status: 'complete', payment_status: 'paid', payment_intent: 'pi_paid',
    currency: 'gbp', amount_total: 2000, metadata: { orderNumber: 'test' },
  }
  const h = stripeHarness({
    order: { status: 'pending', payment_intent_id: null },
    attempt: { session_id: 'cs_paid', provider_scope: scope, provider_started_at: old, expires_at: future, created_at: old },
    session,
  })
  const result = await h.recover()
  assert.equal(result.status, 'paid')
  assert.equal(h.counters.records, 1)
  assert.equal(h.counters.completions, 1)
  assert.equal(h.counters.notifications, 1)
})

test('Stripe recovery closes an expired session before releasing and restarting', async () => {
  const session = {
    id: 'cs_expired', status: 'expired', payment_status: 'unpaid',
    currency: 'gbp', amount_total: 2000, metadata: { orderNumber: 'test' },
  }
  const h = stripeHarness({
    order: { status: 'pending', payment_intent_id: null },
    attempt: { session_id: 'cs_expired', provider_scope: scope, provider_started_at: old, expires_at: old, created_at: old },
    session,
  })
  const result = await h.recover()
  assert.equal(result.status, 'restart')
  assert.ok(h.counters.releases.some(call => call.name === 'release_checkout_reservation'))
})

test('Stripe recovery keeps the reservation while the creation window is still open', async () => {
  const h = stripeHarness({
    order: { status: 'pending', payment_intent_id: null },
    attempt: { session_id: null, provider_scope: scope, provider_started_at: old, expires_at: future, created_at: old },
    sessions: [],
  })
  assert.equal((await h.recover()).status, 'unknown')
  assert.equal(h.counters.releases.length, 0)
})

test('Stripe recovery releases only after the creation deadline and a complete empty listing', async () => {
  const h = stripeHarness({
    order: { status: 'pending', payment_intent_id: null },
    attempt: { session_id: null, provider_scope: scope, provider_started_at: old, expires_at: old, created_at: old },
    sessions: [],
  })
  assert.equal((await h.recover()).status, 'restart')
  assert.ok(h.counters.releases.some(call => call.name === 'release_checkout_reservation'))
})

test('Stripe recovery never treats a changed account or ambiguous listing as absence', async () => {
  const changed = stripeHarness({
    order: { status: 'pending', payment_intent_id: null },
    attempt: { session_id: null, provider_scope: '0'.repeat(64), provider_started_at: old, expires_at: old, created_at: old },
    sessions: [],
  })
  await assert.rejects(changed.recover(), /scope changed/)
  assert.equal(changed.counters.releases.length, 0)

  const ambiguous = stripeHarness({
    order: { status: 'pending', payment_intent_id: null },
    attempt: { session_id: null, provider_scope: scope, provider_started_at: old, expires_at: old, created_at: old },
    sessions: [],
    listError: true,
  })
  await assert.rejects(ambiguous.recover(), /lookup unavailable/)
  assert.equal(ambiguous.counters.releases.length, 0)
})

test('Stripe recovery keeps an unstarted attempt while its checkout claim is live', async () => {
  const h = stripeHarness({
    order: { status: 'pending', payment_intent_id: null },
    attempt: { session_id: null, provider_scope: scope, provider_started_at: null, expires_at: old, created_at: old },
    sessions: [],
    claimActive: true,
  })
  assert.equal((await h.recover()).status, 'unknown')
  assert.equal(h.counters.releases.length, 0)
})

test('Stripe recovery restarts an unstarted or missing attempt only when safe', async () => {
  const unstarted = stripeHarness({
    order: { status: 'pending', payment_intent_id: null },
    attempt: { session_id: null, provider_scope: scope, provider_started_at: null, expires_at: future, created_at: old },
    sessions: [],
  })
  assert.equal((await unstarted.recover()).status, 'restart')
  assert.ok(unstarted.counters.releases.some(call => call.name === 'release_unstarted_stripe_checkout'))

  const fresh = stripeHarness({
    order: { status: 'pending', payment_intent_id: null, created_at: new Date().toISOString() },
    attempt: null,
    sessions: [],
  })
  assert.equal((await fresh.recover()).status, 'unknown')
  assert.equal(fresh.counters.releases.length, 0)
})

function paypalHarness({ order = {}, session = {}, paypalOrder = {}, ...overrides } = {}) {
  const counters = { releases: [], orderReads: 0 }
  const baseOrder = { order_number: 'test', status: 'pending', payment_method: 'paypal', total_gbp: 20, created_at: old, ...order }
  const db = {
    from(table) {
      const q = {
        select: () => q,
        eq: () => q,
        maybeSingle: async () => {
          if (table === 'orders') {
            counters.orderReads++
            // First read is recoverPayPalCheckout; a later read may come from
            // recoverPayPal's completed-order short circuit.
            return { data: counters.orderReads === 1 ? baseOrder : { ...baseOrder, status: 'refunded', payment_intent_id: paypalOrder.id }, error: null }
          }
          if (table === 'paypal_sessions') return { data: session, error: null }
          if (table === 'payment_checkouts') return { data: { order_number: 'test' }, error: null }
          return { data: null, error: null }
        },
      }
      return q
    },
    rpc: async (name, args) => { counters.releases.push({ name, args }); return { data: null, error: null } },
  }
  const fetch = async url => {
    if (String(url).endsWith('/v1/oauth2/token')) return Response.json({ access_token: 'token' })
    if (overrides.notFound) return new Response('{}', { status: 404 })
    return Response.json(paypalOrder)
  }
  const { recoverPayPalCheckout } = load('lib/paypal-payment.js', {
    supabaseAdmin: db, prepareOrder: async () => {}, orderRecord: () => ({}),
    recordPayment: async () => {}, completeOrder: async () => {}, deliverNotifications: async () => {},
    recordExternalRefund: async () => {},
    fetch, process: { env: { PAYPAL_MODE: 'sandbox' } },
  }, '({ recoverPayPalCheckout })')
  return { counters, recover: () => recoverPayPalCheckout('test') }
}

test('PayPal recovery returns the original approval link when the session row survived', async () => {
  const h = paypalHarness({
    session: { paypal_order_id: 'PP1', expires_at: future },
    paypalOrder: { id: 'PP1', status: 'CREATED', links: [{ rel: 'approve', href: 'https://paypal.test/approve' }] },
  })
  const result = await h.recover()
  assert.equal(result.status, 'open')
  assert.equal(result.approvalUrl, 'https://paypal.test/approve')
  assert.equal(result.checkoutToken, 'PP1')
  assert.equal(h.counters.releases.length, 0)
})

test('PayPal recovery treats an approved/created order without a link as unpayable', async () => {
  const h = paypalHarness({
    session: { paypal_order_id: 'PP1', expires_at: future },
    paypalOrder: { id: 'PP1', status: 'CREATED', links: [] },
  })
  assert.equal((await h.recover()).status, 'restart')
  assert.ok(h.counters.releases.some(call => call.name === 'release_checkout_reservation'))
})

test('PayPal recovery restarts an old order with no saved session but not a fresh one', async () => {
  const oldOrder = paypalHarness({ order: { created_at: old } })
  assert.equal((await oldOrder.recover()).status, 'restart')
  assert.ok(oldOrder.counters.releases.some(call => call.name === 'release_checkout_reservation'))

  const fresh = paypalHarness({ order: { created_at: new Date().toISOString() } })
  assert.equal((await fresh.recover()).status, 'unknown')
  assert.equal(fresh.counters.releases.length, 0)
})

test('PayPal recovery restarts on an expired session or a provider 404', async () => {
  const expired = paypalHarness({
    session: { paypal_order_id: 'PP1', expires_at: old },
    paypalOrder: { id: 'PP1', status: 'CREATED', links: [{ rel: 'approve', href: 'https://paypal.test/approve' }] },
  })
  assert.equal((await expired.recover()).status, 'restart')

  const missing = paypalHarness({
    session: { paypal_order_id: 'PP1', expires_at: future },
    notFound: true,
  })
  assert.equal((await missing.recover()).status, 'restart')
})

test('PayPal recovery of a completed capture finalizes without capturing again', async () => {
  const h = paypalHarness({
    session: { paypal_order_id: 'PP1', expires_at: future },
    paypalOrder: {
      id: 'PP1', status: 'COMPLETED',
      purchase_units: [{ reference_id: 'test', payments: { captures: [{
        id: 'CAP1', status: 'COMPLETED', amount: { value: '20.00', currency_code: 'GBP' },
      }] } }],
    },
  })
  assert.equal((await h.recover()).status, 'paid')
  assert.equal(h.counters.releases.length, 0)
})
