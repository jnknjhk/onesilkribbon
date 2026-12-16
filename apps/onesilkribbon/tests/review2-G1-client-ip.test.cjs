const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const strip = source => source
  .replace(/^import .*$/gm, '')
  .replace(/^export (?=const |function |async function)/gm, '')
const clientIp = new Function(strip(read('lib/client-ip.js')) +
  ';return { UNKNOWN_CLIENT_KEY, isValidIp, trustedClientIp, clientIpKey }')()

const reqWith = headers => ({ headers: new Headers(headers) })

test('trustedClientIp parses huge XFF prefixes from the right without random fallback', () => {
  const attackPrefix = `${'198.51.100.4, '.repeat(500)}203.0.113.20`
  assert.ok(attackPrefix.length > 4096)
  assert.equal(clientIp.trustedClientIp(reqWith({ 'x-forwarded-for': attackPrefix })), '203.0.113.20')
  assert.equal(clientIp.trustedClientIp(reqWith({
    'x-forwarded-for': `203.0.113.20, ${'a'.repeat(100000)}, 198.51.100.7`,
  })), '198.51.100.7', 'huge invalid hops are skipped by length without splitting the header')
  assert.equal(clientIp.trustedClientIp(reqWith({
    'x-real-ip': '198.51.100.2',
    'x-forwarded-for': '203.0.113.9, 10.0.0.1',
  })), '10.0.0.1', 'rightmost hop wins and x-real-ip is ignored')
  assert.equal(clientIp.trustedClientIp(reqWith({ 'x-real-ip': '198.51.100.2' })), null)
  assert.equal(clientIp.trustedClientIp(reqWith({
    'x-forwarded-for': ' 203.0.113.9 ,\t2001:db8::1 ',
  })), '2001:db8::1')
  assert.equal(clientIp.trustedClientIp(reqWith({
    'x-forwarded-for': '203.0.113.9, ::ffff:192.0.2.1',
  })), '::ffff:192.0.2.1')
  assert.equal(clientIp.trustedClientIp(reqWith({ 'x-forwarded-for': 'x'.repeat(100000) })), null)
})

test('trustedClientIp skips oversized candidates and caps candidate scanning', () => {
  assert.equal(clientIp.trustedClientIp(reqWith({
    'x-forwarded-for': `203.0.113.9, ${'x'.repeat(120)}, 10.0.0.1`,
  })), '10.0.0.1', 'rightmost valid IP still wins after an oversized invalid hop')
  assert.equal(clientIp.trustedClientIp(reqWith({
    'x-forwarded-for': `203.0.113.9, ${'x'.repeat(120)}`,
  })), '203.0.113.9')
  assert.equal(clientIp.trustedClientIp(reqWith({
    'x-forwarded-for': `01.2.3.4, ${'not-an-ip, '.repeat(40)}10.0.0.1`,
  })), '10.0.0.1')
  const beyondCap = ['203.0.113.20', ...Array(40).fill('not-an-ip')].join(', ')
  assert.equal(clientIp.trustedClientIp(reqWith({ 'x-forwarded-for': beyondCap })), null,
    'candidate scan from the right is bounded')
})

test('clientIpKey uses one shared fail-closed unknown bucket for missing or invalid headers', () => {
  const missing = clientIp.clientIpKey(reqWith({}))
  const invalid = clientIp.clientIpKey(reqWith({ 'x-forwarded-for': 'not-an-ip' }))
  const spoofed = clientIp.clientIpKey(reqWith({
    'cf-connecting-ip': '198.51.100.1',
    'x-real-ip': '198.51.100.2',
    'x-vercel-forwarded-for': '198.51.100.3',
  }))
  assert.equal(missing, 'unknown')
  assert.equal(invalid, missing)
  assert.equal(spoofed, missing)
  assert.equal(clientIp.clientIpKey(reqWith({ 'x-forwarded-for': '203.0.113.20' })), '203.0.113.20')
  assert.equal(clientIp.isValidIp('unknown'), false)
})

