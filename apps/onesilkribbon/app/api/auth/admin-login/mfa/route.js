import { createHmac } from 'node:crypto'
import { createServerClient } from '@supabase/ssr'
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { clientIpKey as sharedClientIpKey } from '@/lib/client-ip'
import { isAdminUser } from '@/admin/auth'
import { recordAdminAction } from '@/admin/lib/audit'
import { sendEmail } from '@/lib/email'

const MAX_LOGIN_ATTEMPTS = 5
const LOGIN_WINDOW_SECONDS = 15 * 60
const MAX_ADMIN_LOGIN_BODY_BYTES = 8 * 1024
const OWNER_ALERT_EMAIL = 'song@onesilkribbon.com'

// Keep this key derivation identical to ../route.js so password and MFA steps
// share one failure bucket per email+IP. Stores/compares only a salted hash.
function loginRateKey(request, email) {
  const ip = typeof sharedClientIpKey === 'function' ? sharedClientIpKey(request) : 'unknown'
  const secret = process.env.ADMIN_LOGIN_RATE_SALT || process.env.SUPABASE_SERVICE_KEY || 'osr-admin-login-rate'
  return createHmac('sha256', secret)
    .update(`admin-login|${String(email || '').trim().toLowerCase()}|${ip}`)
    .digest('hex')
    .slice(0, 32)
}

async function checkLoginLockout(key) {
  try {
    const { data, error } = await supabaseAdmin.rpc('check_admin_login_lockout', {
      p_key: key,
      p_limit: MAX_LOGIN_ATTEMPTS,
      p_window_seconds: LOGIN_WINDOW_SECONDS,
    })
    if (error) {
      console.error('[auth/admin-login] lockout check unavailable:', error.code || 'error')
      return { locked: false, retryAfter: 0 }
    }
    return { locked: data?.locked === true, retryAfter: Number(data?.retry_after) || 0 }
  } catch {
    console.error('[auth/admin-login] lockout check failed')
    return { locked: false, retryAfter: 0 }
  }
}

async function sendLoginAlert(data) {
  try {
    const count = Math.max(0, Number.parseInt(data?.count, 10) || 0)
    if (typeof sendEmail !== 'function') return
    await sendEmail({
      to: OWNER_ALERT_EMAIL,
      subject: 'Admin login alert — repeated failed attempts',
      kind: 'admin_login_alert',
      html: `<div style="font-family:Georgia,serif;color:#1C1714;line-height:1.7;">
        <h2 style="font-size:16px;font-weight:400;">Admin login alert</h2>
        <p>${count} failed admin login attempts were recorded within 15 minutes for one account and IP combination. Further attempts from that combination are temporarily blocked.</p>
        <p>The failure record stores only a one-way hash; no email address or IP address is included in this alert.</p>
      </div>`,
    })
  } catch {
    console.error('[auth/admin-login] alert email failed')
  }
}

async function recordLoginFailure(key) {
  try {
    const { data, error } = await supabaseAdmin.rpc('record_admin_login_failure', {
      p_key: key,
      p_limit: MAX_LOGIN_ATTEMPTS,
      p_window_seconds: LOGIN_WINDOW_SECONDS,
    })
    if (error) {
      console.error('[auth/admin-login] failure counter unavailable:', error.code || 'error')
      return { count: 0, locked: false, alert: false }
    }
    if (data?.alert === true) await sendLoginAlert(data)
    return {
      count: Number(data?.count) || 0,
      locked: data?.locked === true,
      alert: data?.alert === true,
    }
  } catch {
    console.error('[auth/admin-login] failure counter failed')
    return { count: 0, locked: false, alert: false }
  }
}

async function clearLoginFailures(key) {
  try {
    const { error } = await supabaseAdmin.rpc('clear_admin_login_failures', { p_key: key })
    if (error) console.error('[auth/admin-login] failure reset unavailable:', error.code || 'error')
  } catch {
    console.error('[auth/admin-login] failure reset failed')
  }
}

function authJsonResponse(body, status = 200, cookies = []) {
  const response = NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
  cookies.forEach(({ name, value, options }) => { if (response.cookies?.set) response.cookies.set(name, value, options) })
  return response
}

