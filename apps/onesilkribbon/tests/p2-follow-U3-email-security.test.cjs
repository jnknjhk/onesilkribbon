const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { NextRequest, NextResponse } = require('next/server')
const countries = require('../lib/checkout-countries.js')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const readCore = file => fs.readFileSync(path.resolve(root, '../../packages/core', file), 'utf8').replace(/\r\n/g, '\n')
const strip = source => source
  .replace(/^'use client'\r?\n/, '')
  .replace(/^import .*$/gm, '')
  .replace(/^export (?=const |function |async function)/gm, '')
const clientIp = new Function(strip(read('lib/client-ip.js')) + ';return { trustedClientIp, clientIpKey }')()
const clientIpModule = 'data:text/javascript;base64,' + Buffer.from(read('lib/client-ip.js')).toString('base64')
function loadSource(file, bindings, exported, { core = false } = {}) {
  const source = (core ? strip(readCore(file)) : strip(read(file)))
    .replace("import('@/lib/client-ip')", `import('${clientIpModule}')`)
  const merged = {
    sharedClientIpKey: clientIp.clientIpKey,
    sharedTrustedClientIp: clientIp.trustedClientIp,
    ...bindings,
  }
  return new Function(...Object.keys(merged), source + `;return ${exported}`)(...Object.values(merged))
}

// ── #88 private no-store headers for user PII responses / API errors ──────────
test('#88 api-error responses are private/no-store and privateJson carries Vary', async () => {
  const Sentry = { captureException: () => {} }
  const { errorResponse, privateJson } = loadSource('lib/api-error.js', { Sentry }, '{ errorResponse, privateJson }', { core: true })
  const originalError = console.error
  console.error = () => {}
  try {
    const failed = errorResponse(new Error('internal detail'), { tag: 'test' })
    assert.equal(failed.status, 500)
    assert.equal(failed.headers.get('cache-control'), 'private, no-store')
    assert.match(failed.headers.get('vary'), /Authorization/)
    assert.match(failed.headers.get('vary'), /Cookie/)
    assert.deepEqual(await failed.json(), { error: 'Something went wrong. Please try again.' })

    const ok = privateJson({ profile: { email: 'buyer@example.test' } }, { status: 201 })
    assert.equal(ok.status, 201)
    assert.equal(ok.headers.get('cache-control'), 'private, no-store')
    assert.match(ok.headers.get('vary'), /Authorization/)
  } finally {
    console.error = originalError
  }
  for (const file of ['app/api/user/profile/route.js', 'app/api/user/orders/route.js', 'app/api/user/addresses/route.js']) {
    assert.match(read(file), /private, no-store/, file)
  }
})

