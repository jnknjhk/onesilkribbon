const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHmac, randomBytes } = require('node:crypto')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')
const strip = source => source
  .replace(/^import .*$/gm, '')
  .replace(/^export (?=const |function |async function)/gm, '')
const clientIp = new Function(strip(read('lib/client-ip.js')) + ';return { trustedClientIp, clientIpKey }')()
const clientIpModule = 'data:text/javascript;base64,' + Buffer.from(read('lib/client-ip.js')).toString('base64')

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

const trackingParcels = new Function(
  strip(read('lib/tracking-parcels.js')) + ';return {aftershipSlug,carrierKey,currentShipment}'
)()

function withCapturedErrors(fn) {
  const lines = []
  const original = console.error
  console.error = (...args) => {
    lines.push(args.map(arg => typeof arg === 'string' ? arg : JSON.stringify(arg)).join(' '))
  }
  return Promise.resolve()
    .then(() => fn(lines))
    .finally(() => { console.error = original })
}

function atomicBudget() {
  const buckets = new Map()
  const keys = []
  let calls = 0
  return {
    buckets,
    keys,
    calls: () => calls,
    rpc: async (name, args) => {
      assert.equal(name, 'consume_checkout_budget')
      calls++
      const results = []
      for (const bucket of args.p_buckets) {
        keys.push(bucket.key)
        const entry = buckets.get(bucket.key) || { count: 0 }
        entry.count++
        buckets.set(bucket.key, entry)
        results.push({
          key: bucket.key,
          allowed: entry.count <= bucket.limit,
          count: entry.count,
          limit: bucket.limit,
          retry_after: 60,
        })
      }
      return { data: { allowed: results.every(result => result.allowed), buckets: results }, error: null }
    },
  }
}

function contactRequest(body, ip = '203.0.113.10') {
  return {
    headers: new Headers({ 'content-type': 'application/json', 'x-forwarded-for': ip }),
    json: async () => body,
  }
}

function loadContact({ rpc, sendEmail }) {
  return loadSource('app/api/contact/route.js', { createHmac, supabaseAdmin: { rpc }, escapeHtml: value => String(value), sendEmail }, 'POST')
}

test('contact budget atomically caps concurrent owner and autoreply mail without logging addresses', async () => {
  const budget = atomicBudget()
  const sent = []
  const { POST } = loadContact({ rpc: budget.rpc, sendEmail: async message => { sent.push(message) } })
  await withCapturedErrors(async lines => {
    const responses = await Promise.all(Array.from({ length: 40 }, (_, index) => POST(contactRequest({
      name: 'Buyer', email: `buyer${index}@example.org`, message: 'Hello there, I have a question.',
    }, `203.0.113.${index + 1}`))))
    const statuses = responses.map(response => response.status)
    assert.equal(statuses.filter(status => status === 200).length, 30)
    assert.equal(statuses.filter(status => status === 429).length, 10)
    assert.equal(sent.filter(message => message.kind === 'contact').length, 30)
    assert.equal(sent.filter(message => message.kind === 'contact_autoreply').length, 20)
    assert.ok(lines.length > 0)
    assert.ok(lines.every(line => !/@example\.org/.test(line)), 'logs must not contain customer email addresses')
  })
  assert.ok(budget.keys.every(key => !/@example\.org|203\.0\.113/.test(key)), 'bucket keys must be hashed')

  const sameAddress = atomicBudget()
  const sameSent = []
  const same = loadContact({ rpc: sameAddress.rpc, sendEmail: async message => { sameSent.push(message) } })
  await withCapturedErrors(async lines => {
    const responses = await Promise.all(Array.from({ length: 8 }, (_, index) => same.POST(contactRequest({
      name: 'Buyer', email: `Victim+promo${index}@Example.org`, message: 'Please help with an order.',
    }, `198.51.100.${index + 1}`))))
    assert.equal(responses.filter(response => response.status === 200).length, 3)
    assert.equal(responses.filter(response => response.status === 429).length, 5)
    assert.equal(sameSent.filter(message => message.kind === 'contact_autoreply').length, 2)
    assert.ok(lines.every(line => !/victim|example\.org/i.test(line)))
  })

  const fake = contactRequest({ name: 'Bot', email: 'bot@example.org', message: 'spam', website: 'https://spam.example' })
  const callsBeforeHoneypot = budget.calls()
  const sameCallsBeforeHoneypot = sameAddress.calls()
  const honeypot = await POST(fake)
  assert.equal(honeypot.status, 200)
  assert.equal(budget.calls(), callsBeforeHoneypot)
  assert.equal(sameAddress.calls(), sameCallsBeforeHoneypot, 'honeypot requests must not consume any bucket')
})

