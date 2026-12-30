const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHmac } = require('node:crypto')
const { PGlite } = require('@electric-sql/pglite')
const { NextRequest, NextResponse } = require('next/server')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const strip = source => source
  .replace(/^import .*$/gm, '')
  .replace(/^export /gm, '')

function compile(source, bindings, names) {
  return new Function(
    ...Object.keys(bindings),
    strip(source) + `; return {${names}}`
  )(...Object.values(bindings))
}

const clientIp = compile(read('lib/client-ip.js'), {}, 'clientIpKey, trustedClientIp')
const adminHeader = 'x-osr-admin-email'

const verifiedTotpFactor = { id: 'factor-totp-1', factor_type: 'totp', status: 'verified', friendly_name: 'Authenticator' }
const confirmedAdmin = {
  email: 'admin@example.test',
  email_confirmed_at: '2026-01-01T00:00:00Z',
  factors: [],
}

function loadAdminAuth({ env = {}, authFactory, headersValue = {} } = {}) {
  return compile(read('admin/auth.js'), {
    createServerClient: (_url, _key, options) => authFactory
      ? authFactory(options)
      : { auth: { getUser: async () => ({ data: { user: null }, error: null }) } },
    headers: async () => new Headers(headersValue),
    cookies: async () => ({ getAll: () => [], set: () => {} }),
    process: {
      env: {
        ADMIN_EMAILS: 'admin@example.test,admin2@example.test',
        NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
        NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon',
        NODE_ENV: 'production',
        ...env,
      },
    },
  }, 'isAdminUser, isAdminEmail, hasVerifiedMfaFactor, isAdminAccessAllowed, verifyAdmin, ADMIN_HEADER')
}

const adminAuth = loadAdminAuth()

function routeBindings({ rpc, sendEmail = async () => {}, audits = [], authFactory, env = {} }) {
  return {
    createHmac,
    createServerClient: (_url, _key, options) => authFactory(options),
    NextResponse,
    supabaseAdmin: { rpc },
    sharedClientIpKey: clientIp.clientIpKey,
    isAdminUser: adminAuth.isAdminUser,
    isAdminEmail: adminAuth.isAdminEmail,
    hasVerifiedMfaFactor: adminAuth.hasVerifiedMfaFactor,
    recordAdminAction: async (...args) => { audits.push(args) },
    sendEmail,
    process: {
      env: {
        NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
        NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon',
        NODE_ENV: 'production',
        ADMIN_LOGIN_RATE_SALT: 'test-admin-login-salt',
        SUPABASE_SERVICE_KEY: 'test-service-secret',
        ...env,
      },
    },
  }
}

function loadLoginGuard(options) {
  return compile(
    read('admin/lib/login-guard.js'),
    routeBindings(options),
    'MAX_LOGIN_ATTEMPTS, LOGIN_WINDOW_SECONDS, MAX_ADMIN_LOGIN_BODY_BYTES, loginRateKey, checkLoginLockout, recordLoginFailure, clearLoginFailures, authJsonResponse, parseAdminLoginBody, createAdminLoginSupabase'
  )
}

function loadLoginRoute(options) {
  return compile(
    read('app/api/auth/admin-login/route.js'),
    { ...routeBindings(options), ...loadLoginGuard(options) },
    'POST'
  )
}

function loadMfaRoute(options) {
  return compile(
    read('app/api/auth/admin-login/mfa/route.js'),
    { ...routeBindings(options), ...loadLoginGuard(options) },
    'POST'
  )
}

// In-memory mirror of the migration RPCs so route lockout/alert behavior can be
// exercised end-to-end without a real Supabase database.
function makeGuardRpc() {
  const rows = new Map()
  const calls = []
  const rpc = async (name, args) => {
    calls.push({ name, args })
    if (name === 'check_admin_login_lockout') {
      const row = rows.get(args.p_key)
      if (!row) return { data: { locked: false, count: 0, retry_after: 0 }, error: null }
      return {
        data: {
          locked: row.count >= args.p_limit,
          count: row.count,
          retry_after: row.count >= args.p_limit ? 900 : 0,
        },
        error: null,
      }
    }
    if (name === 'record_admin_login_failure') {
      let row = rows.get(args.p_key)
      if (!row) {
        row = { count: 0, alerted: false }
        rows.set(args.p_key, row)
      }
      row.count += 1
      let alert = false
      if (row.count >= args.p_limit && !row.alerted) {
        row.alerted = true
        alert = true
      }
      return {
        data: {
          count: row.count,
          locked: row.count >= args.p_limit,
          alert,
          retry_after: row.count >= args.p_limit ? 900 : 0,
        },
        error: null,
      }
    }
    if (name === 'clear_admin_login_failures') {
      return { data: rows.delete(args.p_key) ? 1 : 0, error: null }
    }
    throw new Error(`unexpected rpc ${name}`)
  }
  return { rpc, rows, calls }
}