test('#88/#89 addresses route adds private no-store headers and rejects malformed UUIDs before RPC', async () => {
  const rpcCalls = []
  const makeDb = ({ listError = null } = {}) => ({
    from() {
      const q = {
        select: () => q,
        eq: () => q,
        order: () => q,
        then: (resolve, reject) => Promise.resolve(listError
          ? { data: null, error: listError }
          : { data: [{ id: '11111111-2222-4333-8444-555555555555', line1: '1 Street' }], error: null }).then(resolve, reject),
      }
      return q
    },
    rpc: async (name, args) => {
      rpcCalls.push({ name, args })
      if (name === 'save_user_address') return { data: { id: args.p_id || '22222222-3333-4444-8555-666666666666', ...args.p_address }, error: null }
      if (name === 'delete_user_address') return { data: true, error: null }
      return { data: null, error: null }
    },
  })
  const errorResponse = (err, options) => Response.json({ error: 'safe' }, { status: options?.status || 500 })
  const load = (db, user = { id: 'user-1' }) => loadSource('app/api/user/addresses/route.js', {
    supabaseAdmin: db, getUser: async () => user, errorResponse,
    checkoutAdminAreaError: countries.checkoutAdminAreaError, isCheckoutCountry: countries.isCheckoutCountry,
  }, '{ GET, POST, PATCH, DELETE }')

  const route = load(makeDb())
  const list = await route.GET({})
  assert.equal(list.status, 200)
  assert.equal(list.headers.get('cache-control'), 'private, no-store')
  assert.match(list.headers.get('vary'), /Authorization/)

  const denied = await load(makeDb(), null).GET({})
  assert.equal(denied.status, 401)
  assert.equal(denied.headers.get('cache-control'), 'private, no-store')

  const failed = await load(makeDb({ listError: new Error('db down') })).GET({})
  assert.equal(failed.status, 500)
  assert.equal(failed.headers.get('cache-control'), 'private, no-store')

  for (const method of ['PATCH', 'DELETE']) {
    for (const id of ['not-a-uuid', 123, { bad: true }]) {
      const response = await route[method]({ json: async () => ({ id, line1: '1 Street' }) })
      assert.equal(response.status, 400, `${method} ${JSON.stringify(id)}`)
      assert.equal(response.headers.get('cache-control'), 'private, no-store')
    }
  }
  assert.equal(rpcCalls.length, 0, 'invalid ids never reach the RPC')

  const id = '11111111-2222-4333-8444-555555555555'
  const validPatch = await route.PATCH({ json: async () => ({ id, line1: '1 Street' }) })
  assert.equal(validPatch.status, 200)
  assert.equal(rpcCalls[0].name, 'save_user_address')
  assert.equal(rpcCalls[0].args.p_id, id)
  const validDelete = await route.DELETE({ json: async () => ({ id }) })
  assert.equal(validDelete.status, 200)
  assert.equal(rpcCalls[1].name, 'delete_user_address')
})

// ── #140 subscribe suppression + p_source whitelist + preview origin ─────────
function loadSubscribe(options) {
  const state = { rpc: [], prepared: null, sent: [], suppressionLookups: 0, afterTasks: [] }
  const drain = async () => {
    while (state.afterTasks.length) await state.afterTasks.shift()()
  }
  const supabaseAdmin = {
    rpc: async (name, args) => {
      state.rpc.push({ name, args })
      if (name === 'consume_checkout_budget') return { data: { allowed: true, buckets: [] }, error: null }
      if (name === 'prepare_subscription_email') {
        state.prepared = args
        return { data: { id: 'req-1', email: args.p_email, verify_token: 'a'.repeat(64), created_at: '2026-12-16T00:00:00Z' }, error: null }
      }
      throw new Error('unexpected rpc ' + name)
    },
    from: table => {
      if (table === 'email_suppressions') {
        return { select: () => {
          state.suppressionLookups++
          return { eq: () => ({ maybeSingle: async () => ({
            data: options.suppressed ? { email: 'subscriber@example.org' } : null,
            error: options.missingTable ? { code: 'PGRST205' } : null,
          }) }) }
        } }
      }
      if (table === 'subscription_email_requests') return { update: () => ({ eq: async () => ({ error: null }) }) }
      throw new Error('unexpected table ' + table)
    },
  }
  const POST = loadSource('app/api/subscribe/route.js', {
    supabaseAdmin, NextResponse: Response, createHmac: crypto.createHmac, randomBytes: crypto.randomBytes,
    after: task => state.afterTasks.push(task),
    sendEmail: async message => { state.sent.push(message); return { id: 'mock-email' } },
  }, '{ POST }').POST
  return { POST, state, drain }
}