test('contact returns Retry-After for an owner bucket denial and rejects oversized bodies', async () => {
  const rpc = async (_name, args) => {
    const owner = args.p_buckets.find(bucket => bucket.key.startsWith('contact:owner:ip:'))
    return {
      data: {
        allowed: false,
        buckets: args.p_buckets.map(bucket => ({
          key: bucket.key,
          allowed: bucket.key !== owner.key,
          retry_after: bucket.key === owner.key ? 321 : 1,
        })),
      },
      error: null,
    }
  }
  const sent = []
  const { POST } = loadContact({ rpc, sendEmail: async message => { sent.push(message) } })
  const limited = await POST(contactRequest({ name: 'Buyer', email: 'buyer@example.org', message: 'Hello' }))
  assert.equal(limited.status, 429)
  assert.equal(limited.headers.get('retry-after'), '321')
  assert.equal(sent.length, 0)

  let parsed = false
  const huge = await POST({
    headers: new Headers({ 'content-length': String(70 * 1024) }),
    json: async () => { parsed = true; throw Error('must not parse') },
  })
  assert.equal(huge.status, 413)
  assert.equal(parsed, false)
})

function loadSubscribe({ rpc, sendEmail }) {
  const afterTasks = []
  const supabaseAdmin = {
    rpc,
    from: () => ({ update: () => ({ eq: async () => ({ error: null }) }) }),
  }
  const POST = loadSource('app/api/subscribe/route.js', {
    supabaseAdmin, NextResponse: Response, createHmac, randomBytes, sendEmail,
    after: task => afterTasks.push(task),
  }, 'POST').POST
  return { POST, drain: async () => { while (afterTasks.length) await afterTasks.shift()() } }
}

test('subscribe endpoint applies atomic IP/global budgets before preparing mail', async () => {
  const previousKey = process.env.RESEND_API_KEY
  process.env.RESEND_API_KEY = 'test-only'
  try {
    const calls = []
    const sent = []
    let consumeDenied = true
    const rpc = async (name, args) => {
      calls.push({ name, args })
      if (name === 'consume_checkout_budget') {
        return consumeDenied
          ? { data: { allowed: false, buckets: [{ key: 'subscribe:global:1h', allowed: false, retry_after: 123.4 }] }, error: null }
          : { data: { allowed: true, buckets: [] }, error: null }
      }
      if (name === 'prepare_subscription_email') {
        return { data: { id: 'req-1', email: 'subscriber@example.org', verify_token: 'a'.repeat(64), created_at: '2026-10-14T00:00:00Z' }, error: null }
      }
      throw Error('unexpected rpc ' + name)
    }
    const { POST, drain } = loadSubscribe({ rpc, sendEmail: async message => { sent.push(message) } })
    const request = () => new Request('https://example.org/api/subscribe', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.8' },
      body: JSON.stringify({ email: 'subscriber@example.org', source: 'welcome_popup' }),
    })

    const limited = await POST(request())
    assert.equal(limited.status, 429)
    assert.equal(limited.headers.get('retry-after'), '124')
    assert.equal(calls.filter(call => call.name === 'prepare_subscription_email').length, 0)
    assert.equal(sent.length, 0)
    const deniedConsumes = calls.filter(call => call.name === 'consume_checkout_budget')
    assert.equal(deniedConsumes.length, 1, 'a denied source bucket must not touch the global bucket')
    const sourceBuckets = deniedConsumes[0].args.p_buckets
    assert.equal(sourceBuckets.length, 1)
    assert.match(sourceBuckets[0].key, /^subscribe:ip:[0-9a-f]{32}:1h$/)
    assert.equal(sourceBuckets[0].limit, 5)
    assert.doesNotMatch(JSON.stringify(sourceBuckets), /203\.0\.113/)
    assert.ok(!calls.some(call => call.name === 'consume_checkout_budget' &&
      call.args.p_buckets.some(bucket => bucket.key === 'subscribe:global:1h')))

    consumeDenied = false
    const callsBeforeAllowed = calls.length
    const allowed = await POST(request())
    assert.equal(allowed.status, 200)
    assert.equal(sent.length, 0, 'sending is deferred to after()')
    await drain()
    assert.equal(sent.length, 1)
    assert.equal(sent[0].kind, 'subscription_verification')
    assert.equal(sent[0].deliveryKey, 'subscription/req-1')
    const allowedConsumes = calls.slice(callsBeforeAllowed).filter(call => call.name === 'consume_checkout_budget')
    assert.equal(allowedConsumes.length, 2)
    assert.equal(allowedConsumes[0].args.p_buckets[0].key.startsWith('subscribe:ip:'), true)
    assert.equal(allowedConsumes[1].args.p_buckets[0].key, 'subscribe:global:1h')
    assert.equal(allowedConsumes[1].args.p_buckets[0].limit, 30)

    let parsed = false
    const oversized = await POST({
      headers: new Headers({ 'content-length': String(70 * 1024) }),
      json: async () => { parsed = true; throw Error('must not parse') },
    })
    assert.equal(oversized.status, 413)
    assert.equal(parsed, false)
  } finally {
    if (previousKey === undefined) delete process.env.RESEND_API_KEY
    else process.env.RESEND_API_KEY = previousKey
  }
})