function loginRequest(body, { ip = '203.0.113.10', cookie = '' } = {}) {
  const headers = { 'content-type': 'application/json', 'x-forwarded-for': ip }
  if (cookie) headers.cookie = cookie
  return new NextRequest('https://onesilkribbon.com/api/auth/admin-login', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  })
}

function mfaRequest(body, { ip = '203.0.113.10', cookie = 'sb-auth=aal1-cookie' } = {}) {
  const headers = { 'content-type': 'application/json', 'x-forwarded-for': ip }
  if (cookie) headers.cookie = cookie
  return new NextRequest('https://onesilkribbon.com/api/auth/admin-login/mfa', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  })
}

test('admin login guard migration locks per hashed key, dedupes alerts and clears on success', async () => {
  const db = new PGlite()
  try {
    await db.exec('create role anon; create role authenticated; create role service_role;')
    await db.exec(read('supabase/migrations/2026-12-18-admin-login-guard.sql'))
    // Repeatable on environments where it is re-run.
    await db.exec(read('supabase/migrations/2026-12-18-admin-login-guard.sql'))

    const columns = (await db.query(`select column_name from information_schema.columns
      where table_schema='public' and table_name='admin_login_failures'
      order by ordinal_position`)).rows.map(row => row.column_name)
    assert.deepEqual(columns, ['key', 'window_start', 'count', 'alerted', 'alerted_at', 'updated_at'])
    assert.equal(columns.some(column => /email|ip/i.test(column)), false)

    const privileges = (await db.query(`select
      has_table_privilege('anon','public.admin_login_failures','select') as anon_select,
      has_table_privilege('authenticated','public.admin_login_failures','select') as auth_select,
      has_table_privilege('service_role','public.admin_login_failures','select') as service_select,
      has_table_privilege('service_role','public.admin_login_failures','insert') as service_insert,
      has_function_privilege('anon','public.record_admin_login_failure(text,integer,integer)','execute') as anon_fn,
      has_function_privilege('authenticated','public.check_admin_login_lockout(text,integer,integer)','execute') as auth_fn,
      has_function_privilege('service_role','public.record_admin_login_failure(text,integer,integer)','execute') as service_fn
    `)).rows[0]
    assert.deepEqual(privileges, {
      anon_select: false,
      auth_select: false,
      service_select: true,
      service_insert: true,
      anon_fn: false,
      auth_fn: false,
      service_fn: true,
    })

    const call = async (sql, params) => (await db.query(sql, params)).rows[0].result
    const key = 'a'.repeat(32)
    for (let attempt = 1; attempt <= 4; attempt++) {
      const result = await call('select record_admin_login_failure($1) as result', [key])
      assert.deepEqual(result, { count: attempt, locked: false, alert: false, retry_after: 0 })
    }
    assert.deepEqual(await call('select record_admin_login_failure($1) as result', [key]), {
      count: 5,
      locked: true,
      alert: true,
      retry_after: 900,
    })
    assert.deepEqual(await call('select record_admin_login_failure($1) as result', [key]), {
      count: 6,
      locked: true,
      alert: false,
      retry_after: 900,
    })
    const locked = await call('select check_admin_login_lockout($1) as result', [key])
    assert.equal(locked.locked, true)
    assert.equal(locked.retry_after, 900)

    // A different account+IP key is unaffected (no global account lockout).
    const other = await call('select record_admin_login_failure($1) as result', ['b'.repeat(32)])
    assert.deepEqual(other, { count: 1, locked: false, alert: false, retry_after: 0 })

    // Successful login clears the failures for that key.
    assert.equal(await call('select clear_admin_login_failures($1) as result', [key]), 1)
    assert.deepEqual(await call('select check_admin_login_lockout($1) as result', [key]), {
      locked: false,
      count: 0,
      retry_after: 0,
    })

    // A new 15-minute window resets the count and allows a fresh alert once.
    const rollKey = 'c'.repeat(32)
    for (let attempt = 1; attempt <= 5; attempt++) {
      const result = await call('select record_admin_login_failure($1) as result', [rollKey])
      assert.equal(result.alert, attempt === 5)
    }
    await db.query("update public.admin_login_failures set window_start = now() - interval '16 minutes' where key = $1", [rollKey])
    assert.equal((await call('select check_admin_login_lockout($1) as result', [rollKey])).locked, false)
    for (let attempt = 1; attempt <= 5; attempt++) {
      const result = await call('select record_admin_login_failure($1) as result', [rollKey])
      assert.equal(result.count, attempt)
      assert.equal(result.alert, attempt === 5)
    }

    await assert.rejects(
      () => db.query("select record_admin_login_failure('')"),
      /invalid_admin_login_guard/
    )
  } finally {
    await db.close()
  }
})

