import { createHmac } from 'node:crypto'
import { createServerClient } from '@supabase/ssr'
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { clientIpKey as sharedClientIpKey } from '@/lib/client-ip'
import { isAdminUser, isAdminEmail, hasVerifiedMfaFactor } from '@/admin/auth'
import { recordAdminAction } from '@/admin/lib/audit'
import { sendEmail } from '@/lib/email'

const MAX_LOGIN_ATTEMPTS = 5
const LOGIN_WINDOW_SECONDS = 15 * 60
const MAX_ADMIN_LOGIN_BODY_BYTES = 8 * 1024
const GENERIC_LOGIN_ERROR = 'invalid_credentials'
const OWNER_ALERT_EMAIL = 'song@onesilkribbon.com'

// Key stored in admin_login_failures: salted hash of normalized email + client
// IP. The SQL row's window_start enforces the 15-minute window across UTC
// midnight; plaintext email/IP never leave this function or reach the DB.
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

function genericLoginFailureResponse() {
  return authJsonResponse({ error: GENERIC_LOGIN_ERROR }, 401)
}

function hasVerifiedFactor(user) {
  if (typeof hasVerifiedMfaFactor === 'function') return hasVerifiedMfaFactor(user)
  return Array.isArray(user?.factors)
    && user.factors.some(factor => Boolean(factor) && factor.status === 'verified')
}

// Server-side admin password login. Supabase session cookies are only attached
// to the response once the identity is a confirmed admin (isAdminUser). Non-admin
// sign-ins and failed/locked attempts always return the same generic 401 and no
// session cookies. If the admin account has a verified MFA factor, the password
// step returns mfaRequired with the AAL1 session cookie so the client can finish
// /api/auth/admin-login/mfa; middleware/auth reject AAL1 admin access until then.
//
// Supabase setup for MFA: enable TOTP under Auth → Multi-Factor Authentication,
// then enroll/verify a TOTP factor for the admin account (user.factors contains
// a verified totp factor). Accounts without a verified factor stay password-only.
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

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
  const password = typeof body.password === 'string' ? body.password : ''
  if (!email || !password || email.length > 254 || password.length > 1024) {
    return authJsonResponse({ error: 'invalid_request' }, 400)
  }

  // Only attempts against configured admin emails are stored and alerted;
  // arbitrary addresses still get the same generic response but cannot amplify
  // owner alert mail or fill the failure table.
  const trackFailure = typeof isAdminEmail !== 'function' || isAdminEmail(email)
  const key = loginRateKey(request, email)
  if (trackFailure) {
    const lockout = await checkLoginLockout(key)
    if (lockout?.locked) return genericLoginFailureResponse()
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

  let user = null
  try {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password })
    if (error || !data?.user || !data?.session) {
      if (trackFailure) await recordLoginFailure(key)
      return genericLoginFailureResponse()
    }
    user = data.user
  } catch {
    if (trackFailure) await recordLoginFailure(key)
    return genericLoginFailureResponse()
  }

  if (typeof isAdminUser !== 'function' || !isAdminUser(user)) {
    // Drop the Supabase cookies collected during signInWithPassword: a valid
    // non-admin (or unconfirmed) sign-in must not create a browser session here.
    if (trackFailure) await recordLoginFailure(key)
    return genericLoginFailureResponse()
  }

  let mfaAccount = hasVerifiedFactor(user)
  const mfa = supabase?.auth?.mfa
  if (!mfaAccount && mfa && typeof mfa.listFactors === 'function') {
    try {
      const { data, error } = await mfa.listFactors()
      if (error) throw error
      const all = Array.isArray(data?.all) ? data.all : []
      mfaAccount = all.some(factor => Boolean(factor) && factor.status === 'verified')
      user = { ...user, factors: all }
    } catch {
      console.error('[auth/admin-login] mfa factor lookup failed')
      await recordLoginFailure(key)
      return genericLoginFailureResponse()
    }
  }

  if (mfaAccount) {
    const factors = Array.isArray(user.factors) ? user.factors : []
    const totp = factors.find(factor => factor && factor.status === 'verified' && (!factor.factor_type || factor.factor_type === 'totp'))
    const factorId = totp?.id ? String(totp.id) : ''
    if (!factorId) {
      // Verified factor exists but is not a TOTP factor we can challenge here.
      await recordLoginFailure(key)
      return genericLoginFailureResponse()
    }
    return authJsonResponse({ mfaRequired: true, factorId }, 200, pendingCookies)
  }

  await clearLoginFailures(key)
  if (typeof recordAdminAction === 'function') {
    await recordAdminAction(user, 'auth.login', { detail: { method: 'password', mfa: false } })
  }
  return authJsonResponse({ ok: true, redirect: '/admin' }, 200, pendingCookies)
}
