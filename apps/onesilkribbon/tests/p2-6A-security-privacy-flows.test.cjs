const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { NextResponse } = require('next/server')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')
const strip = source => source
  .replace(/^import .*$/gm, '')
  .replace(/^export (?=const |function |async function)/gm, '')

const sessionId = 'cs_test_abcdefghijklmnopqrstuvwxyz'

function paymentDb({ order, attempt = null, rpcError = null, rpcData = null } = {}) {
  const calls = []
  return {
    calls,
    from(table) {
      calls.push('from:' + table)
      const q = {
        select: () => q,
        eq: () => q,
        maybeSingle: async () => {
          if (table === 'orders') return { data: order, error: null }
          if (table === 'stripe_checkout_attempts') return { data: attempt, error: null }
          return { data: null, error: null }
        },
      }
      return q
    },
    rpc: async (name, args) => {
      calls.push('rpc:' + name, args)
      if (rpcError) return { data: null, error: rpcError }
      return { data: rpcData || { allowed: true, buckets: [] }, error: null }
    },
  }
}

function loadPayment({ order, attempt = null, session = null, stripeError = null, rpcError = null, rpcData = null } = {}) {
  const observed = { retrieve: 0, sessionIds: [], recorded: [], completed: [], deferred: [], notifications: [] }
  const db = paymentDb({ order, attempt, rpcError, rpcData })
  class StripeMock {
    constructor() {
      this.checkout = {
        sessions: {
          retrieve: async id => {
            observed.retrieve++
            observed.sessionIds.push(id)
            if (stripeError) throw stripeError
            return session
          },
        },
      }
    }
  }
  const { GET } = new Function(
    'Stripe', 'after', 'recordPayment', 'completeOrder', 'deliverNotifications', 'supabaseAdmin',
    'confirmationResponse', 'paymentProofDetails', 'checkoutReference',
    strip(read('app/api/payment-confirmation/route.js')) + ';return {GET}'
  )(
    StripeMock,
    task => { observed.deferred.push(task) },
    async payload => { observed.recorded.push(payload) },
    async (provider, paymentId) => { observed.completed.push([provider, paymentId]) },
    async orderNumber => { observed.notifications.push(orderNumber) },
    db,
    (req, orderNumber, reference) => new Response('confirmed', { status: 303, headers: { location: '/order-confirmed?order=' + orderNumber } }),
    (proof, orderNumber) => proof === 'good-proof' ? { checkoutReference: 'ref' } : null,
    reference => 'ref:' + reference
  )
  return { GET, observed, db }
}

function paymentUrl(order = 'OSR-TEST', session = sessionId) {
  return `https://localhost:3100/api/payment-confirmation?order=${order}&session_id=${session}`
}

test('payment confirmation rejects unknown orders and mismatched bindings before calling Stripe', async () => {
  for (const order of [
    null,
    { payment_method: 'paypal', payment_intent_id: sessionId, total_gbp: 20, status: 'pending' },
    { payment_method: 'stripe', payment_intent_id: 'cs_other_abcdefghijklmnopqrstuvwxyz', total_gbp: 20, status: 'pending' },
    { payment_method: 'stripe', payment_intent_id: 'pi_paid', total_gbp: 20, status: 'refunded' },
  ]) {
    const h = loadPayment({ order })
    const response = await h.GET(new Request(paymentUrl()))
    assert.equal(response.status, 400, JSON.stringify(order))
    assert.equal(h.observed.retrieve, 0)
  }
})

test('payment confirmation rate-limits legacy Stripe lookups per trusted IP', async () => {
  const h = loadPayment({
    order: { payment_method: 'stripe', payment_intent_id: null, total_gbp: 20, status: 'pending' },
    rpcData: { allowed: false, buckets: [{ key: 'payment-confirm:ip:x:1m', allowed: false, retry_after: 55 }] },
  })
  const request = new Request(paymentUrl(), { headers: { 'x-forwarded-for': '203.0.113.5' } })
  const response = await h.GET(request)
  assert.equal(response.status, 429)
  assert.equal(response.headers.get('retry-after'), '55')
  assert.equal(h.observed.retrieve, 0)
  assert.equal(h.db.calls.some(call => typeof call === 'string' && call.startsWith('rpc:consume_checkout_budget')), true)
  assert.doesNotMatch(JSON.stringify(h.db.calls), /203\.0\.113/)
})