test('server admin login sets secure session cookies, clears failures and audits auth.login', async () => {
  const guardDb = makeGuardRpc()
  const sent = []
  const audits = []
  let capturedOptions
  const signInCalls = []
  const route = loadLoginRoute({
    rpc: guardDb.rpc,
    sendEmail: async message => { sent.push(message) },
    audits,
    authFactory: options => {
      capturedOptions = options
      return {
        auth: {
          signInWithPassword: async args => {
            signInCalls.push(args)
            options.cookies.setAll([{
              name: 'sb-auth',
              value: 'verified-session',
              options: { path: '/', httpOnly: true },
            }])
            return { data: { user: confirmedAdmin, session: { access_token: 'token' } }, error: null }
          },
        },
      }
    },
  })

  const response = await route.POST(loginRequest({ email: 'Admin@Example.Test', password: 'secret' }, { ip: '203.0.113.9' }))
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { ok: true, redirect: '/admin' })
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.equal(response.cookies.get('sb-auth')?.value, 'verified-session')
  assert.deepEqual(signInCalls, [{ email: 'admin@example.test', password: 'secret' }])
  assert.equal(capturedOptions.cookieOptions.path, '/')
  assert.equal(capturedOptions.cookieOptions.sameSite, 'lax')
  assert.equal(capturedOptions.cookieOptions.secure, true)

  assert.deepEqual(guardDb.calls.map(call => call.name), ['check_admin_login_lockout', 'clear_admin_login_failures'])
  for (const call of guardDb.calls) {
    assert.match(call.args.p_key, /^[0-9a-f]{32}$/)
  }
  assert.doesNotMatch(JSON.stringify(guardDb.calls), /admin@example\.test|203\.0\.113\.9/i)
  assert.equal(audits.length, 1)
  assert.equal(audits[0][0].email, 'admin@example.test')
  assert.equal(audits[0][1], 'auth.login')
  assert.equal(audits[0][2].detail.mfa, false)
  assert.equal(sent.length, 0)
})