test('coupon preview rate-limits per IP before pricing and rejects oversized bodies', async () => {
  let computes = 0
  let mode = 'allow'
  const rpcCalls = []
  const rpc = async (name, args) => {
    assert.equal(name, 'consume_checkout_budget')
    rpcCalls.push(args)
    if (mode === 'deny') {
      return {
        data: { allowed: false, buckets: args.p_buckets.map(bucket => ({ key: bucket.key, allowed: false, retry_after: 42.5 })) },
        error: null,
      }
    }
    return { data: { allowed: true, buckets: [] }, error: null }
  }
  const { POST } = loadSource('app/api/coupon/route.js', {
    computeAuthoritativeOrder: async () => { computes++; return { ok: true, totals: { couponCode: 'SAVE', discount: 1.2 } } },
    supabaseAdmin: { rpc },
  }, 'POST')
  const request = () => new Request('https://example.org/api/coupon', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.7' },
    body: JSON.stringify({ code: 'SAVE', items: [{ skuId: 'sku', qty: 1 }] }),
  })
  const allowed = await POST(request())
  assert.equal(allowed.status, 200)
  assert.deepEqual(await allowed.json(), { valid: true, code: 'SAVE', discountAmount: 1.2 })
  assert.equal(computes, 1)
  const buckets = rpcCalls[0].p_buckets
  assert.match(buckets[0].key, /^coupon:ip:[0-9a-f]{32}:1m$/)
  assert.equal(buckets[0].limit, 20)
  assert.equal(buckets[1].limit, 200)
  assert.equal(buckets[1].window_seconds, 3600)
  assert.doesNotMatch(JSON.stringify(buckets), /203\.0\.113/)

  mode = 'deny'
  const denied = await POST(request())
  assert.equal(denied.status, 429)
  assert.equal(denied.headers.get('retry-after'), '43')
  assert.equal(computes, 1)

  let parsed = false
  const oversized = await POST({
    headers: new Headers({ 'content-length': String(70 * 1024) }),
    json: async () => { parsed = true; throw Error('must not parse') },
  })
  assert.equal(oversized.status, 413)
  assert.equal(parsed, false)
})

function trackingDb(order, { archived = [], rpc } = {}) {
  const calls = { from: 0, rpc: [] }
  return {
    calls,
    supabaseAdmin: {
      from(table) {
        calls.from++
        const q = {
          select: () => q,
          eq: () => q,
          in: () => q,
          order: () => q,
          maybeSingle: async () => ({ data: table === 'orders' ? order : null, error: null }),
          then: (resolve, reject) => Promise.resolve({
            data: table === 'tracking_events' ? archived : null, error: null,
          }).then(resolve, reject),
        }
        return q
      },
      rpc: async (name, args) => {
        calls.rpc.push({ name, args })
        if (rpc) return rpc(name, args)
        if (name === 'archive_tracking_events') return { data: 1, error: null }
        return { data: { allowed: true, buckets: [] }, error: null }
      },
    },
  }
}

function loadTracking(supabaseAdmin, fetch) {
  return loadSource('app/api/tracking/route.js', {
    supabaseAdmin, aftershipSlug: trackingParcels.aftershipSlug, carrierKey: trackingParcels.carrierKey, currentShipment: trackingParcels.currentShipment, fetch,
  }, 'GET,POST')
}

const trackingOrder = {
  id: '90000000-0000-4000-8000-000000000001',
  order_number: 'OSR-1',
  customer_email: 'buyer@example.org',
  status: 'shipped',
  created_at: '2026-11-01T09:00:00Z',
  shipped_at: '2026-11-01T12:00:00Z',
  delivered_at: null,
  tracking_number: 'TRACK1',
  tracking_carrier: 'Royal Mail',
  shipping_name: 'Buyer Name',
  shipping_city: 'London',
  shipping_country: 'GB',
}