test('payment confirmation verifies a paid Stripe session and completes a pending legacy order', async () => {
  const session = {
    id: sessionId, payment_intent: 'pi_test', currency: 'gbp', amount_total: 2000,
    payment_status: 'paid', metadata: { orderNumber: 'OSR-TEST' },
  }
  const h = loadPayment({
    order: { payment_method: 'stripe', payment_intent_id: null, total_gbp: 20, status: 'pending' },
    session,
  })
  const response = await h.GET(new Request(paymentUrl()))
  assert.equal(response.status, 303)
  assert.equal(h.observed.retrieve, 1)
  assert.deepEqual(h.observed.recorded.map(item => item.paymentId), ['pi_test'])
  assert.deepEqual(h.observed.completed, [['stripe', 'pi_test']])
  assert.equal(h.observed.deferred.length, 1)
})

test('paid orders confirm locally only when the checkout attempt session matches', async () => {
  const order = { payment_method: 'stripe', payment_intent_id: 'pi_test', total_gbp: 20, status: 'paid' }
  const matched = loadPayment({ order, attempt: { session_id: sessionId } })
  const ok = await matched.GET(new Request(paymentUrl()))
  assert.equal(ok.status, 303)
  assert.equal(matched.observed.retrieve, 0)
  assert.equal(matched.observed.deferred.length, 1)
  assert.ok(matched.db.calls.includes('from:stripe_checkout_attempts'))
  await matched.observed.deferred[0]()
  assert.deepEqual(matched.observed.notifications, ['OSR-TEST'])

  const mismatched = loadPayment({ order, attempt: { session_id: 'cs_other_abcdefghijklmnopqrstuvwxyz' } })
  const denied = await mismatched.GET(new Request(paymentUrl()))
  assert.equal(denied.status, 400)
  assert.equal(mismatched.observed.retrieve, 0)
})

test('invalid Stripe sessions are negatively cached for repeated requests', async () => {
  const session = {
    id: sessionId, payment_intent: 'pi_test', currency: 'gbp', amount_total: 2000,
    payment_status: 'unpaid', metadata: { orderNumber: 'OSR-TEST' },
  }
  const h = loadPayment({
    order: { payment_method: 'stripe', payment_intent_id: sessionId, total_gbp: 20, status: 'pending' },
    session,
  })
  assert.equal((await h.GET(new Request(paymentUrl()))).status, 400)
  assert.equal((await h.GET(new Request(paymentUrl()))).status, 400)
  assert.equal(h.observed.retrieve, 1)
  assert.equal(h.observed.recorded.length, 0)
})

function loadVerify({ rpc, sendEmail } = {}) {
  const calls = { rpc: [], updates: [], sent: [] }
  const supabaseAdmin = {
    rpc: async (name, args) => {
      calls.rpc.push({ name, args })
      return rpc(name, args)
    },
    from: table => ({
      update: values => ({
        eq: async (column, value) => {
          calls.updates.push({ table, values, column, value })
          return { error: null }
        },
      }),
    }),
  }
  const errorResponse = (err, options) => Response.json({ error: options?.message || 'error' }, { status: options?.status || 500 })
  const sendMock = async message => {
    calls.sent.push(message)
    if (sendEmail) return sendEmail(message)
  }
  const { GET, POST } = new Function(
    'supabaseAdmin', 'NextResponse', 'errorResponse', 'sendEmail', 'unsubscribeFooter', 'prepareUnsubscribeLinks',
    strip(read('app/api/verify-email/route.js')) + ';return {GET,POST}'
  )(supabaseAdmin, NextResponse, errorResponse, sendMock, () => '',
    async () => ({ token: 't'.repeat(64), pageUrl: '', apiUrl: '', headers: {} }))
  return { GET, POST, calls }
}

const verifyToken = 'b'.repeat(64)