test('failed, locked and non-admin logins return one generic error with no cookies, alerts once and logs no PII', async () => {
  const guardDb = makeGuardRpc()
  const sent = []
  const audits = []
  let nextResult = { error: { message: 'Invalid login credentials' } }
  let signInCalls = 0
  const route = loadLoginRoute({
    rpc: guardDb.rpc,
    sendEmail: async message => { sent.push(message) },
    audits,
    authFactory: options => ({
      auth: {
        signInWithPassword: async () => {
          signInCalls++
          if (nextResult.cookies) options.cookies.setAll(nextResult.cookies)
          return nextResult
        },
      },
    }),
  })

  const lines = []
  const originalError = console.error
  const originalWarn = console.warn
  console.error = (...args) => lines.push(args.join(' '))
  console.warn = (...args) => lines.push(args.join(' '))
  try {
    const failures = []
    for (let attempt = 1; attempt <= 5; attempt++) {
      const response = await route.POST(loginRequest({ email: 'admin@example.test', password: 'wrong' }, { ip: '198.51.100.7' }))
      failures.push({ status: response.status, body: await response.json() })
      assert.equal(response.headers.get('set-cookie'), null)
    }
    assert.ok(failures.every(result => result.status === 401 && result.body.error === 'invalid_credentials'))
    assert.equal(signInCalls, 5)
    assert.equal(sent.length, 1)
    assert.equal(sent[0].to, 'song@onesilkribbon.com')
    assert.equal(sent[0].kind, 'admin_login_alert')
    assert.doesNotMatch(`${sent[0].subject}\n${sent[0].html}`, /admin@example\.test|198\.51\.100\.7/)

    // Sixth attempt is locked locally: Supabase is not called and no extra alert is sent.
    const locked = await route.POST(loginRequest({ email: 'admin@example.test', password: 'wrong' }, { ip: '198.51.100.7' }))
    assert.equal(locked.status, 401)
    assert.deepEqual(await locked.json(), { error: 'invalid_credentials' })
    assert.equal(signInCalls, 5)
    assert.equal(sent.length, 1)

    // Same account from another IP is not globally locked.
    nextResult = {
      data: { user: confirmedAdmin, session: { access_token: 'ok' } },
      error: null,
      cookies: [{ name: 'sb-auth', value: 'other-ip-session', options: { path: '/' } }],
    }
    const otherIp = await route.POST(loginRequest({ email: 'admin@example.test', password: 'right' }, { ip: '198.51.100.8' }))
    assert.equal(otherIp.status, 200)
    assert.equal(otherIp.cookies.get('sb-auth')?.value, 'other-ip-session')

    // Non-admin with valid credentials must not receive session cookies.
    nextResult = {
      data: {
        user: { email: 'buyer@example.test', email_confirmed_at: '2026-01-01T00:00:00Z', factors: [] },
        session: { access_token: 'buyer-token' },
      },
      error: null,
      cookies: [{ name: 'sb-auth', value: 'buyer-session', options: { path: '/' } }],
    }
    const nonAdmin = await route.POST(loginRequest({ email: 'buyer@example.test', password: 'valid' }, { ip: '198.51.100.8' }))
    assert.equal(nonAdmin.status, 401)
    assert.deepEqual(await nonAdmin.json(), { error: 'invalid_credentials' })
    assert.equal(nonAdmin.headers.get('set-cookie'), null)

    // Admin email without a confirmed email is also denied without cookies.
    nextResult = {
      data: {
        user: { email: 'admin@example.test', email_confirmed_at: null, factors: [] },
        session: { access_token: 'unconfirmed-token' },
      },
      error: null,
      cookies: [{ name: 'sb-auth', value: 'unconfirmed-session', options: { path: '/' } }],
    }
    const unconfirmed = await route.POST(loginRequest({ email: 'admin@example.test', password: 'valid' }, { ip: '198.51.100.9' }))
    assert.equal(unconfirmed.status, 401)
    assert.equal(unconfirmed.headers.get('set-cookie'), null)

    assert.doesNotMatch(JSON.stringify(guardDb.calls), /admin@example\.test|buyer@example\.test|198\.51\.100\.|203\.0\.113\./i)
    assert.ok(lines.every(line => !/admin@example\.test|buyer@example\.test|198\.51\.100\./i.test(line)))
    assert.equal(audits.filter(audit => audit[1] === 'auth.login').length, 1)
  } finally {
    console.error = originalError
    console.warn = originalWarn
  }
})

test('admin login still fails open when the guard migration is not yet applied', async () => {
  const audits = []
  const route = loadLoginRoute({
    rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'missing function' } }),
    sendEmail: async () => { throw new Error('must not send') },
    audits,
    authFactory: options => ({
      auth: {
        signInWithPassword: async () => {
          options.cookies.setAll([{ name: 'sb-auth', value: 'session', options: { path: '/' } }])
          return { data: { user: confirmedAdmin, session: { access_token: 'token' } }, error: null }
        },
      },
    }),
  })
  const lines = []
  const originalError = console.error
  console.error = (...args) => lines.push(args.join(' '))
  try {
    const response = await route.POST(loginRequest({ email: 'admin@example.test', password: 'secret' }))
    assert.equal(response.status, 200)
    assert.equal(response.cookies.get('sb-auth')?.value, 'session')
    assert.equal(audits.length, 1)
    assert.ok(lines.every(line => !/@|203\.0\.113/.test(line)))
  } finally {
    console.error = originalError
  }
})