test('all rate-limited routes and checkout budget use the shared client-ip helper', () => {
  for (const file of [
    'lib/checkout-budget.js',
    'app/api/coupon/route.js',
    'app/api/contact/route.js',
    'app/api/subscribe/route.js',
    'app/api/tracking/route.js',
    'app/api/payment-confirmation/route.js',
    'app/api/search/route.js',
  ]) {
    const source = read(file)
    assert.match(source, /(?:from|import\()\s*['"](?:@\/lib\/client-ip|\.\/client-ip\.js)['"]/, file)
    assert.doesNotMatch(source, /randomUUID|unknownClientFallbackSeq|length > 4096/, file)
  }
})

const clientIpModule = 'data:text/javascript;base64,' + Buffer.from(read('lib/client-ip.js')).toString('base64')
function loadRoute(file, bindings, exported) {
  const source = strip(read(file))
    .replace("import('@/lib/client-ip')", `import('${clientIpModule}')`)
  const merged = {
    sharedClientIpKey: clientIp.clientIpKey,
    sharedTrustedClientIp: clientIp.trustedClientIp,
    ...bindings,
  }
  return new Function(...Object.keys(merged), source + `;return {${exported}}`)(...Object.values(merged))
}

const SMALL_XFF = '198.51.100.4, 203.0.113.20'
const HUGE_XFF = `${'198.51.100.4, '.repeat(500)}203.0.113.20`
const jsonRequest = (url, headers, body) => new Request(url, {
  method: 'POST',
  headers: { 'content-type': 'application/json', ...headers },
  body: JSON.stringify(body),
})
const deniedBudget = args => ({
  data: {
    allowed: false,
    buckets: args.p_buckets.map(bucket => ({ key: bucket.key, allowed: false, retry_after: 5 })),
  },
  error: null,
})

function assertSameBuckets(keys, label) {
  assert.equal(keys.length, 4, label)
  assert.equal(keys[0], keys[1], `${label}: oversized XFF prefix keeps the rightmost-hop bucket`)
  assert.equal(keys[2], keys[3], `${label}: missing/invalid headers share the unknown bucket`)
  assert.notEqual(keys[0], keys[2], `${label}: unknown bucket is distinct from a real client`)
}

test('coupon route keeps oversized-XFF and unknown buckets', async () => {
  const keys = []
  const { POST } = loadRoute('app/api/coupon/route.js', {
    computeAuthoritativeOrder: async () => ({ ok: true, totals: { couponCode: 'SAVE', discount: 1 } }),
    supabaseAdmin: {
      rpc: async (_name, args) => {
        keys.push(args.p_buckets[0].key)
        return deniedBudget(args)
      },
    },
  }, 'POST')
  const post = headers => POST(jsonRequest('https://example.test/api/coupon', headers, {
    code: 'SAVE', items: [{ skuId: 'sku', qty: 1 }],
  }))
  assert.equal((await post({ 'x-forwarded-for': SMALL_XFF })).status, 429)
  assert.equal((await post({ 'x-forwarded-for': HUGE_XFF })).status, 429)
  assert.equal((await post({})).status, 429)
  assert.equal((await post({ 'x-forwarded-for': 'not-an-ip' })).status, 429)
  assertSameBuckets(keys, 'coupon')
  assert.ok(keys.every(key => /^coupon:ip:[0-9a-f]{32}:1m$/.test(key)))
})

test('contact route keeps oversized-XFF and unknown buckets', async () => {
  const keys = []
  const { POST } = loadRoute('app/api/contact/route.js', {
    createHmac: crypto.createHmac,
    escapeHtml: value => String(value),
    sendEmail: async () => {},
    supabaseAdmin: {
      rpc: async (_name, args) => {
        const ipBucket = args.p_buckets.find(bucket => bucket.key.startsWith('contact:owner:ip:'))
        if (ipBucket) keys.push(ipBucket.key)
        return deniedBudget(args)
      },
    },
  }, 'POST')
  const post = headers => POST(jsonRequest('https://example.test/api/contact', headers, {
    name: 'Buyer', email: 'buyer@example.org', message: 'Hello there',
  }))
  assert.equal((await post({ 'x-forwarded-for': SMALL_XFF })).status, 429)
  assert.equal((await post({ 'x-forwarded-for': HUGE_XFF })).status, 429)
  assert.equal((await post({})).status, 429)
  assert.equal((await post({ 'x-forwarded-for': 'not-an-ip' })).status, 429)
  assertSameBuckets(keys, 'contact')
  assert.ok(keys.every(key => /^contact:owner:ip:[0-9a-f]{32}:10m$/.test(key)))
})

test('subscribe route keeps oversized-XFF and unknown buckets', async () => {
  const keys = []
  const { POST } = loadRoute('app/api/subscribe/route.js', {
    supabaseAdmin: {
      rpc: async (name, args) => {
        if (name !== 'consume_checkout_budget') throw new Error('unexpected rpc ' + name)
        keys.push(args.p_buckets[0].key)
        return deniedBudget(args)
      },
      from: () => { throw new Error('must not query tables') },
    },
    NextResponse: Response,
    createHmac: crypto.createHmac,
    randomBytes: crypto.randomBytes,
    after: () => {},
    sendEmail: async () => { throw new Error('must not send') },
  }, 'POST')
  const post = headers => POST(jsonRequest('https://example.test/api/subscribe', headers, {
    email: 'subscriber@example.org', source: 'welcome_popup',
  }))
  assert.equal((await post({ 'x-forwarded-for': SMALL_XFF })).status, 429)
  assert.equal((await post({ 'x-forwarded-for': HUGE_XFF })).status, 429)
  assert.equal((await post({})).status, 429)
  assert.equal((await post({ 'x-forwarded-for': 'not-an-ip' })).status, 429)
  assertSameBuckets(keys, 'subscribe')
  assert.ok(keys.every(key => /^subscribe:ip:[0-9a-f]{32}:1h$/.test(key)))
})

test('tracking route keeps oversized-XFF and unknown buckets', async () => {
  const keys = []
  const { POST } = loadRoute('app/api/tracking/route.js', {
    supabaseAdmin: {
      rpc: async (_name, args) => {
        keys.push(args.p_buckets[0].key)
        return deniedBudget(args)
      },
      from: () => { throw new Error('must not query tables') },
    },
    carrierKey: value => value,
    currentShipment: rows => rows,
    fetch: async () => { throw new Error('must not fetch') },
  }, 'GET,POST')
  const post = headers => POST(jsonRequest('https://example.test/api/tracking', headers, {
    order: 'OSR-1', email: 'buyer@example.org',
  }))
  assert.equal((await post({ 'x-forwarded-for': SMALL_XFF })).status, 429)
  assert.equal((await post({ 'x-forwarded-for': HUGE_XFF })).status, 429)
  assert.equal((await post({})).status, 429)
  assert.equal((await post({ 'x-forwarded-for': 'not-an-ip' })).status, 429)
  assertSameBuckets(keys, 'tracking')
  assert.ok(keys.every(key => /^tracking:ip:[0-9a-f]{32}:1m$/.test(key)))
})

test('payment-confirmation keeps oversized-XFF and unknown buckets', async () => {
  const keys = []
  const supabaseAdmin = {
    from(table) {
      const query = {
        select: () => query,
        eq: () => query,
        order: () => query,
        maybeSingle: async () => ({
          data: table === 'orders'
            ? { payment_method: 'stripe', payment_intent_id: null, total_gbp: 20, status: 'pending' }
            : null,
          error: null,
        }),
      }
      return query
    },
    rpc: async (_name, args) => {
      keys.push(args.p_buckets[0].key)
      return deniedBudget(args)
    },
  }
  class StripeMock {}
  const { GET } = loadRoute('app/api/payment-confirmation/route.js', {
    Stripe: StripeMock,
    after: () => {},
    recordPayment: async () => {},
    completeOrder: async () => {},
    deliverNotifications: async () => {},
    supabaseAdmin,
    confirmationResponse: () => new Response('confirmed'),
    paymentProofDetails: () => null,
    checkoutReference: reference => reference,
  }, 'GET')
  const url = 'https://example.test/api/payment-confirmation?order=OSR-TEST&session_id=cs_test_abcdefghijklmnopqrstuvwxyz'
  const get = headers => GET(new Request(url, { headers }))
  assert.equal((await get({ 'x-forwarded-for': SMALL_XFF })).status, 429)
  assert.equal((await get({ 'x-forwarded-for': HUGE_XFF })).status, 429)
  assert.equal((await get({})).status, 429)
  assert.equal((await get({ 'x-forwarded-for': 'not-an-ip' })).status, 429)
  assertSameBuckets(keys, 'payment-confirmation')
  assert.ok(keys.every(key => /^payment-confirm:ip:[0-9a-f]{32}:1m$/.test(key)))
})

test('search route keeps oversized-XFF and unknown buckets', async () => {
  const keys = []
  const { GET } = loadRoute('app/api/search/route.js', {
    storefrontCopy: value => value,
    sharedSearchTerms: value => [value],
    fabricColourSearchTerms: () => [],
    displayImageUrl: src => src,
    supabase: {
      rpc: async (_name, args) => {
        keys.push(args.p_buckets[0].key)
        return deniedBudget(args)
      },
      from: () => { throw new Error('must not query tables') },
    },
    NextResponse: Response,
  }, 'GET')
  const get = headers => GET(new Request('https://example.test/api/search?q=silk', { headers }))
  assert.equal((await get({ 'x-forwarded-for': SMALL_XFF })).status, 429)
  assert.equal((await get({ 'x-forwarded-for': HUGE_XFF })).status, 429)
  assert.equal((await get({})).status, 429)
  assert.equal((await get({ 'x-forwarded-for': 'not-an-ip' })).status, 429)
  assertSameBuckets(keys, 'search')
  assert.ok(keys.every(key => /^search:ip:[0-9a-f]{32}:1m$/.test(key)))
})
