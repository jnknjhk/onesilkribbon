const { test } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const strip = source => source
  .replace(/^import .*$/gm, '')
  .replace(/^export (?=const |function |async function)/gm, '')
const dataModule = source => 'data:text/javascript;base64,' + Buffer.from(source).toString('base64')
const clientIp = new Function(strip(read('lib/client-ip.js')) + ';return { trustedClientIp, clientIpKey }')()
const clientIpModule = dataModule(read('lib/client-ip.js'))

const requestObject = {
  id: 'req-1',
  email: 'subscriber@example.org',
  verify_token: 'a'.repeat(64),
  created_at: '2026-12-16T00:00:00Z',
}

const subscribeRequest = (body = { email: 'subscriber@example.org', source: 'welcome_popup' }) => ({
  headers: new Headers({ 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.5' }),
  json: async () => body,
})

function withTimeout(promise, ms, message) {
  let timer
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms) }),
  ]).finally(() => clearTimeout(timer))
}

function loadSubscribe({
  prepare = requestObject,
  limited = false,
  suppressed = false,
  sendEmail = async () => ({ id: 'mock-email' }),
  after = () => {},
  updateError = null,
} = {}) {
  const state = { rpc: [], sent: [], updates: [], suppressionLookups: 0, afterCalls: 0 }
  const supabaseAdmin = {
    rpc: async (name, args) => {
      state.rpc.push({ name, args })
      if (name === 'consume_checkout_budget') return { data: { allowed: true, buckets: [] }, error: null }
      if (name === 'prepare_subscription_email') {
        if (limited) return { data: { limited: true, retry_after: 42 }, error: null }
        return { data: prepare, error: null }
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
      if (table === 'subscription_email_requests') {
        return {
          update: row => ({
            eq: async (column, value) => {
              state.updates.push({ row, column, value })
              return { error: updateError }
            },
          }),
        }
      }
      throw new Error('unexpected table ' + table)
    },
  }
  const source = strip(read('app/api/subscribe/route.js'))
    .replace("import('@/lib/client-ip')", `import('${clientIpModule}')`)
  const bindings = {
    sharedClientIpKey: clientIp.clientIpKey,
    sharedTrustedClientIp: clientIp.trustedClientIp,
    supabaseAdmin,
    NextResponse: Response,
    createHmac: crypto.createHmac,
    randomBytes: crypto.randomBytes,
    sendEmail: async message => {
      const result = await sendEmail(message)
      state.sent.push(message)
      return result
    },
    after: task => {
      state.afterCalls++
      return after(task)
    },
  }
  const POST = new Function(...Object.keys(bindings), source + ';return POST')(...Object.values(bindings))
  return { POST, state }
}

function enableResendKey(t) {
  const previousKey = process.env.RESEND_API_KEY
  process.env.RESEND_API_KEY = 'test-only'
  t.after(() => {
    if (previousKey === undefined) delete process.env.RESEND_API_KEY
    else process.env.RESEND_API_KEY = previousKey
  })
}

test('verified skip and new verification return identical immediate responses; send+ack run only in after()', async t => {
  enableResendKey(t)
  const skipQueue = []
  const skip = loadSubscribe({
    prepare: { skip: true },
    after: task => skipQueue.push(task),
    sendEmail: async () => { throw new Error('verified address must not receive another mail') },
  })
  const skipResponse = await skip.POST(subscribeRequest())
  const skipBody = await skipResponse.json()
  assert.equal(skipResponse.status, 200)
  assert.deepEqual(skipBody, { ok: true })
  assert.equal(skip.state.afterCalls, 1, 'skip branch takes the same after() path')
  assert.equal(skipQueue.length, 1)
  await Promise.all(skipQueue.map(task => task()))
  assert.equal(skip.state.sent.length, 0)
  assert.equal(skip.state.updates.length, 0)

  const sendQueue = []
  const deliver = loadSubscribe({
    prepare: requestObject,
    after: task => sendQueue.push(task),
  })
  const sendResponse = await deliver.POST(subscribeRequest())
  const sendBody = await sendResponse.json()
  assert.equal(sendResponse.status, skipResponse.status)
  assert.deepEqual(sendBody, skipBody)
  assert.equal(deliver.state.afterCalls, 1)
  assert.equal(deliver.state.sent.length, 0, 'HTTP response must not await the provider')
  assert.equal(deliver.state.updates.length, 0, 'sent_at must not wait for the response')
  assert.equal(sendQueue.length, 1)
  await sendQueue[0]()
  assert.equal(deliver.state.sent.length, 1)
  assert.equal(deliver.state.sent[0].kind, 'subscription_verification')
  assert.equal(deliver.state.sent[0].deliveryKey, 'subscription/req-1')
  assert.equal(deliver.state.updates.length, 1)
  assert.equal(deliver.state.updates[0].column, 'id')
  assert.equal(deliver.state.updates[0].value, 'req-1')
  assert.match(deliver.state.updates[0].row.sent_at, /^\d{4}-\d{2}-\d{2}T/)
})

test('POST resolves without waiting for a slow provider regardless of skip/send branch', async t => {
  enableResendKey(t)
  let release
  const gate = new Promise(resolve => { release = resolve })
  const pending = []
  const deliver = loadSubscribe({
    prepare: requestObject,
    after: task => { pending.push(task()) },
    sendEmail: async () => { await gate; return { id: 'mock-email' } },
  })
  const response = await withTimeout(
    deliver.POST(subscribeRequest()),
    1000,
    'POST waited for provider delivery instead of using after()'
  )
  assert.equal(response.status, 200)
  assert.equal(deliver.state.sent.length, 0)
  release()
  await Promise.all(pending)
  assert.equal(deliver.state.sent.length, 1)
  assert.equal(deliver.state.updates.length, 1)

  // Skip branch also resolves immediately and never sends.
  const skipPending = []
  const skipped = loadSubscribe({
    prepare: { skip: true },
    after: task => { skipPending.push(task()) },
    sendEmail: async () => { throw new Error('must not send to verified subscriber') },
  })
  const skipResponse = await withTimeout(skipped.POST(subscribeRequest()), 1000, 'skip branch waited on background work')
  assert.equal(skipResponse.status, 200)
  await Promise.all(skipPending)
  assert.equal(skipped.state.sent.length, 0)
})

test('the same request id cannot schedule duplicate in-flight deliveries', async t => {
  enableResendKey(t)
  let release
  const gate = new Promise(resolve => { release = resolve })
  let providerCalls = 0
  const jobs = []
  const h = loadSubscribe({
    prepare: requestObject,
    after: task => jobs.push(task),
    sendEmail: async () => { providerCalls++; await gate; return { id: 'mock-email' } },
  })
  const first = await h.POST(subscribeRequest())
  const second = await h.POST(subscribeRequest())
  assert.equal(first.status, 200)
  assert.equal(second.status, 200)
  assert.equal(jobs.length, 2)
  const running = jobs.map(task => task())
  release()
  await Promise.all(running)
  assert.equal(providerCalls, 1, 'overlapping prepare results must not duplicate provider sends')
  assert.equal(h.state.sent.length, 1)
  assert.equal(h.state.sent[0].deliveryKey, 'subscription/req-1')
  assert.equal(h.state.updates.length, 1)
})

test('failed delivery logs safely, leaves sent_at unset and retries with the same deliveryKey', async t => {
  enableResendKey(t)
  const errors = []
  const originalError = console.error
  console.error = (...args) => errors.push(args.map(value => typeof value === 'string' ? value : JSON.stringify(value)).join(' '))
  t.after(() => { console.error = originalError })
  let attempts = 0
  const deliveryKeys = []
  const jobs = []
  const h = loadSubscribe({
    prepare: requestObject,
    after: task => jobs.push(task),
    sendEmail: async message => {
      attempts++
      deliveryKeys.push(message.deliveryKey)
      if (attempts === 1) throw new Error('provider down for subscriber@example.org verify_token=' + 'a'.repeat(64))
      return { id: 'mock-email' }
    },
  })
  const first = await h.POST(subscribeRequest())
  assert.equal(first.status, 200)
  await jobs.shift()()
  assert.equal(h.state.updates.length, 0, 'failed send must remain retryable with sent_at null')
  assert.equal(errors.length, 1)
  assert.match(errors[0], /Subscription email delivery failed; retry is safe/)
  assert.equal(errors[0].includes('subscriber@example.org'), false)
  assert.equal(errors[0].includes('verify_token'), false)

  const retry = await h.POST(subscribeRequest())
  assert.equal(retry.status, 200)
  await jobs.shift()()
  assert.equal(attempts, 2)
  assert.deepEqual(deliveryKeys, ['subscription/req-1', 'subscription/req-1'])
  assert.equal(h.state.updates.length, 1)
})

test('sent_at acknowledgement failure is logged safely without changing the already-returned response', async t => {
  enableResendKey(t)
  const errors = []
  const originalError = console.error
  console.error = (...args) => errors.push(args.join(' '))
  t.after(() => { console.error = originalError })
  const jobs = []
  const h = loadSubscribe({
    prepare: requestObject,
    after: task => jobs.push(task),
    updateError: { code: 'XX000' },
  })
  const response = await h.POST(subscribeRequest())
  assert.equal(response.status, 200)
  await jobs.shift()()
  assert.equal(h.state.sent.length, 1)
  assert.equal(errors.length, 1)
  assert.match(errors[0], /Subscription email delivery failed; retry is safe/)
  assert.equal(errors[0].includes('subscriber@example.org'), false)
})

test('limited, suppressed and missing-key requests still short-circuit without after() or sends', async t => {
  const previousKey = process.env.RESEND_API_KEY
  t.after(() => {
    if (previousKey === undefined) delete process.env.RESEND_API_KEY
    else process.env.RESEND_API_KEY = previousKey
  })
  process.env.RESEND_API_KEY = 'test-only'
  let afterCalls = 0
  const limited = loadSubscribe({
    prepare: requestObject, limited: true,
    after: () => { afterCalls++ },
    sendEmail: async () => { throw new Error('must not send') },
  })
  const limitedResponse = await limited.POST(subscribeRequest())
  assert.equal(limitedResponse.status, 429)
  assert.equal(limitedResponse.headers.get('retry-after'), '42')
  assert.equal(limited.state.afterCalls, 0)
  assert.equal(limited.state.sent.length, 0)

  const suppressed = loadSubscribe({
    prepare: requestObject, suppressed: true,
    after: () => { afterCalls++ },
    sendEmail: async () => { throw new Error('must not send') },
  })
  const suppressedResponse = await suppressed.POST(subscribeRequest())
  assert.equal(suppressedResponse.status, 200)
  assert.deepEqual(await suppressedResponse.json(), { ok: true })
  assert.equal(suppressed.state.suppressionLookups, 1)
  assert.equal(suppressed.state.rpc.filter(call => call.name === 'prepare_subscription_email').length, 0)
  assert.equal(suppressed.state.afterCalls, 0)
  assert.equal(suppressed.state.sent.length, 0)

  delete process.env.RESEND_API_KEY
  const missingKey = loadSubscribe({
    prepare: requestObject,
    after: () => { afterCalls++ },
    sendEmail: async () => { throw new Error('must not send') },
  })
  const missingResponse = await missingKey.POST(subscribeRequest())
  assert.equal(missingResponse.status, 503)
  assert.equal(missingKey.state.afterCalls, 0)
  assert.equal(missingKey.state.sent.length, 0)
  assert.equal(afterCalls, 0)
})