test('MFA-enabled admin must complete TOTP verification before admin access is granted', async () => {
  const guardDb = makeGuardRpc()
  const sent = []
  const audits = []
  const adminWithFactor = { ...confirmedAdmin, factors: [verifiedTotpFactor] }

  const passwordRoute = loadLoginRoute({
    rpc: guardDb.rpc,
    sendEmail: async message => { sent.push(message) },
    audits,
    authFactory: options => ({
      auth: {
        signInWithPassword: async () => {
          options.cookies.setAll([{ name: 'sb-auth', value: 'aal1-cookie', options: { path: '/', httpOnly: true } }])
          return { data: { user: adminWithFactor, session: { access_token: 'aal1-token' } }, error: null }
        },
      },
    }),
  })
  const passwordResponse = await passwordRoute.POST(loginRequest({ email: 'admin@example.test', password: 'secret' }, { ip: '203.0.113.30' }))
  assert.equal(passwordResponse.status, 200)
  assert.deepEqual(await passwordResponse.json(), { mfaRequired: true, factorId: 'factor-totp-1' })
  assert.equal(passwordResponse.cookies.get('sb-auth')?.value, 'aal1-cookie')
  assert.equal(audits.length, 0, 'auth.login is not audited before AAL2')
  assert.equal(guardDb.calls.some(call => call.name === 'clear_admin_login_failures'), false)
  assert.equal(sent.length, 0)

  const mfaCalls = []
  let currentLevel = 'aal1'
  let verifySucceeds = true
  const mfaRoute = loadMfaRoute({
    rpc: guardDb.rpc,
    sendEmail: async message => { sent.push(message) },
    audits,
    authFactory: options => ({
      auth: {
        getUser: async () => ({ data: { user: adminWithFactor }, error: null }),
        mfa: {
          challenge: async args => {
            mfaCalls.push(['challenge', args])
            return { data: { id: 'challenge-1', type: 'totp', expires_at: 9999999999 }, error: null }
          },
          verify: async args => {
            mfaCalls.push(['verify', args])
            if (!verifySucceeds) return { data: null, error: { message: 'Invalid TOTP code' } }
            currentLevel = 'aal2'
            options.cookies.setAll([{ name: 'sb-auth', value: 'aal2-cookie', options: { path: '/', httpOnly: true } }])
            return { data: { access_token: 'aal2-token', user: adminWithFactor }, error: null }
          },
          getAuthenticatorAssuranceLevel: async () => ({
            data: { currentLevel, nextLevel: 'aal2' },
            error: null,
          }),
        },
      },
    }),
  })

  const verified = await mfaRoute.POST(mfaRequest({ factorId: 'factor-totp-1', code: '123456' }, { ip: '203.0.113.30' }))
  assert.equal(verified.status, 200)
  assert.deepEqual(await verified.json(), { ok: true, redirect: '/admin' })
  assert.equal(verified.cookies.get('sb-auth')?.value, 'aal2-cookie')
  assert.deepEqual(mfaCalls, [
    ['challenge', { factorId: 'factor-totp-1' }],
    ['verify', { factorId: 'factor-totp-1', challengeId: 'challenge-1', code: '123456' }],
  ])
  assert.equal(audits.length, 1)
  assert.equal(audits[0][1], 'auth.login')
  assert.equal(audits[0][2].detail.mfa, true)
  assert.equal(guardDb.calls.some(call => call.name === 'clear_admin_login_failures'), true)

  // Wrong code records a failure, audits nothing and does not return AAL2 cookies.
  verifySucceeds = false
  currentLevel = 'aal1'
  const rejected = await mfaRoute.POST(mfaRequest({ factorId: 'factor-totp-1', code: '000000' }, { ip: '203.0.113.30' }))
  assert.equal(rejected.status, 401)
  assert.deepEqual(await rejected.json(), { error: 'invalid_mfa_code' })
  assert.equal(rejected.headers.get('set-cookie'), null)
  assert.equal(audits.length, 1)
  assert.ok(guardDb.calls.some(call => call.name === 'record_admin_login_failure'))

  // Non-admin session cannot use the MFA completion route.
  verifySucceeds = true
  const nonAdminCalls = []
  const nonAdminMfaRoute = loadMfaRoute({
    rpc: guardDb.rpc,
    sendEmail: async message => { sent.push(message) },
    audits,
    authFactory: () => ({
      auth: {
        getUser: async () => ({
          data: { user: { email: 'buyer@example.test', email_confirmed_at: '2026-01-01T00:00:00Z', factors: [verifiedTotpFactor] } },
          error: null,
        }),
        mfa: {
          challenge: async args => { nonAdminCalls.push(['challenge', args]); return { data: { id: 'x' }, error: null } },
          verify: async args => { nonAdminCalls.push(['verify', args]); return { data: {}, error: null } },
        },
      },
    }),
  })
  const buyer = await nonAdminMfaRoute.POST(mfaRequest({ factorId: 'factor-totp-1', code: '123456' }))
  assert.equal(buyer.status, 401)
  assert.equal(buyer.headers.get('set-cookie'), null)
  assert.deepEqual(nonAdminCalls, [])

  // A locked key does not even start a challenge.
  const lockedRowCalls = []
  let challengeStarted = false
  const lockedRoute = loadMfaRoute({
    rpc: async name => {
      lockedRowCalls.push(name)
      if (name === 'check_admin_login_lockout') return { data: { locked: true, count: 5, retry_after: 900 }, error: null }
      throw new Error(`unexpected rpc ${name}`)
    },
    sendEmail: async message => { sent.push(message) },
    audits,
    authFactory: () => ({
      auth: {
        getUser: async () => ({ data: { user: adminWithFactor }, error: null }),
        mfa: {
          challenge: async () => { challengeStarted = true; return { data: { id: 'x' }, error: null } },
          verify: async () => ({ data: {}, error: null }),
        },
      },
    }),
  })
  const lockedResponse = await lockedRoute.POST(mfaRequest({ factorId: 'factor-totp-1', code: '123456' }))
  assert.equal(lockedResponse.status, 401)
  assert.equal(challengeStarted, false)
  assert.deepEqual(lockedRowCalls, ['check_admin_login_lockout'])
})

