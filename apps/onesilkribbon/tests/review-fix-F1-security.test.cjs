const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { NextResponse } = require('next/server')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const strip = source => source
  .replace(/^import .*$/gm, '')
  .replace(/^export (?=const |function |async function)/gm, '')
const dataModule = source => 'data:text/javascript;base64,' + Buffer.from(source).toString('base64')
const clientIp = new Function(strip(read('lib/client-ip.js')) + ';return { trustedClientIp, clientIpKey }')()
const clientIpModule = dataModule(read('lib/client-ip.js'))

function loadSource(file, bindings, exported) {
  const source = strip(read(file))
    .replace("import('@/lib/client-ip')", `import('${clientIpModule}')`)
  const merged = {
    sharedClientIpKey: clientIp.clientIpKey,
    sharedTrustedClientIp: clientIp.trustedClientIp,
    ...bindings,
  }
  return new Function(...Object.keys(merged), source + `;return {${exported}}`)(...Object.values(merged))
}

const trackingParcels = loadSource('lib/tracking-parcels.js', {}, 'carrierKey,currentShipment')

function spoofedHeaders(rightmost = '203.0.113.20') {
  return {
    'content-type': 'application/json',
    'cf-connecting-ip': '198.51.100.1',
    'x-real-ip': '198.51.100.2',
    'x-vercel-forwarded-for': '198.51.100.3',
    'x-forwarded-for': `198.51.100.4, 203.0.113.99, ${rightmost}`,
  }
}

// ── coupon route real ESM import binding + IP policy ────────────────────────
test('coupon route really imports supabaseAdmin and enforces the per-IP budget', async () => {
  const source = read('app/api/coupon/route.js')
  assert.match(source, /import \{ supabaseAdmin \} from '@osr\/core\/lib\/supabase'/)
  const couponRpcCalls = []
  globalThis.__osrF1CouponRpc = couponRpcCalls
  try {
    const orderModule = dataModule(
      "export const computeAuthoritativeOrder = async () => ({ ok: true, totals: { couponCode: 'SAVE', discount: 1.2 } })"
    )
    const supabaseModule = dataModule(
      "export const supabaseAdmin = { rpc: async (name, args) => { globalThis.__osrF1CouponRpc.push({ name, args }); " +
      "return { data: { allowed: false, buckets: args.p_buckets.map(b => ({ key: b.key, allowed: false, retry_after: 17 })) }, error: null } } }"
    )
    const rewritten = source
      .replace("from '@/lib/order-pricing'", `from '${orderModule}'`)
      .replace("from '@/lib/client-ip'", `from '${clientIpModule}'`)
      .replace("from '@osr/core/lib/supabase'", `from '${supabaseModule}'`)
    const route = await import(dataModule(rewritten))
    const response = await route.POST(new Request('https://example.org/api/coupon', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.7' },
      body: JSON.stringify({ code: 'SAVE', items: [{ skuId: 'sku', qty: 1 }] }),
    }))
    assert.equal(response.status, 429)
    assert.equal(response.headers.get('retry-after'), '17')
    assert.equal(couponRpcCalls.length, 1)
    assert.equal(couponRpcCalls[0].name, 'consume_checkout_budget')
    assert.equal(couponRpcCalls[0].args.p_buckets[0].limit, 20)
    assert.equal(couponRpcCalls[0].args.p_buckets[1].limit, 200)
  } finally {
    delete globalThis.__osrF1CouponRpc
  }
})

