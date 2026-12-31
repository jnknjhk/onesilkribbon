import { createHmac } from 'node:crypto'
import { createServerClient } from '@supabase/ssr'
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { clientIpKey as sharedClientIpKey } from '@/lib/client-ip'
import { sendEmail } from '@/lib/email'

export const MAX_LOGIN_ATTEMPTS = 5
export const MAX_IP_LOGIN_ATTEMPTS = 20
export const MAX_ACCOUNT_MFA_ATTEMPTS = 15
export const LOGIN_WINDOW_SECONDS = 15 * 60
export const MAX_ADMIN_LOGIN_BODY_BYTES = 8 * 1024
const OWNER_ALERT_EMAIL = 'song@onesilkribbon.com'
const GLOBAL_ALERT_COOLDOWN_MS = 30 * 60 * 1000
let lastGlobalAlertAt = 0

function rateSecret() {
  return process.env.ADMIN_LOGIN_RATE_SALT || process.env.SUPABASE_SERVICE_KEY || 'osr-admin-login-rate'
}

// Key stored in admin_login_failures: salted hash of normalized email + client
// IP. Shared by password and MFA steps so both share one failure bucket per
// email+IP; plaintext email/IP never leave this function or reach the DB.
export function loginRateKey(request, email) {
  const ip = typeof sharedClientIpKey === 'function' ? sharedClientIpKey(request) : 'unknown'
  return createHmac('sha256', rateSecret())
    .update(`admin-login|${String(email || '').trim().toLowerCase()}|${ip}`)
    .digest('hex')
    .slice(0, 32)
}

export function loginIpRateKey(request) {
  const ip = typeof sharedClientIpKey === 'function' ? sharedClientIpKey(request) : 'unknown'
  return createHmac('sha256', rateSecret())
    .update(`admin-login-ip|${ip}`)
    .digest('hex')
    .slice(0, 32)
}

export function loginAccountRateKey(email, scope = 'mfa') {
  return createHmac('sha256', rateSecret())
    .update(`admin-login-${scope}|${String(email || '').trim().toLowerCase()}`)
    .digest('hex')
    .slice(0, 32)
}

export async function checkLoginLockout(key, limit = MAX_LOGIN_ATTEMPTS) {
  try {
    const { data, error } = await supabaseAdmin.rpc('check_admin_login_lockout', {
      p_key: key,
      p_limit: limit,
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
    const now = Date.now()
    if (now - lastGlobalAlertAt < GLOBAL_ALERT_COOLDOWN_MS) return
    lastGlobalAlertAt = now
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

export async function recordLoginFailure(key, { limit = MAX_LOGIN_ATTEMPTS, alert = true } = {}) {
  try {
    const { data, error } = await supabaseAdmin.rpc('record_admin_login_failure', {
      p_key: key,
      p_limit: limit,
      p_window_seconds: LOGIN_WINDOW_SECONDS,
    })
    if (error) {
      console.error('[auth/admin-login] failure counter unavailable:', error.code || 'error')
      return { count: 0, locked: false, alert: false }
    }
    if (alert && data?.alert === true) await sendLoginAlert(data)
    return {
      count: Number(data?.count) || 0,
      locked: data?.locked === true,
      alert: Boolean(alert && data?.alert === true),
    }
  } catch {
    console.error('[auth/admin-login] failure counter failed')
    return { count: 0, locked: false, alert: false }
  }
}

export async function clearLoginFailures(key) {
  try {
    const { error } = await supabaseAdmin.rpc('clear_admin_login_failures', { p_key: key })
    if (error) console.error('[auth/admin-login] failure reset unavailable:', error.code || 'error')
  } catch {
    console.error('[auth/admin-login] failure reset failed')
  }
}

export function authJsonResponse(body, status = 200, cookies = []) {
  const response = NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
  cookies.forEach(({ name, value, options }) => { if (response.cookies?.set) response.cookies.set(name, value, options) })
  return response
}

export async function parseAdminLoginBody(request) {
  const contentLength = Number(request?.headers?.get?.('content-length'))
  if (Number.isFinite(contentLength) && contentLength > MAX_ADMIN_LOGIN_BODY_BYTES) {
    return { error: authJsonResponse({ error: 'invalid_request' }, 413) }
  }
  let body
  try {
    body = await request.json()
  } catch {
    return { error: authJsonResponse({ error: 'invalid_request' }, 400) }
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: authJsonResponse({ error: 'invalid_request' }, 400) }
  }
  return { body }
}

export function createAdminLoginSupabase(request) {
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
  return { supabase, getPendingCookies: () => pendingCookies }
}