test('admin auth and middleware require AAL2 only when the account has a verified MFA factor', async () => {
  const level = (currentLevel, nextLevel) => ({ data: { currentLevel, nextLevel }, error: null })
  const supabaseWith = levelData => ({
    auth: { mfa: { getAuthenticatorAssuranceLevel: async () => levelData } },
  })
  const adminWithFactor = { ...confirmedAdmin, factors: [verifiedTotpFactor] }

  assert.equal(adminAuth.hasVerifiedMfaFactor(confirmedAdmin), false)
  assert.equal(adminAuth.hasVerifiedMfaFactor(adminWithFactor), true)
  assert.equal(adminAuth.hasVerifiedMfaFactor({ ...confirmedAdmin, factors: [{ ...verifiedTotpFactor, status: 'unverified' }] }), false)

  assert.equal(await adminAuth.isAdminAccessAllowed(supabaseWith(level('aal1', 'aal1')), confirmedAdmin), true)
  assert.equal(await adminAuth.isAdminAccessAllowed(supabaseWith(level('aal1', 'aal2')), adminWithFactor), false)
  assert.equal(await adminAuth.isAdminAccessAllowed(supabaseWith(level('aal2', 'aal2')), adminWithFactor), true)
  assert.equal(await adminAuth.isAdminAccessAllowed(supabaseWith(level('aal1', 'aal2')), confirmedAdmin), false)
  assert.equal(await adminAuth.isAdminAccessAllowed(supabaseWith({ data: null, error: { message: 'unavailable' } }), confirmedAdmin), false)
  assert.equal(await adminAuth.isAdminAccessAllowed(supabaseWith(level('aal1', 'aal1')), { email: 'buyer@example.test', email_confirmed_at: '2026-01-01T00:00:00Z' }), false)
  // Legacy/mock clients without the MFA API keep working for accounts without verified factors.
  assert.equal(await adminAuth.isAdminAccessAllowed({ auth: {} }, confirmedAdmin), true)
  assert.equal(await adminAuth.isAdminAccessAllowed({ auth: {} }, adminWithFactor), false)

  const slowDenied = loadAdminAuth({
    authFactory: () => ({
      auth: {
        getUser: async () => ({ data: { user: adminWithFactor }, error: null }),
        mfa: { getAuthenticatorAssuranceLevel: async () => level('aal1', 'aal2') },
      },
    }),
  })
  assert.equal(await slowDenied.verifyAdmin(), null)

  const slowAllowed = loadAdminAuth({
    authFactory: () => ({
      auth: {
        getUser: async () => ({ data: { user: adminWithFactor }, error: null }),
        mfa: { getAuthenticatorAssuranceLevel: async () => level('aal2', 'aal2') },
      },
    }),
  })
  assert.equal((await slowAllowed.verifyAdmin()).email, 'admin@example.test')

  const slowNoMfa = loadAdminAuth({
    authFactory: () => ({
      auth: {
        getUser: async () => ({ data: { user: confirmedAdmin }, error: null }),
        mfa: { getAuthenticatorAssuranceLevel: async () => level('aal1', 'aal1') },
      },
    }),
  })
  assert.equal((await slowNoMfa.verifyAdmin()).email, 'admin@example.test')

  function middlewareHarness(user, levelData) {
    let calls = 0
    const { adminMiddleware } = compile(read('admin/middleware.js'), {
      NextResponse,
      ADMIN_HEADER: adminHeader,
      isAdminEmail: adminAuth.isAdminEmail,
      isAdminUser: adminAuth.isAdminUser,
      isAdminAccessAllowed: adminAuth.isAdminAccessAllowed,
      createServerClient: (_url, _key, options) => ({
        auth: {
          getUser: async () => { calls++; return { data: { user }, error: null } },
          ...(levelData ? { mfa: { getAuthenticatorAssuranceLevel: async () => levelData } } : {}),
        },
      }),
    }, 'adminMiddleware')
    const run = pathname => adminMiddleware(new NextRequest(`https://onesilkribbon.com${pathname}`, {
      headers: { [adminHeader]: 'admin@example.test' },
    }))
    return { run, calls: () => calls }
  }

  const withoutMfa = middlewareHarness(confirmedAdmin, level('aal1', 'aal1'))
  const allowedApi = await withoutMfa.run('/api/admin/products')
  assert.equal(allowedApi.status, 200)
  assert.equal(allowedApi.headers.get(`x-middleware-request-${adminHeader}`), 'admin@example.test')
  assert.equal(withoutMfa.calls(), 1)

  const aal1 = middlewareHarness(adminWithFactor, level('aal1', 'aal2'))
  const deniedApi = await aal1.run('/api/admin/products')
  assert.equal(deniedApi.status, 401)
  assert.deepEqual(await deniedApi.json(), { error: 'Unauthorized' })
  assert.equal(deniedApi.headers.has(`x-middleware-request-${adminHeader}`), false)
  const deniedPage = await aal1.run('/admin/products')
  assert.equal(deniedPage.status, 307)
  assert.equal(deniedPage.headers.get('location'), 'https://onesilkribbon.com/admin-login?error=forbidden')

  const aal2 = middlewareHarness(adminWithFactor, level('aal2', 'aal2'))
  const allowedAal2 = await aal2.run('/api/admin/products')
  assert.equal(allowedAal2.status, 200)
  assert.equal(allowedAal2.headers.get(`x-middleware-request-${adminHeader}`), 'admin@example.test')

  // Legacy middleware test harness without MFA API still authorizes accounts without factors.
  const legacy = middlewareHarness(confirmedAdmin, null)
  assert.equal((await legacy.run('/api/admin/products')).status, 200)
})

