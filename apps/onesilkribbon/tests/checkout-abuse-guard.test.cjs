const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createHmac } = require('node:crypto')
const { PGlite } = require('@electric-sql/pglite')
const fs = require('node:fs')
const path = require('node:path')
const { loadPaymentModule } = require('./helpers/load-payment-module.cjs')

const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8')
const clientIp = loadPaymentModule('lib/client-ip.js', {}, '{ trustedClientIp, clientIpKey }')
const budgetFor = rpc => loadPaymentModule('lib/checkout-budget.js', {
  supabaseAdmin: { rpc },
  process: { env: { CHECKOUT_RATE_SALT: 'test-salt' } },
  createHmac,
  sharedClientIpKey: clientIp.clientIpKey,
}, 'consumeCheckoutBudget')

const checkoutRequest = (headers = { 'x-forwarded-for': '203.0.113.9, 10.0.0.1' }) =>
  new Request('https://example.test/api/stripe/create-checkout-session', {
    method: 'POST',
    headers,
  })
const expectedIpFingerprint = ip => createHmac('sha256', 'test-salt')
  .update(ip).digest('hex').slice(0, 32)

test('checkout budget counts, denies and resets fixed windows', async () => {
  const db = new PGlite()
  try {
    await db.exec('create role anon; create role authenticated; create role service_role;')
    await db.exec(read('supabase/migrations/2026-12-15-checkout-abuse-guard.sql'))
    const call = async (limit, windowSeconds = 600) => (await db.query(
      'select consume_checkout_budget($1::jsonb) as data',
      [JSON.stringify([{ key: 'ip:test:10m', limit, window_seconds: windowSeconds }])]
    )).rows[0].data

    const first = await call(2)
    assert.equal(first.allowed, true)
    assert.equal(first.buckets[0].count, 1)
    assert.equal((await call(2)).buckets[0].count, 2)
    const denied = await call(2)
    assert.equal(denied.allowed, false)
    assert.equal(denied.buckets[0].count, 3)
    assert.ok(denied.buckets[0].retry_after > 0)

    await db.exec("update checkout_rate_limits set window_start = now() - interval '11 minutes' where bucket = 'ip:test:10m'")
    const reset = await call(2)
    assert.equal(reset.allowed, true)
    assert.equal(reset.buckets[0].count, 1)

    await assert.rejects(call(0), /invalid_checkout_budget/)
    await assert.rejects(call(2, 0), /invalid_checkout_budget/)
    assert.equal((await db.query("select has_table_privilege('anon','checkout_rate_limits','SELECT') as ok")).rows[0].ok, false)
    assert.equal((await db.query("select has_function_privilege('authenticated','consume_checkout_budget(jsonb)','EXECUTE') as ok")).rows[0].ok, false)
  } finally { await db.close() }
})

test('checkout budget sends hashed IP and email buckets sequentially and permits checkout', async () => {
  const calls = []
  const consume = budgetFor(async (name, args) => {
    calls.push({ name, args })
    return { data: { allowed: true, buckets: [] }, error: null }
  })
  const response = await consume({ req: checkoutRequest(), form: { email: 'Buyer+promo@Example.com' } })
  assert.equal(response, null)
  assert.equal(calls.length, 2)
  assert.equal(calls[0].name, 'consume_checkout_budget')
  assert.equal(calls[1].name, 'consume_checkout_budget')
  const [ipBucket] = calls[0].args.p_buckets
  const [emailBucket] = calls[1].args.p_buckets
  assert.equal(ipBucket.limit, 5)
  assert.equal(ipBucket.window_seconds, 600)
  assert.equal(ipBucket.key, `ip:${expectedIpFingerprint('10.0.0.1')}:10m`,
    'checkout budget must use the rightmost XFF hop appended by the proxy')
  assert.notEqual(ipBucket.key, `ip:${expectedIpFingerprint('203.0.113.9')}:10m`)
  assert.doesNotMatch(ipBucket.key, /203\.0\.113|10\.0\.0\.1/)
  assert.equal(emailBucket.limit, 5)
  assert.equal(emailBucket.window_seconds, 2700)
  assert.match(emailBucket.key, /^email:[0-9a-f]{32}:45m$/)
  assert.equal(emailBucket.key, `email:${expectedIpFingerprint('buyer@example.com')}:45m`,
    'email bucket must normalize case and +tag sub-addressing')
  assert.doesNotMatch(emailBucket.key, /example/i)
})