// Minimal TOTP MFA completion step for admin login. Reads the AAL1 session
// cookie issued by the password step, challenges/verifies the verified TOTP
// factor server-side so @supabase/ssr writes the upgraded AAL2 session cookie,
// then records auth.login and clears the failure counter.
export async function POST(request) {
  const contentLength = Number(request?.headers?.get?.('content-length'))
  if (Number.isFinite(contentLength) && contentLength > MAX_ADMIN_LOGIN_BODY_BYTES) {
    return authJsonResponse({ error: 'invalid_request' }, 413)
  }

  let body
  try {
    body = await request.json()
  } catch {
    return authJsonResponse({ error: 'invalid_request' }, 400)
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return authJsonResponse({ error: 'invalid_request' }, 400)
  }

  const factorId = typeof body.factorId === 'string' ? body.factorId.trim() : ''
  const code = typeof body.code === 'string' ? body.code.trim() : ''
  if (!factorId || factorId.length > 100 || !/^\d{6}$/.test(code)) {
    return authJsonResponse({ error: 'invalid_request' }, 400)
  }

  let pendingCookies = []
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      cookieOptions: {
        path: '/',
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
      },
      cookies: {
        getAll() { return request.cookies?.getAll ? request.cookies.getAll() : [] },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => { if (request.cookies?.set) request.cookies.set(name, value) })
          pendingCookies = cookiesToSet
        },
      },
    }
  )

  const invalidMfa = () => authJsonResponse({ error: 'invalid_mfa_code' }, 401)

  let user = null
  try {
    const { data, error } = await supabase.auth.getUser()
    if (error || !data?.user) return invalidMfa()
    user = data.user
  } catch {
    return invalidMfa()
  }
  if (typeof isAdminUser !== 'function' || !isAdminUser(user)) return invalidMfa()

  const key = loginRateKey(request, user.email)
  const lockout = await checkLoginLockout(key)
  if (lockout?.locked) return invalidMfa()

  const mfa = supabase?.auth?.mfa
  if (!mfa || typeof mfa.challenge !== 'function' || typeof mfa.verify !== 'function') {
    await recordLoginFailure(key)
    return invalidMfa()
  }

  let factors = Array.isArray(user.factors) ? user.factors : []
  if (typeof mfa.listFactors === 'function') {
    try {
      const { data, error } = await mfa.listFactors()
      if (error) throw error
      if (Array.isArray(data?.all)) factors = data.all
    } catch {
      await recordLoginFailure(key)
      return invalidMfa()
    }
  }
  if (factors.length) {
    const knownFactor = factors.some(factor =>
      factor && factor.id === factorId && factor.status === 'verified'
      && (!factor.factor_type || factor.factor_type === 'totp'))
    if (!knownFactor) {
      await recordLoginFailure(key)
      return invalidMfa()
    }
  }

  let challengeId = null
  try {
    const { data, error } = await mfa.challenge({ factorId })
    if (error || !data?.id) {
      await recordLoginFailure(key)
      return invalidMfa()
    }
    challengeId = data.id
  } catch {
    await recordLoginFailure(key)
    return invalidMfa()
  }

  try {
    const { data, error } = await mfa.verify({ factorId, challengeId, code })
    if (error || !data) {
      await recordLoginFailure(key)
      return invalidMfa()
    }
  } catch {
    await recordLoginFailure(key)
    return invalidMfa()
  }

  if (typeof mfa.getAuthenticatorAssuranceLevel === 'function') {
    try {
      const { data: level, error: levelError } = await mfa.getAuthenticatorAssuranceLevel()
      if (levelError || level?.currentLevel !== 'aal2') {
        await recordLoginFailure(key)
        return invalidMfa()
      }
    } catch {
      await recordLoginFailure(key)
      return invalidMfa()
    }
  }

  await clearLoginFailures(key)
  if (typeof recordAdminAction === 'function') {
    await recordAdminAction(user, 'auth.login', { detail: { method: 'password', mfa: true } })
  }
  return authJsonResponse({ ok: true, redirect: '/admin' }, 200, pendingCookies)
}