test('admin login page uses server auth routes, preserves errors/loading and adds MFA code step', () => {
  const source = read('app/admin-login/page.jsx')
  assert.doesNotMatch(source, /createSupabaseBrowserClient|supabase-browser|signInWithPassword/)
  assert.match(source, /fetch\('\/api\/auth\/admin-login'/)
  assert.match(source, /fetch\('\/api\/auth\/admin-login\/mfa'/)
  assert.match(source, /method: 'POST'/)
  assert.match(source, /JSON\.stringify\(\{ email, password \}\)/)
  assert.match(source, /JSON\.stringify\(\{ factorId, code: trimmed \}\)/)
  assert.match(source, /router\.push\('\/admin'\)/)
  assert.match(source, /router\.refresh\(\)/)
  assert.match(source, /errorParam === 'forbidden' \? '此账号无管理员权限' : ''/)
  assert.match(source, /const GENERIC_LOGIN_ERROR = '邮箱或密码错误'/)
  assert.match(source, /setError\(GENERIC_LOGIN_ERROR\)/)
  assert.match(source, /mfaRequired/)
  assert.match(source, /autoComplete="one-time-code"/)
  assert.match(source, /loading \? '登录中…' : '登录'/)
  assert.match(source, /loading \? '验证中…' : '验证并登录'/)
  assert.match(source, /disabled=\{loading\}/)
  assert.match(source, /aria-busy=\{loading \|\| undefined\}/)
  assert.doesNotMatch(source, /无此账号|账号不存在|邮箱未注册|user not found/i)
})