test('tracking eta matches policy wording and oversized bodies are rejected', async () => {
  const previous = process.env.AFTERSHIP_API_KEY
  delete process.env.AFTERSHIP_API_KEY
  try {
    const { supabaseAdmin } = trackingDb(trackingOrder)
    const { POST } = loadTracking(supabaseAdmin, async () => { throw Error('must not fetch') })
    const response = await POST({ json: async () => ({ order: 'OSR-1', email: 'buyer@example.org' }) })
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.equal(body.estimatedDelivery, '7–15 business days')
    assert.equal(body.status, 'InTransit')

    let parsed = false
    const huge = await POST({
      headers: new Headers({ 'content-length': String(70 * 1024) }),
      json: async () => { parsed = true; throw Error('must not parse') },
    })
    assert.equal(huge.status, 413)
    assert.equal(parsed, false)
  } finally {
    if (previous === undefined) delete process.env.AFTERSHIP_API_KEY
    else process.env.AFTERSHIP_API_KEY = previous
  }
})

test('tracking enforces per-IP rate limit and skips extra carrier calls with a cache', async () => {
  const previous = process.env.AFTERSHIP_API_KEY
  process.env.AFTERSHIP_API_KEY = 'test-key'
  try {
    const denied = trackingDb(trackingOrder, { rpc: async () => ({
      data: { allowed: false, buckets: [{ key: 'tracking:ip:x:1m', allowed: false, retry_after: 37 }] },
      error: null,
    }) })
    const limited = loadTracking(denied.supabaseAdmin, async () => { throw Error('must not fetch') })
    const request = new Request('https://example.org/api/tracking', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9' },
      body: JSON.stringify({ order: 'OSR-1', email: 'buyer@example.org' }),
    })
    const blocked = await limited.POST(request)
    assert.equal(blocked.status, 429)
    assert.equal(blocked.headers.get('retry-after'), '37')
    assert.equal(denied.calls.from, 0)

    let fetches = 0
    const archived = [{
      tracking_number: 'TRACK1', carrier: 'Royal Mail', event_time: '2026-11-02T09:00:00Z',
      message: 'Departed hub', location: 'London', status: 'InTransit', created_at: '2026-11-02T09:00:00Z',
    }]
    const db = trackingDb(trackingOrder, { archived })
    const cached = loadTracking(db.supabaseAdmin, async () => {
      fetches++
      return Response.json({ data: { tracking: {
        tracking_number: 'TRACK1', slug: 'royal-mail', tag: 'InTransit',
        checkpoints: [{ tag: 'InTransit', message: 'Departed hub', location: 'London', checkpoint_time: '2026-11-02T09:00:00Z' }],
      } } })
    })
    const post = () => cached.POST({ json: async () => ({ order: 'OSR-1', email: 'buyer@example.org' }) })
    const first = await post()
    assert.equal(first.status, 200)
    const second = await post()
    assert.equal(second.status, 200)
    assert.equal(fetches, 1, 'a recent carrier response is reused for the same parcel')
    assert.equal(db.calls.rpc.filter(call => call.name === 'archive_tracking_events').length, 0,
      'checkpoints already in the local archive are not re-sent to the archive RPC')
  } finally {
    if (previous === undefined) delete process.env.AFTERSHIP_API_KEY
    else process.env.AFTERSHIP_API_KEY = previous
  }
})

test('tracking order cooldown falls back to local history with stale marker', async () => {
  const previous = process.env.AFTERSHIP_API_KEY
  process.env.AFTERSHIP_API_KEY = 'test-key'
  try {
    const db = trackingDb(trackingOrder, {
      rpc: async (name, args) => {
        if (name !== 'consume_checkout_budget') return { data: 1, error: null }
        const bucket = args.p_buckets.find(item => item.key.startsWith('tracking:order:'))
        if (bucket) return { data: { allowed: false, buckets: [{ key: bucket.key, allowed: false, retry_after: 20 }] }, error: null }
        return { data: { allowed: true, buckets: [] }, error: null }
      },
    })
    let fetches = 0
    const { POST } = loadTracking(db.supabaseAdmin, async () => { fetches++; return Response.json({ data: {} }) })
    const response = await POST({ json: async () => ({ order: 'OSR-1', email: 'buyer@example.org' }) })
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.equal(body.stale, true)
    assert.equal(body.status, 'InTransit')
    assert.equal(body.events[0].message, 'Order dispatched')
    assert.equal(fetches, 0)
  } finally {
    if (previous === undefined) delete process.env.AFTERSHIP_API_KEY
    else process.env.AFTERSHIP_API_KEY = previous
  }
})