const subscribeRequest = body => ({
  headers: new Headers({ 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.5' }),
  json: async () => body,
})

test('#140 subscribe skips suppressed addresses and tolerates a missing suppression table', async () => {
  const previousKey = process.env.RESEND_API_KEY
  process.env.RESEND_API_KEY = 'test-only'
  try {
    const suppressed = loadSubscribe({ suppressed: true })
    const skipped = await suppressed.POST(subscribeRequest({ email: 'Subscriber@Example.org', source: 'welcome_popup' }))
    assert.equal(skipped.status, 200)
    assert.deepEqual(await skipped.json(), { ok: true })
    assert.equal(suppressed.state.prepared, null)
    assert.equal(suppressed.state.rpc.filter(call => call.name === 'prepare_subscription_email').length, 0)
    assert.equal(suppressed.state.rpc.filter(call => call.name === 'consume_checkout_budget').length, 2)
    assert.equal(suppressed.state.suppressionLookups, 1)
    assert.equal(suppressed.state.sent.length, 0)

    const missing = loadSubscribe({ missingTable: true })
    const allowed = await missing.POST(subscribeRequest({ email: 'subscriber@example.org', source: 'home_newsletter' }))
    assert.equal(allowed.status, 200)
    assert.equal(missing.state.prepared.p_source, 'home_newsletter')
    assert.equal(missing.state.sent.length, 0, 'delivery is deferred to after()')
    await missing.drain()
    assert.equal(missing.state.sent.length, 1)
  } finally {
    if (previousKey === undefined) delete process.env.RESEND_API_KEY
    else process.env.RESEND_API_KEY = previousKey
  }
})

test('#136/#147 subscribe stores only whitelisted sources and #143 uses the configured site origin', async () => {
  const previousKey = process.env.RESEND_API_KEY
  const previousSite = process.env.NEXT_PUBLIC_SITE_URL
  process.env.RESEND_API_KEY = 'test-only'
  process.env.NEXT_PUBLIC_SITE_URL = 'https://preview.example/'
  try {
    const h = loadSubscribe({})
    const maliciousSource = "=cmd|' /C calc'!A0"
    const response = await h.POST(subscribeRequest({ email: 'subscriber@example.org', source: maliciousSource }))
    assert.equal(response.status, 200)
    assert.equal(h.state.prepared.p_source, 'welcome_popup')
    await h.drain()
    assert.equal(h.state.sent.length, 1)
    const html = h.state.sent[0].html
    assert.match(html, /href="https:\/\/preview\.example\/api\/verify-email\?token=a{64}"/)
    assert.match(html, /href="https:\/\/preview\.example"/)
    assert.ok(!html.includes('https://onesilkribbon.com'), 'preview verification mail must not link to production')
    assert.ok(!html.includes('undefined'))
  } finally {
    if (previousKey === undefined) delete process.env.RESEND_API_KEY
    else process.env.RESEND_API_KEY = previousKey
    if (previousSite === undefined) delete process.env.NEXT_PUBLIC_SITE_URL
    else process.env.NEXT_PUBLIC_SITE_URL = previousSite
  }
})

test('#143 verify-email coupon mail and contact auto-reply follow NEXT_PUBLIC_SITE_URL', async () => {
  const previousSite = process.env.NEXT_PUBLIC_SITE_URL
  process.env.NEXT_PUBLIC_SITE_URL = 'https://preview.example/'
  try {
    const sentCoupon = []
    const { sendCouponEmail } = loadSource('app/api/verify-email/route.js', {
      supabaseAdmin: {}, redirect: () => {}, errorResponse: () => Response.json({}, { status: 500 }),
      sendEmail: async message => { sentCoupon.push(message) },
      unsubscribeFooter: () => '',
      prepareUnsubscribeLinks: async () => ({ token: 't'.repeat(64), pageUrl: '', apiUrl: '', headers: {} }),
    }, '{ sendCouponEmail }')
    await sendCouponEmail('subscriber@example.org', 'OSR-K8XM7PR4')
    assert.equal(sentCoupon.length, 1)
    assert.match(sentCoupon[0].html, /href="https:\/\/preview\.example\/collections#osr-promo=OSR-K8XM7PR4"/)
    assert.match(sentCoupon[0].html, /href="https:\/\/preview\.example"/)
    assert.ok(!sentCoupon[0].html.includes('https://onesilkribbon.com'))
    assert.ok(!sentCoupon[0].html.includes('undefined'))

    const sentContact = []
    const { POST: contactPost } = loadSource('app/api/contact/route.js', {
      createHmac: crypto.createHmac,
      supabaseAdmin: { rpc: async () => ({ data: { allowed: true, buckets: [] }, error: null }) },
      escapeHtml: value => String(value),
      sendEmail: async message => { sentContact.push(message) },
    }, '{ POST }')
    const response = await contactPost({
      headers: new Headers({ 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.5' }),
      json: async () => ({ name: 'Buyer', email: 'buyer@example.org', message: 'Hello there' }),
    })
    assert.equal(response.status, 200)
    assert.equal(sentContact.length, 2)
    for (const message of sentContact) {
      assert.ok(!message.html.includes('https://onesilkribbon.com'), message.kind)
      assert.ok(!message.html.includes('undefined'), message.kind)
    }
    const ownerMail = sentContact.find(message => message.kind === 'contact')
    const replyMail = sentContact.find(message => message.kind === 'contact_autoreply')
    assert.match(ownerMail.html, /Sent via preview\.example contact form/)
    assert.match(replyMail.html, /href="https:\/\/preview\.example"/)
  } finally {
    if (previousSite === undefined) delete process.env.NEXT_PUBLIC_SITE_URL
    else process.env.NEXT_PUBLIC_SITE_URL = previousSite
  }
})

// ── #140 Resend/Svix webhook verification and suppression upsert ─────────────
const webhookSecretBytes = Buffer.from('p2-follow-u3-resend-webhook-secret')
const webhookSecret = 'whsec_' + webhookSecretBytes.toString('base64')

function loadWebhook(db) {
  return loadSource('app/api/resend/webhook/route.js', {
    createHmac: crypto.createHmac,
    timingSafeEqual: crypto.timingSafeEqual,
    supabaseAdmin: db,
  }, '{ POST }').POST
}

function makeWebhookDb({ upsertError = null } = {}) {
  const suppressions = []
  const logs = []
  return {
    suppressions, logs,
    from(table) {
      if (table === 'email_suppressions') {
        return { upsert: async (row, options) => {
          suppressions.push({ row, options })
          return { error: upsertError }
        } }
      }
      if (table === 'email_log') {
        return { update: payload => ({ eq: async (column, value) => {
          logs.push({ payload, column, value })
          return { error: null }
        } }) }
      }
      throw new Error('unexpected table ' + table)
    },
  }
}

function signedWebhookRequest(body, {
  id = 'msg_1', timestamp = String(Math.floor(Date.now() / 1000)), signature, secretBytes = webhookSecretBytes,
} = {}) {
  const raw = typeof body === 'string' ? body : JSON.stringify(body)
  const sig = signature ?? crypto.createHmac('sha256', secretBytes).update(`${id}.${timestamp}.${raw}`).digest('base64')
  const headers = {}
  if (id !== null) headers['svix-id'] = id
  if (timestamp !== null) headers['svix-timestamp'] = timestamp
  if (signature !== null) headers['svix-signature'] = signature ?? `v1,${sig}`
  return new Request('https://shop.example.test/api/resend/webhook', { method: 'POST', headers, body: raw })
}

test('#140 Resend webhook verifies Svix signatures and records bounce/complaint suppressions', async t => {
  const previousSecret = process.env.RESEND_WEBHOOK_SECRET
  t.after(() => {
    if (previousSecret === undefined) delete process.env.RESEND_WEBHOOK_SECRET
    else process.env.RESEND_WEBHOOK_SECRET = previousSecret
  })
  process.env.RESEND_WEBHOOK_SECRET = webhookSecret

  let db = makeWebhookDb()
  let POST = loadWebhook(db)
  const bounce = await POST(signedWebhookRequest({
    type: 'email.bounced',
    data: { email_id: 'em_1', to: ['Buyer@Example.COM'] },
  }))
  assert.equal(bounce.status, 200)
  assert.deepEqual(await bounce.json(), { received: true })
  assert.equal(db.suppressions.length, 1)
  assert.deepEqual(db.suppressions[0].row, {
    email: 'buyer@example.com', reason: 'bounced', provider_event_id: 'msg_1',
  })
  assert.deepEqual(db.suppressions[0].options, { onConflict: 'email' })
  assert.ok(db.logs.length <= 1)

  db = makeWebhookDb()
  POST = loadWebhook(db)
  const complaint = await POST(signedWebhookRequest({
    type: 'email.complained',
    data: { email_id: 'em_2', to: ['complainer@example.org'] },
  }, { id: 'msg_2' }))
  assert.equal(complaint.status, 200)
  assert.equal(db.suppressions[0].row.reason, 'complained')
  assert.equal(db.suppressions[0].row.provider_event_id, 'msg_2')

  // Multiple v1 signatures: invalid candidates are ignored, a valid one passes.
  db = makeWebhookDb()
  POST = loadWebhook(db)
  const raw = JSON.stringify({ type: 'email.bounced', data: { to: ['multi@example.org'] } })
  const timestamp = String(Math.floor(Date.now() / 1000))
  const validSig = crypto.createHmac('sha256', webhookSecretBytes).update(`msg_3.${timestamp}.${raw}`).digest('base64')
  const multi = await POST(signedWebhookRequest(raw, { id: 'msg_3', timestamp, signature: `v1,invalid v1,${validSig}` }))
  assert.equal(multi.status, 200)
  assert.equal(db.suppressions[0].row.email, 'multi@example.org')

  // Unknown event types are acknowledged without writes.
  db = makeWebhookDb()
  POST = loadWebhook(db)
  const other = await POST(signedWebhookRequest({ type: 'email.delivered', data: { to: ['buyer@example.org'] } }))
  assert.equal(other.status, 200)
  assert.equal(db.suppressions.length, 0)
})

test('#140 Resend webhook rejects bad signatures/headers, reports missing secret, and tolerates missing table', async t => {
  const previousSecret = process.env.RESEND_WEBHOOK_SECRET
  t.after(() => {
    if (previousSecret === undefined) delete process.env.RESEND_WEBHOOK_SECRET
    else process.env.RESEND_WEBHOOK_SECRET = previousSecret
  })

  delete process.env.RESEND_WEBHOOK_SECRET
  let POST = loadWebhook(makeWebhookDb())
  assert.equal((await POST(signedWebhookRequest({ type: 'email.bounced', data: { to: ['a@example.org'] } }))).status, 503)

  process.env.RESEND_WEBHOOK_SECRET = webhookSecret
  const db = makeWebhookDb()
  POST = loadWebhook(db)
  assert.equal((await POST(signedWebhookRequest(
    { type: 'email.bounced', data: { to: ['a@example.org'] } },
    { secretBytes: Buffer.from('wrong-secret') },
  ))).status, 400)
  assert.equal((await POST(signedWebhookRequest(
    { type: 'email.bounced', data: { to: ['a@example.org'] } },
    { id: null },
  ))).status, 400)
  assert.equal((await POST(signedWebhookRequest(
    { type: 'email.bounced', data: { to: ['a@example.org'] } },
    { timestamp: 'not-a-timestamp' },
  ))).status, 400)
  assert.equal((await POST(signedWebhookRequest(
    { type: 'email.bounced', data: { to: ['a@example.org'] } },
    { signature: 'v1' },
  ))).status, 400)
  assert.equal((await POST(signedWebhookRequest('{not-json'))).status, 400)
  assert.equal(db.suppressions.length, 0)

  process.env.RESEND_WEBHOOK_SECRET = webhookSecret
  const missingTable = makeWebhookDb({ upsertError: { code: 'PGRST205', message: 'missing table' } })
  const ignored = await loadWebhook(missingTable)(signedWebhookRequest({
    type: 'email.bounced', data: { to: ['a@example.org'] },
  }))
  assert.equal(ignored.status, 200)
  assert.equal((await ignored.json()).received, true)

  const failing = makeWebhookDb({ upsertError: { code: 'XX000', message: 'database down' } })
  const originalError = console.error
  console.error = () => {}
  try {
    assert.equal((await loadWebhook(failing)(signedWebhookRequest({
      type: 'email.bounced', data: { to: ['a@example.org'] },
    }))).status, 503)
  } finally {
    console.error = originalError
  }
})

// ── #148/#150 admin middleware uses isAdminUser + secure cookieOptions ───────
test('#148/#150 admin middleware checks isAdminUser and passes Secure cookieOptions', async t => {
  const previousEnv = process.env.NODE_ENV
  process.env.NODE_ENV = 'production'
  t.after(() => {
    if (previousEnv === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = previousEnv
  })
  const source = read('admin/middleware.js')
  assert.match(source, /isAdminUser\(user\)/)
  assert.match(source, /cookieOptions/)
  assert.match(read('app/api/auth/callback/route.js'), /cookieOptions/)
  assert.match(read('app/api/auth/recovery/route.js'), /cookieOptions/)

  let currentUser = { email: 'admin@example.test', email_confirmed_at: null }
  let capturedOptions
  const { adminMiddleware } = loadSource('admin/middleware.js', {
    NextResponse,
    ADMIN_HEADER: 'x-osr-admin-email',
    isAdminUser: user => user?.email === 'admin@example.test' && Boolean(user.email_confirmed_at),
    createServerClient: (_url, _key, options) => {
      capturedOptions = options
      return { auth: { getUser: async () => ({ data: { user: currentUser }, error: null }) } }
    },
  }, '{ adminMiddleware }')
  const request = () => new NextRequest('https://shop.example.test/api/admin/orders', {
    headers: { 'x-osr-admin-email': 'admin@example.test' },
  })
  let response = await adminMiddleware(request())
  assert.equal(response.status, 401)
  assert.equal(capturedOptions.cookieOptions.path, '/')
  assert.equal(capturedOptions.cookieOptions.sameSite, 'lax')
  assert.equal(capturedOptions.cookieOptions.secure, true)

  currentUser = { email: 'admin@example.test', email_confirmed_at: '2026-01-01T00:00:00Z' }
  response = await adminMiddleware(request())
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('x-middleware-request-x-osr-admin-email'), 'admin@example.test')
})

test('#150 auth callback and recovery pass Secure cookieOptions to Supabase', async t => {
  const previousEnv = process.env.NODE_ENV
  process.env.NODE_ENV = 'production'
  t.after(() => {
    if (previousEnv === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = previousEnv
  })
  const publicOrigin = require('../lib/public-origin.js').publicOrigin
  let callbackOptions
  const compile = (source, bindings, names) => new Function(...Object.keys(bindings),
    stripImportsOnly(source) + `;return {${names}}`)(...Object.values(bindings))
  const stripImportsOnly = source => source.replace(/^import .*$/gm, '').replace(/^export /gm, '')
  const callback = compile(read('app/api/auth/callback/route.js'), {
    publicOrigin, NextResponse, safeNextPath: () => '/account',
    claimGuestOrders: async () => {}, ensureUserProfile: async () => {},
    createServerClient: (_url, _key, options) => {
      callbackOptions = options
      return { auth: { exchangeCodeForSession: async () => ({ data: { user: { id: 'u1' } }, error: null }) } }
    },
  }, 'GET').GET
  const callbackResponse = await callback(new NextRequest('https://localhost:3100/api/auth/callback?code=test'))
  assert.equal(callbackResponse.status, 307)
  assert.equal(callbackOptions.cookieOptions.path, '/')
  assert.equal(callbackOptions.cookieOptions.sameSite, 'lax')
  assert.equal(callbackOptions.cookieOptions.secure, true)

  let recoveryOptions
  const recovery = compile(read('app/api/auth/recovery/route.js'), {
    publicOrigin, NextResponse, safeNextPath: (value, fallback) => typeof value === 'string' && value.startsWith('/') ? value : fallback,
    createServerClient: (_url, _key, options) => {
      recoveryOptions = options
      return { auth: { verifyOtp: async () => ({ data: { session: { access_token: 'token' } }, error: null }) } }
    },
  }, 'POST').POST
  const recoveryResponse = await recovery(new NextRequest('https://localhost:3100/api/auth/recovery', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'token_hash=good-token&type=recovery',
  }))
  assert.equal(recoveryResponse.status, 303)
  assert.equal(recoveryOptions.cookieOptions.path, '/')
  assert.equal(recoveryOptions.cookieOptions.sameSite, 'lax')
  assert.equal(recoveryOptions.cookieOptions.secure, true)
})