test('coupon rate limit uses only the rightmost valid x-forwarded-for hop', async () => {
  const keys = []
  const seenKeys = []
  const { POST } = loadSource('app/api/coupon/route.js', {
    computeAuthoritativeOrder: async () => ({ ok: true, totals: { couponCode: 'SAVE', discount: 1.2 } }),
    supabaseAdmin: {
      rpc: async (_name, args) => {
        keys.push(args.p_buckets[0].key)
        seenKeys.push(args.p_buckets[0].key)
        return { data: { allowed: false, buckets: args.p_buckets.map(bucket => ({ key: bucket.key, allowed: false, retry_after: 5 })) }, error: null }
      },
    },
  }, 'POST')
  const post = headers => POST({
    headers: new Headers(headers),
    json: async () => ({ code: 'SAVE', items: [{ skuId: 'sku', qty: 1 }] }),
  })
  await post(spoofedHeaders('203.0.113.20'))
  await post({
    'content-type': 'application/json',
    'cf-connecting-ip': '192.0.2.1',
    'x-real-ip': '192.0.2.2',
    'x-forwarded-for': '1.1.1.1, not-an-ip, 203.0.113.20',
  })
  await post({ 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.20, 203.0.113.21' })
  await post({ 'content-type': 'application/json' })
  await post({ 'content-type': 'application/json' })
  assert.equal(keys[0], keys[1], 'spoofable headers and leftmost XFF hops must be ignored')
  assert.notEqual(keys[2], keys[1], 'rightmost valid hop must select the client')
  assert.equal(keys[3], keys[4], 'missing headers must share the fail-closed unknown bucket')
  assert.notEqual(keys[3], keys[1])
  assert.ok(keys.every(key => /^coupon:ip:[0-9a-f]{32}:(1m|1h)$/.test(key)))
  assert.equal(seenKeys.length, 5)
})

// ── contact IP policy + split source/global budgets ──────────────────────────
function loadContactForTest(rpc, sent = []) {
  return loadSource('app/api/contact/route.js', {
    createHmac: crypto.createHmac,
    supabaseAdmin: { rpc },
    escapeHtml: value => String(value),
    sendEmail: async message => { sent.push(message) },
  }, 'POST').POST
}

test('contact rate limit uses the rightmost XFF hop and a fixed missing-header bucket', async () => {
  const ipKeys = []
  const rpc = async (_name, args) => {
    for (const bucket of args.p_buckets) {
      if (bucket.key.startsWith('contact:owner:ip:')) ipKeys.push(bucket.key)
    }
    return { data: { allowed: true, buckets: [] }, error: null }
  }
  const POST = loadContactForTest(rpc)
  const post = headers => POST({
    headers: new Headers(headers),
    json: async () => ({ name: 'Buyer', email: 'buyer@example.org', message: 'Hello there' }),
  })
  await post(spoofedHeaders('203.0.113.20'))
  await post({ 'content-type': 'application/json', 'cf-connecting-ip': '192.0.2.9', 'x-forwarded-for': '192.0.2.1, 203.0.113.20' })
  await post({ 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.20, 203.0.113.21' })
  await post({ 'content-type': 'application/json' })
  await post({ 'content-type': 'application/json' })
  assert.equal(ipKeys[0], ipKeys[1])
  assert.notEqual(ipKeys[2], ipKeys[1])
  assert.equal(ipKeys[3], ipKeys[4])
  assert.notEqual(ipKeys[3], ipKeys[1])
  assert.ok(ipKeys.every(key => /^contact:owner:ip:[0-9a-f]{32}:10m$/.test(key)))
})

test('contact denied source attempts never consume global or autoreply buckets', async () => {
  const makeRpc = deny => {
    const calls = []
    return {
      calls,
      rpc: async (_name, args) => {
        calls.push(args.p_buckets.map(bucket => bucket.key))
        const buckets = args.p_buckets.map(bucket => {
          const hit = deny(bucket.key)
          return { key: bucket.key, allowed: !hit, retry_after: hit?.retryAfter || 60 }
        })
        return { data: { allowed: buckets.every(bucket => bucket.allowed), buckets }, error: null }
      },
    }
  }
  const encoded = body => ({
    headers: new Headers({ 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.30' }),
    json: async () => body,
  })
  const body = { name: 'Buyer', email: 'buyer@example.org', message: 'Hello there' }

  const deniedSource = makeRpc(key => key.startsWith('contact:owner:ip:') ? { retryAfter: 77 } : null)
  const sentSource = []
  const sourceResponse = await loadContactForTest(deniedSource.rpc, sentSource)(encoded(body))
  assert.equal(sourceResponse.status, 429)
  assert.equal(sourceResponse.headers.get('retry-after'), '77')
  assert.equal(sentSource.length, 0)
  assert.equal(deniedSource.calls.length, 1, 'must stop after source stage')
  assert.ok(deniedSource.calls[0].every(key =>
    key.startsWith('contact:owner:ip:') || key.startsWith('contact:owner:email:')))
  assert.ok(!deniedSource.calls.flat().some(key =>
    key === 'contact:owner:1h' || key.startsWith('contact:autoreply:')))

  const deniedGlobal = makeRpc(key => key === 'contact:owner:1h' ? { retryAfter: 99 } : null)
  const sentGlobal = []
  const globalResponse = await loadContactForTest(deniedGlobal.rpc, sentGlobal)(encoded(body))
  assert.equal(globalResponse.status, 429)
  assert.equal(globalResponse.headers.get('retry-after'), '99')
  assert.equal(sentGlobal.length, 0)
  assert.equal(deniedGlobal.calls.length, 2)
  assert.ok(!deniedGlobal.calls.flat().some(key => key.startsWith('contact:autoreply:')))

  const deniedReply = makeRpc(key => key.startsWith('contact:autoreply:ip:') ? { retryAfter: 10 } : null)
  const sentReply = []
  const replyResponse = await loadContactForTest(deniedReply.rpc, sentReply)(encoded(body))
  assert.equal(replyResponse.status, 200)
  assert.equal(sentReply.length, 1)
  assert.equal(sentReply[0].kind, 'contact')
  assert.equal(deniedReply.calls.length, 3)
  assert.ok(!deniedReply.calls.flat().some(key => key === 'contact:autoreply:1h'),
    'denied autoreply source must not burn the global autoreply quota')
})

// ── subscribe IP policy + suppression oracle ────────────────────────────────
function loadSubscribeForTest({ suppressed = false, rpcDenied = false } = {}) {
  const state = { rpc: [], suppressionLookups: 0, prepared: 0, sent: [], afterTasks: [] }
  state.drainAfter = async () => {
    while (state.afterTasks.length) await state.afterTasks.shift()()
  }
  const supabaseAdmin = {
    rpc: async (name, args) => {
      state.rpc.push({ name, args })
      if (name === 'consume_checkout_budget') {
        if (rpcDenied) {
          return {
            data: {
              allowed: false,
              buckets: args.p_buckets.map(bucket => ({ key: bucket.key, allowed: false, retry_after: 44 })),
            },
            error: null,
          }
        }
        return { data: { allowed: true, buckets: [] }, error: null }
      }
      if (name === 'prepare_subscription_email') {
        state.prepared++
        return {
          data: { id: 'req-1', email: args.p_email, verify_token: 'a'.repeat(64), created_at: '2026-12-16T00:00:00Z' },
          error: null,
        }
      }
      throw new Error('unexpected rpc ' + name)
    },
    from: table => {
      if (table === 'email_suppressions') {
        return {
          select: () => {
            state.suppressionLookups++
            return {
              eq: () => ({
                maybeSingle: async () => ({
                  data: suppressed ? { email: 'subscriber@example.org' } : null,
                  error: null,
                }),
              }),
            }
          },
        }
      }
      return { update: () => ({ eq: async () => ({ error: null }) }) }
    },
  }
  const POST = loadSource('app/api/subscribe/route.js', {
    supabaseAdmin,
    NextResponse: Response,
    createHmac: crypto.createHmac,
    randomBytes: crypto.randomBytes,
    after: task => state.afterTasks.push(task),
    sendEmail: async message => { state.sent.push(message); return { id: 'mock' } },
  }, 'POST').POST
  return { POST, state }
}

test('subscribe consumes IP/global budget before suppression lookup with identical response shape', async t => {
  const previousKey = process.env.RESEND_API_KEY
  process.env.RESEND_API_KEY = 'test-only'
  t.after(() => {
    if (previousKey === undefined) delete process.env.RESEND_API_KEY
    else process.env.RESEND_API_KEY = previousKey
  })
  const request = () => ({
    headers: new Headers({ 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.5' }),
    json: async () => ({ email: 'subscriber@example.org', source: 'welcome_popup' }),
  })
  const suppressed = loadSubscribeForTest({ suppressed: true })
  const suppressedResponse = await suppressed.POST(request())
  const suppressedBody = await suppressedResponse.json()
  const allowed = loadSubscribeForTest({ suppressed: false })
  const allowedResponse = await allowed.POST(request())
  const allowedBody = await allowedResponse.json()
  assert.equal(suppressedResponse.status, 200)
  assert.equal(allowedResponse.status, 200)
  assert.deepEqual(suppressedBody, allowedBody)
  assert.deepEqual(suppressedBody, { ok: true })
  assert.equal(suppressed.state.suppressionLookups, 1)
  assert.equal(allowed.state.suppressionLookups, 1)
  assert.equal(suppressed.state.sent.length, 0)
  assert.equal(allowed.state.sent.length, 0, 'sending is deferred to after()')
  await allowed.state.drainAfter()
  assert.equal(allowed.state.sent.length, 1)
  const consumeCalls = state => state.rpc.filter(call => call.name === 'consume_checkout_budget').map(call => call.args)
  assert.equal(consumeCalls(suppressed.state).length, 2)
  assert.deepEqual(consumeCalls(suppressed.state), consumeCalls(allowed.state),
    'suppressed and regular addresses must consume identical budget')
  assert.equal(suppressed.state.rpc.filter(call => call.name === 'prepare_subscription_email').length, 0)

  const denied = loadSubscribeForTest({ rpcDenied: true })
  const deniedResponse = await denied.POST(request())
  assert.equal(deniedResponse.status, 429)
  assert.equal(denied.state.suppressionLookups, 0, 'budget denial must short-circuit before suppression lookup')
  assert.equal(denied.state.rpc.filter(call => call.name === 'consume_checkout_budget').length, 1)
  assert.equal(denied.state.rpc[0].args.p_buckets.length, 1)
  assert.match(denied.state.rpc[0].args.p_buckets[0].key, /^subscribe:ip:[0-9a-f]{32}:1h$/)
})

test('subscribe IP bucket follows the rightmost valid x-forwarded-for hop', async t => {
  const previousKey = process.env.RESEND_API_KEY
  process.env.RESEND_API_KEY = 'test-only'
  t.after(() => {
    if (previousKey === undefined) delete process.env.RESEND_API_KEY
    else process.env.RESEND_API_KEY = previousKey
  })
  const keys = []
  const supabaseAdmin = {
    rpc: async (name, args) => {
      if (name === 'consume_checkout_budget') {
        if (args.p_buckets[0].key.startsWith('subscribe:ip:')) keys.push(args.p_buckets[0].key)
        return { data: { allowed: true, buckets: [] }, error: null }
      }
      if (name === 'prepare_subscription_email') return { data: { skip: true }, error: null }
      throw new Error('unexpected rpc ' + name)
    },
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
    }),
  }
  const POST = loadSource('app/api/subscribe/route.js', {
    supabaseAdmin,
    NextResponse: Response,
    createHmac: crypto.createHmac,
    randomBytes: crypto.randomBytes,
    after: () => {},
    sendEmail: async () => { throw new Error('must not send') },
  }, 'POST').POST
  const post = headers => POST({
    headers: new Headers(headers),
    json: async () => ({ email: 'subscriber@example.org', source: 'welcome_popup' }),
  })
  await post(spoofedHeaders('203.0.113.20'))
  await post({ 'content-type': 'application/json', 'cf-connecting-ip': '192.0.2.9', 'x-forwarded-for': '192.0.2.1, 203.0.113.20' })
  await post({ 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.20, 203.0.113.21' })
  await post({ 'content-type': 'application/json' })
  await post({ 'content-type': 'application/json' })
  assert.equal(keys[0], keys[1])
  assert.notEqual(keys[2], keys[1])
  assert.equal(keys[3], keys[4])
  assert.notEqual(keys[3], keys[1])
})

// ── tracking IP policy ───────────────────────────────────────────────────────
test('tracking rate limit uses the rightmost valid x-forwarded-for hop', async () => {
  const keys = []
  const supabaseAdmin = {
    rpc: async (name, args) => {
      if (name === 'consume_checkout_budget') keys.push(args.p_buckets[0].key)
      return { data: { allowed: true, buckets: [] }, error: null }
    },
    from() {
      const query = {
        select: () => query,
        eq: () => query,
        order: () => query,
        maybeSingle: async () => ({ data: null, error: null }),
        then: (resolve, reject) => Promise.resolve({ data: [], error: null }).then(resolve, reject),
      }
      return query
    },
  }
  const { POST } = loadSource('app/api/tracking/route.js', {
    supabaseAdmin,
    carrierKey: trackingParcels.carrierKey,
    currentShipment: trackingParcels.currentShipment,
    fetch: async () => { throw new Error('must not fetch') },
  }, 'GET,POST')
  const post = headers => POST({
    headers: new Headers(headers),
    json: async () => ({ order: 'OSR-1', email: 'buyer@example.org' }),
  })
  await post(spoofedHeaders('203.0.113.20'))
  await post({ 'content-type': 'application/json', 'cf-connecting-ip': '192.0.2.9', 'x-forwarded-for': '192.0.2.1, 203.0.113.20' })
  await post({ 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.20, 203.0.113.21' })
  await post({ 'content-type': 'application/json' })
  await post({ 'content-type': 'application/json' })
  assert.equal(keys[0], keys[1])
  assert.notEqual(keys[2], keys[1])
  assert.equal(keys[3], keys[4])
  assert.notEqual(keys[3], keys[1])
  assert.ok(keys.every(key => /^tracking:ip:[0-9a-f]{32}:1m$/.test(key)))
})

// ── payment-confirmation IP policy + fail-closed already-paid binding ────────
const sessionId = 'cs_test_abcdefghijklmnopqrstuvwxyz'

function loadPaymentConfirmation({ order, attempt, attemptError = null, attemptThrows = false, rpc, rpcData } = {}) {
  const observed = { rpc: [], retrieve: 0, deferred: [], notifications: [], confirmed: 0, attemptLookups: 0 }
  const supabaseAdmin = {
    from(table) {
      const query = {
        select: () => query,
        eq: () => query,
        maybeSingle: async () => {
          if (table === 'orders') return { data: order, error: null }
          if (table === 'stripe_checkout_attempts') {
            observed.attemptLookups++
            if (attemptThrows) throw new Error('db unavailable')
            return { data: attempt, error: attemptError }
          }
          return { data: null, error: null }
        },
      }
      return query
    },
    rpc: async (name, args) => {
      observed.rpc.push({ name, args })
      if (rpc) return rpc(name, args)
      if (rpcData) return { data: typeof rpcData === 'function' ? rpcData(args) : rpcData, error: null }
      return { data: { allowed: true, buckets: [] }, error: null }
    },
  }
  class StripeMock {
    constructor() {
      this.checkout = {
        sessions: {
          retrieve: async () => {
            observed.retrieve++
            throw new Error('must not call Stripe')
          },
        },
      }
    }
  }
  const { GET } = new Function(
    'Stripe', 'after', 'recordPayment', 'completeOrder', 'deliverNotifications', 'supabaseAdmin',
    'confirmationResponse', 'paymentProofDetails', 'checkoutReference',
    'sharedClientIpKey', 'sharedTrustedClientIp',
    strip(read('app/api/payment-confirmation/route.js')) + ';return {GET}'
  )(
    StripeMock,
    task => { observed.deferred.push(task) },
    async () => {},
    async () => {},
    async orderNumber => { observed.notifications.push(orderNumber) },
    supabaseAdmin,
    () => { observed.confirmed++; return new Response('confirmed', { status: 303, headers: { location: '/order-confirmed' } }) },
    () => null,
    reference => 'ref:' + reference,
    clientIp.clientIpKey,
    clientIp.trustedClientIp
  )
  return { GET, observed }
}

function paymentUrl() {
  return `https://localhost:3100/api/payment-confirmation?order=OSR-TEST&session_id=${sessionId}`
}

test('payment-confirmation rate limit trusts only the rightmost valid x-forwarded-for hop', async () => {
  const keys = []
  const h = loadPaymentConfirmation({
    order: { payment_method: 'stripe', payment_intent_id: null, total_gbp: 20, status: 'pending' },
    rpcData: args => {
      keys.push(args.p_buckets[0].key)
      return {
        allowed: false,
        buckets: args.p_buckets.map(bucket => ({ key: bucket.key, allowed: false, retry_after: 10 })),
      }
    },
  })
  const get = headers => h.GET(new Request(paymentUrl(), { headers }))
  assert.equal((await get(spoofedHeaders('203.0.113.20'))).status, 429)
  assert.equal((await get({ 'cf-connecting-ip': '192.0.2.9', 'x-forwarded-for': '192.0.2.1, 203.0.113.20' })).status, 429)
  assert.equal((await get({ 'x-forwarded-for': '203.0.113.20, 203.0.113.21' })).status, 429)
  assert.equal((await get({})).status, 429)
  assert.equal((await get({})).status, 429)
  assert.equal(keys[0], keys[1])
  assert.notEqual(keys[2], keys[1])
  assert.equal(keys[3], keys[4])
  assert.notEqual(keys[3], keys[1])
  assert.ok(keys.every(key => /^payment-confirm:ip:[0-9a-f]{32}:1m$/.test(key)))
  assert.equal(h.observed.retrieve, 0)
})

test('paid payment-confirmation requires positive binding and fails closed on missing attempt or lookup error', async () => {
  const paidOrder = paymentIntentId => ({
    payment_method: 'stripe', payment_intent_id: paymentIntentId, total_gbp: 20, status: 'paid',
  })

  for (const scenario of [
    { order: paidOrder(null), attempt: null },
    { order: paidOrder('pi_test'), attempt: null },
    { order: paidOrder('pi_test'), attempt: { session_id: null } },
    { order: paidOrder('pi_test'), attempt: { session_id: 'cs_other_abcdefghijklmnopqrstuvwxyz' } },
  ]) {
    const h = loadPaymentConfirmation(scenario)
    const response = await h.GET(new Request(paymentUrl()))
    assert.equal(response.status, 400, JSON.stringify(scenario))
    assert.equal(response.headers.has('set-cookie'), false)
    assert.equal(h.observed.confirmed, 0)
    assert.equal(h.observed.deferred.length, 0)
    assert.equal(h.observed.notifications.length, 0)
  }

  for (const lookup of [
    { order: paidOrder('pi_test'), attempt: null, attemptError: { code: '57014', message: 'timeout' } },
    { order: paidOrder('pi_test'), attemptThrows: true },
  ]) {
    const h = loadPaymentConfirmation(lookup)
    const response = await h.GET(new Request(paymentUrl()))
    assert.equal(response.status, 503)
    assert.equal(response.headers.has('set-cookie'), false)
    assert.equal(h.observed.confirmed, 0)
    assert.equal(h.observed.deferred.length, 0)
  }

  const direct = loadPaymentConfirmation({ order: paidOrder(sessionId) })
  const directResponse = await direct.GET(new Request(paymentUrl()))
  assert.equal(directResponse.status, 303)
  assert.equal(direct.observed.attemptLookups, 0)
  assert.equal(direct.observed.deferred.length, 1)
  assert.equal(direct.observed.confirmed, 1)

  const matched = loadPaymentConfirmation({ order: paidOrder('pi_test'), attempt: { session_id: sessionId } })
  const matchedResponse = await matched.GET(new Request(paymentUrl()))
  assert.equal(matchedResponse.status, 303)
  assert.equal(matched.observed.attemptLookups, 1)
  assert.equal(matched.observed.deferred.length, 1)
})

// ── verify-email 303 redirects + email suppression ───────────────────────────
function loadVerifyForTest({ claim, claimError = null, suppression = null, suppressionError = null } = {}) {
  const calls = { rpc: [], updates: [], sent: [], suppressionLookups: 0 }
  const supabaseAdmin = {
    rpc: async (name, args) => {
      calls.rpc.push({ name, args })
      if (claimError) return { data: null, error: claimError }
      return { data: claim, error: null }
    },
    from: table => {
      if (table === 'email_suppressions') {
        return {
          select: () => {
            calls.suppressionLookups++
            return { eq: () => ({ maybeSingle: async () => ({ data: suppression, error: suppressionError }) }) }
          },
        }
      }
      if (table === 'welcome_coupon_claims') {
        return {
          update: values => ({
            eq: async (column, value) => {
              calls.updates.push({ table, values, column, value })
              return { error: null }
            },
          }),
        }
      }
      throw new Error('unexpected table ' + table)
    },
  }
  const errorResponse = (err, options) => Response.json(
    { error: options?.message || 'error' },
    { status: options?.status || 500 }
  )
  const { GET, POST } = new Function(
    'supabaseAdmin', 'NextResponse', 'errorResponse', 'sendEmail', 'unsubscribeFooter', 'prepareUnsubscribeLinks',
    strip(read('app/api/verify-email/route.js')) + ';return {GET,POST}'
  )(
    supabaseAdmin,
    NextResponse,
    errorResponse,
    async message => { calls.sent.push(message) },
    () => '',
    async () => ({ token: 't'.repeat(64), pageUrl: '', apiUrl: '', headers: {} })
  )
  return { GET, POST, calls }
}

test('verify-email POST returns a real 303 redirect and never a 307', async () => {
  const verifyToken = 'c'.repeat(64)
  const invalid = loadVerifyForTest({ claim: null })
  const post = (token, headers = {}) => new Request('https://onesilkribbon.com/api/verify-email', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://onesilkribbon.com', ...headers },
    body: `token=${token}`,
  })
  const invalidToken = await invalid.POST(post('bad'))
  assert.equal(invalidToken.status, 303)
  assert.notEqual(invalidToken.status, 307)
  assert.equal(invalidToken.headers.get('location'), 'https://onesilkribbon.com/?verified=invalid')
  assert.equal(invalidToken.headers.get('cache-control'), 'private, no-store')
  assert.equal(invalidToken.headers.get('referrer-policy'), 'no-referrer')
  assert.equal(invalid.calls.rpc.length, 0)

  const expired = loadVerifyForTest({ claim: null, claimError: { code: 'P0001' } })
  const expiredResponse = await expired.POST(post(verifyToken, { 'sec-fetch-site': 'same-origin' }))
  assert.equal(expiredResponse.status, 303)
  assert.equal(expiredResponse.headers.get('location'), 'https://onesilkribbon.com/?verified=invalid')
  assert.equal(expired.calls.sent.length, 0)
})

test('verify-email coupon mail respects email_suppressions and tolerates a missing table', async () => {
  const verifyToken = 'd'.repeat(64)
  const claim = { coupon_code: 'OSR-TEST', email: 'subscriber@example.org', emailed_at: null }
  const post = () => new Request('https://onesilkribbon.com/api/verify-email', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://onesilkribbon.com', 'sec-fetch-site': 'same-origin' },
    body: `token=${verifyToken}`,
  })

  const suppressed = loadVerifyForTest({ claim, suppression: { email: 'subscriber@example.org' } })
  const suppressedResponse = await suppressed.POST(post())
  assert.equal(suppressedResponse.status, 303)
  assert.equal(suppressedResponse.headers.get('location'), 'https://onesilkribbon.com/?verified=success#osr-promo=OSR-TEST')
  assert.equal(suppressed.calls.suppressionLookups, 1)
  assert.equal(suppressed.calls.sent.length, 0)
  assert.equal(suppressed.calls.updates.length, 1, 'claim is marked processed to avoid repeated attempts')

  const missingTable = loadVerifyForTest({ claim, suppressionError: { code: 'PGRST205' } })
  const missingResponse = await missingTable.POST(post())
  assert.equal(missingResponse.status, 303)
  assert.equal(missingTable.calls.suppressionLookups, 1)
  assert.equal(missingTable.calls.sent.length, 1)
  assert.equal(missingTable.calls.updates.length, 1)

  const lookupFailure = loadVerifyForTest({ claim, suppressionError: { code: 'XX000' } })
  const failedResponse = await lookupFailure.POST(post())
  assert.equal(failedResponse.status, 503)
  assert.equal(lookupFailure.calls.sent.length, 0)

  const alreadyEmailed = loadVerifyForTest({
    claim: { ...claim, emailed_at: '2026-12-15T00:00:00Z' },
    suppression: { email: 'subscriber@example.org' },
  })
  const repeatResponse = await alreadyEmailed.POST(post())
  assert.equal(repeatResponse.status, 303)
  assert.equal(alreadyEmailed.calls.suppressionLookups, 0)
  assert.equal(alreadyEmailed.calls.sent.length, 0)
})

// ── Resend webhook timestamp freshness and byte limits ───────────────────────
const webhookSecretBytes = Buffer.from('review-fix-f1-webhook-secret')
const webhookSecret = 'whsec_' + webhookSecretBytes.toString('base64')

function loadWebhook(db) {
  return loadSource('app/api/resend/webhook/route.js', {
    createHmac: crypto.createHmac,
    timingSafeEqual: crypto.timingSafeEqual,
    supabaseAdmin: db,
  }, 'POST').POST
}

function webhookDb() {
  const state = { suppressions: [] }
  return {
    state,
    from(table) {
      if (table === 'email_suppressions') {
        return {
          upsert: async row => {
            state.suppressions.push(row)
            return { error: null }
          },
        }
      }
      return { update: () => ({ eq: async () => ({ error: null }) }) }
    },
  }
}

function signedWebhook({ body, timestamp, id = 'msg_1' }) {
  const raw = typeof body === 'string' ? body : JSON.stringify(body)
  const sig = crypto.createHmac('sha256', webhookSecretBytes).update(`${id}.${timestamp}.${raw}`).digest('base64')
  return new Request('https://shop.example.test/api/resend/webhook', {
    method: 'POST',
    headers: {
      'svix-id': id,
      'svix-timestamp': timestamp,
      'svix-signature': `v1,${sig}`,
    },
    body: raw,
  })
}

test('Resend webhook rejects stale/future timestamps and oversized bodies before body work', async t => {
  const previousSecret = process.env.RESEND_WEBHOOK_SECRET
  process.env.RESEND_WEBHOOK_SECRET = webhookSecret
  t.after(() => {
    if (previousSecret === undefined) delete process.env.RESEND_WEBHOOK_SECRET
    else process.env.RESEND_WEBHOOK_SECRET = previousSecret
  })
  const db = webhookDb()
  const POST = loadWebhook(db)
  const now = Math.floor(Date.now() / 1000)
  const event = { type: 'email.bounced', data: { email_id: 'em_1', to: ['buyer@example.org'] } }

  const fresh = await POST(signedWebhook({ body: event, timestamp: String(now) }))
  assert.equal(fresh.status, 200)
  assert.equal(db.state.suppressions.length, 1)

  const stale = await POST(signedWebhook({ body: event, timestamp: String(now - 301) }))
  assert.equal(stale.status, 400)
  const future = await POST(signedWebhook({ body: event, timestamp: String(now + 3600) }))
  assert.equal(future.status, 400)
  assert.equal(db.state.suppressions.length, 1)

  let readBody = false
  const staleRequest = {
    headers: new Headers({
      'svix-id': 'msg_1',
      'svix-timestamp': String(now - 600),
      'svix-signature': 'v1,invalid',
    }),
    text: async () => { readBody = true; return JSON.stringify(event) },
  }
  const staleResponse = await POST(staleRequest)
  assert.equal(staleResponse.status, 400)
  assert.equal(readBody, false, 'stale timestamps must be rejected before reading the body')

  let bodyReadForOversized = false
  const oversizedLengthRequest = {
    headers: new Headers({
      'content-length': String(256 * 1024 + 1),
      'svix-timestamp': String(now),
      'svix-id': 'msg_2',
      'svix-signature': 'v1,invalid',
    }),
    text: async () => { bodyReadForOversized = true; return '{}' },
  }
  const lengthResponse = await POST(oversizedLengthRequest)
  assert.equal(lengthResponse.status, 413)
  assert.equal(bodyReadForOversized, false, 'declared oversized content-length must be rejected before reading')

  const multibyte = '€'.repeat(90000) // 90000 UTF-16 chars, 270000 UTF-8 bytes > 256 KiB
  assert.ok(multibyte.length < 256 * 1024)
  assert.ok(Buffer.byteLength(multibyte, 'utf8') > 256 * 1024)
  const byteResponse = await POST({
    headers: new Headers({
      'svix-timestamp': String(now),
      'svix-id': 'msg_3',
      'svix-signature': 'v1,invalid',
    }),
    text: async () => multibyte,
  })
  assert.equal(byteResponse.status, 413)
  assert.equal(db.state.suppressions.length, 1)
})

// ── partial profile PATCH ────────────────────────────────────────────────────
function loadProfile() {
  const upserts = []
  const supabaseAdmin = {
    from() {
      return {
        upsert(row, options) {
          upserts.push({ row, options })
          return { select() { return { single: async () => ({ data: row, error: null }) } } }
        },
      }
    },
  }
  const { PATCH } = loadSource('app/api/user/profile/route.js', {
    supabaseAdmin,
    getUser: async () => ({ id: 'user-1', email: 'buyer@example.test' }),
    errorResponse: () => Response.json({ error: 'safe' }, { status: 500 }),
    ensureUserProfile: async user => ({ id: user.id, email: user.email }),
  }, 'GET,PATCH')
  return { PATCH, upserts }
}

test('partial PATCH /api/user/profile writes only supplied fields and rejects invalid values', async () => {
  const h = loadProfile()
  const patch = body => h.PATCH({ json: async () => body })

  const partial = await patch({ last_name: ' Lovelace ' })
  assert.equal(partial.status, 200)
  assert.equal(h.upserts.length, 1)
  assert.equal(h.upserts[0].row.last_name, 'Lovelace')
  assert.equal(Object.hasOwn(h.upserts[0].row, 'first_name'), false)
  assert.equal(Object.hasOwn(h.upserts[0].row, 'phone'), false)
  assert.equal(h.upserts[0].row.email, 'buyer@example.test')

  const clearAndOmit = await patch({ first_name: 'Ada', phone: null, last_name: undefined })
  assert.equal(clearAndOmit.status, 200)
  assert.equal(h.upserts.length, 2)
  assert.equal(h.upserts[1].row.first_name, 'Ada')
  assert.equal(h.upserts[1].row.phone, null)
  assert.equal(Object.hasOwn(h.upserts[1].row, 'last_name'), false)

  for (const body of [{}, { first_name: 42 }, { phone: ['x'] }, { last_name: 'b'.repeat(101) }]) {
    const response = await patch(body)
    assert.equal(response.status, 400, JSON.stringify(body))
  }
  assert.equal(h.upserts.length, 2)
})

// ── CookieBanner storage probe ───────────────────────────────────────────────
test('CookieBanner hides when localStorage is unavailable and still re-prompts on version change', () => {
  const banner = read('components/CookieBanner.jsx')
  assert.match(banner, /localStorage\.setItem\(probeKey, '1'\)[\s\S]*localStorage\.removeItem\(probeKey\)[\s\S]*needsConsentPrompt\(\)/)
  const start = banner.indexOf('useEffect(() => {') + 'useEffect(() => {'.length
  const end = banner.indexOf("// Footer's", start)
  assert.ok(start > 0 && end > start, 'CookieBanner probe block not found')
  const effectBody = banner.slice(start, end)
  const runEffect = (localStorage, needsConsentPrompt) => {
    let visible = false
    const setVisible = value => { visible = value }
    new Function('localStorage', 'needsConsentPrompt', 'setVisible', effectBody)(localStorage, needsConsentPrompt, setVisible)
    return visible
  }

  const deniedStorage = {
    setItem() { throw new Error('Storage denied') },
    removeItem() { throw new Error('Storage denied') },
  }
  assert.equal(runEffect(deniedStorage, () => true), false, 'storage-denied browsers must not show the banner')

  const store = new Map()
  const workingStorage = {
    setItem(key, value) { store.set(key, String(value)) },
    removeItem(key) { store.delete(key) },
  }
  assert.equal(runEffect(workingStorage, () => true), true)
  assert.equal(store.size, 0, 'probe key must be removed')
  assert.equal(runEffect(workingStorage, () => false), false)

  // Version re-prompt behavior lives in lib/consent.js and must stay intact.
  const consentSource = read('lib/consent.js').replace(/^export /gm, '')
  const consent = new Function('localStorage', 'window', 'Event',
    consentSource + ';return { CONSENT_VERSION, needsConsentPrompt }'
  )({
    getItem: key => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, String(value)),
  }, { dispatchEvent() {} }, class {})
  store.set('osr_cookie_consent', JSON.stringify({ value: 'accepted', ts: 1, version: 'old' }))
  assert.equal(consent.needsConsentPrompt(), true)
  assert.equal(runEffect(workingStorage, () => consent.needsConsentPrompt()), true)
  store.set('osr_cookie_consent', JSON.stringify({ value: 'accepted', ts: 1, version: consent.CONSENT_VERSION }))
  assert.equal(consent.needsConsentPrompt(), false)
  assert.equal(runEffect(workingStorage, () => consent.needsConsentPrompt()), false)
})