test('checkout budget stops at throttled IP without incrementing victim email bucket', async () => {
  const calls = []
  const consume = budgetFor(async (name, args) => {
    calls.push({ name, args })
    return { data: { allowed: false, buckets: [{ key: args.p_buckets[0].key, allowed: false, retry_after: 42 }] }, error: null }
  })
  const response = await consume({ req: checkoutRequest(), form: { email: 'victim@example.com' } })
  assert.equal(response.status, 429)
  assert.equal(calls.length, 1, 'throttled IP must not consume target email bucket')
  assert.match(calls[0].args.p_buckets[0].key, /^ip:/)
})

test('checkout budget ignores x-real-ip, handles oversized XFF prefixes and fixes missing-header bucket', async () => {
  const ipKeysFor = async headers => {
    let ipBucket
    const consume = budgetFor(async (_name, args) => {
      if (!ipBucket) ipBucket = args.p_buckets[0]
      return { data: { allowed: true }, error: null }
    })
    await consume({ req: checkoutRequest(headers), form: { email: 'buyer@example.com' } })
    return ipBucket.key
  }
  const rightmost = await ipKeysFor({ 'x-forwarded-for': '203.0.113.9, 10.0.0.1' })
  const spoofedRealIp = await ipKeysFor({ 'x-real-ip': '198.51.100.2', 'x-forwarded-for': '203.0.113.9, 10.0.0.1' })
  assert.equal(spoofedRealIp, rightmost, 'x-real-ip must be ignored')
  const reversed = await ipKeysFor({ 'x-forwarded-for': '10.0.0.1, 203.0.113.9' })
  assert.notEqual(reversed, rightmost, 'leftmost XFF hop must not drive the bucket')
  const hugePrefix = await ipKeysFor({
    'x-forwarded-for': `${'198.51.100.4, '.repeat(700)}10.0.0.1`,
  })
  assert.equal(hugePrefix, rightmost, 'oversized client XFF prefix must not bypass the rightmost hop')
  const unknownOne = await ipKeysFor({})
  const unknownTwo = await ipKeysFor({ 'x-forwarded-for': 'not-an-ip' })
  assert.equal(unknownOne, `ip:${expectedIpFingerprint('unknown')}:10m`)
  assert.equal(unknownTwo, unknownOne, 'missing/invalid headers must share the fail-closed unknown bucket')
})

test('checkout budget gives signed-in buyers a larger IP allowance', async () => {
  const calls = []
  const consume = budgetFor(async (_name, args) => {
    calls.push(args.p_buckets[0])
    return { data: { allowed: true }, error: null }
  })
  await consume({ req: checkoutRequest(), form: { email: 'buyer@example.com' }, user: { id: 'user-1' } })
  assert.equal(calls[0].limit, 10)
})

test('checkout budget returns 429 with Retry-After when a bucket is exhausted', async () => {
  const consume = budgetFor(async () => ({
    data: {
      allowed: false,
      buckets: [
        { key: 'ip:x', allowed: true, retry_after: 10 },
        { key: 'email:y', allowed: false, retry_after: 123.4 },
      ],
    },
    error: null,
  }))
  const response = await consume({ req: checkoutRequest(), form: { email: 'buyer@example.com' } })
  assert.equal(response.status, 429)
  assert.equal(response.headers.get('retry-after'), '124')
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.match((await response.json()).error, /Too many checkout attempts/)
})

test('checkout budget allows checkout while the migration is still rolling out', async () => {
  const original = console.error
  console.error = () => {}
  try {
    for (const code of ['PGRST202', '42883']) {
      const consume = budgetFor(async () => ({ data: null, error: { code } }))
      assert.equal(await consume({ req: checkoutRequest(), form: { email: 'buyer@example.com' } }), null)
    }
  } finally { console.error = original }
})

test('checkout budget fails closed when the database call fails', async () => {
  const consume = budgetFor(async () => ({ data: null, error: { code: '57014', message: 'canceling statement' } }))
  await assert.rejects(
    consume({ req: checkoutRequest(), form: { email: 'buyer@example.com' } }),
    /canceling statement/
  )
})