test('verify-email GET only renders a confirmation form and never claims the coupon', async () => {
  const h = loadVerify({ rpc: async () => ({ data: null, error: null }) })
  const response = await h.GET(new Request(`https://onesilkribbon.com/api/verify-email?token=${verifyToken}`))
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer')
  assert.match(response.headers.get('content-type'), /text\/html/)
  const html = await response.text()
  assert.match(html, /method="post"/)
  assert.match(html, /action="\/api\/verify-email"/)
  assert.ok(html.includes(`name="token" value="${verifyToken}"`))
  assert.equal(h.calls.rpc.length, 0)
  assert.equal(h.calls.sent.length, 0)

  const invalidGet = await h.GET(new Request('https://onesilkribbon.com/api/verify-email?token=bad'))
  assert.equal(invalidGet.status, 303)
  assert.equal(invalidGet.headers.get('location'), 'https://onesilkribbon.com/?verified=invalid')
  assert.equal(invalidGet.headers.get('cache-control'), 'private, no-store')
  assert.equal(invalidGet.headers.get('referrer-policy'), 'no-referrer')
})

test('verify-email POST rejects cross-site requests and claims/sends idempotently for same-origin posts', async () => {
  let claim = { coupon_code: 'OSR-TEST', email: 'subscriber@example.org', emailed_at: null }
  const h = loadVerify({ rpc: async () => ({ data: claim, error: null }) })
  const post = (headers = {}) => new Request('https://onesilkribbon.com/api/verify-email', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://onesilkribbon.com', ...headers },
    body: `token=${verifyToken}`,
  })

  const crossSite = await h.POST(post({ origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' }))
  assert.equal(crossSite.status, 403)
  assert.equal(h.calls.rpc.length, 0)
  const wrongOrigin = await h.POST(post({ origin: 'https://evil.example' }))
  assert.equal(wrongOrigin.status, 403)
  assert.equal(h.calls.rpc.length, 0)

  const success = await h.POST(post({ 'sec-fetch-site': 'same-origin' }))
  assert.equal(success.status, 303)
  assert.equal(success.headers.get('location'), 'https://onesilkribbon.com/?verified=success#osr-promo=OSR-TEST')
  assert.equal(success.headers.get('cache-control'), 'private, no-store')
  assert.equal(success.headers.get('referrer-policy'), 'no-referrer')
  assert.equal(h.calls.rpc.length, 1)
  assert.deepEqual(h.calls.rpc[0], { name: 'claim_welcome_coupon', args: { p_token: verifyToken } })
  assert.equal(h.calls.sent.length, 1)
  assert.equal(h.calls.sent[0].to, 'subscriber@example.org')
  assert.equal(h.calls.sent[0].deliveryKey, 'welcome/OSR-TEST')
  assert.equal(h.calls.updates.length, 1)
  assert.equal(h.calls.updates[0].table, 'welcome_coupon_claims')
  assert.equal(h.calls.updates[0].column, 'token')
  assert.equal(h.calls.updates[0].value, verifyToken)
  assert.ok(h.calls.updates[0].values.emailed_at)

  claim = { ...claim, emailed_at: '2026-12-14T00:00:00Z' }
  const repeat = loadVerify({ rpc: async () => ({ data: claim, error: null }) })
  const repeated = await repeat.POST(post({ 'sec-fetch-site': 'same-origin' }))
  assert.equal(repeated.status, 303)
  assert.equal(repeated.headers.get('location'), 'https://onesilkribbon.com/?verified=success#osr-promo=OSR-TEST')
  assert.equal(repeat.calls.sent.length, 0)
  assert.equal(repeat.calls.updates.length, 0)

  const invalid = loadVerify({ rpc: async () => ({ data: null, error: { code: 'P0001' } }) })
  const invalidPost = await invalid.POST(post({ 'sec-fetch-site': 'same-origin' }))
  assert.equal(invalidPost.status, 303)
  assert.equal(invalidPost.headers.get('location'), 'https://onesilkribbon.com/?verified=invalid')
  assert.equal(invalid.calls.sent.length, 0)
})
