import { isAdminUser, isAdminEmail, hasVerifiedMfaFactor } from '@/admin/auth'
import { recordAdminAction } from '@/admin/lib/audit'
import { authJsonResponse, checkLoginLockout, clearLoginFailures, createAdminLoginSupabase, loginIpRateKey, loginRateKey, MAX_IP_LOGIN_ATTEMPTS, parseAdminLoginBody, recordLoginFailure } from '@/admin/lib/login-guard'

const GENERIC_LOGIN_ERROR = 'invalid_credentials'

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
  const parsed = await parseAdminLoginBody(request)
  if (parsed.error) return parsed.error
  const { body } = parsed

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
  const password = typeof body.password === 'string' ? body.password : ''
  if (!email || !password || email.length > 254 || password.length > 1024) {
    return authJsonResponse({ error: 'invalid_request' }, 400)
  }

  // Enforce a per-IP throttle across ALL emails (including non-admin emails)
  // so arbitrary addresses cannot hammer Supabase Auth without bound. Only
  // configured admin emails write per-account failure records and owner alerts.
  const ipKey = typeof loginIpRateKey === 'function' ? loginIpRateKey(request) : null
  const ipLimit = typeof MAX_IP_LOGIN_ATTEMPTS === 'number' ? MAX_IP_LOGIN_ATTEMPTS : 20
  if (ipKey) {
    const ipLockout = await checkLoginLockout(ipKey, ipLimit)
    if (ipLockout?.locked) return genericLoginFailureResponse()
  }

  const trackFailure = typeof isAdminEmail !== 'function' || isAdminEmail(email)
  const key = loginRateKey(request, email)
  if (trackFailure) {
    const lockout = await checkLoginLockout(key)
    if (lockout?.locked) return genericLoginFailureResponse()
  }

  const noteFailure = async () => {
    if (ipKey) await recordLoginFailure(ipKey, { limit: ipLimit, alert: false })
    if (trackFailure) await recordLoginFailure(key)
  }

  const { supabase, getPendingCookies } = createAdminLoginSupabase(request)

  let user = null
  try {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password })
    if (error || !data?.user || !data?.session) {
      await noteFailure()
      return genericLoginFailureResponse()
    }
    user = data.user
  } catch {
    await noteFailure()
    return genericLoginFailureResponse()
  }

  if (typeof isAdminUser !== 'function' || !isAdminUser(user)) {
    // Drop the Supabase cookies collected during signInWithPassword: a valid
    // non-admin (or unconfirmed) sign-in must not create a browser session here.
    await noteFailure()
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
    return authJsonResponse({ mfaRequired: true, factorId }, 200, getPendingCookies())
  }

  await clearLoginFailures(key)
  if (typeof recordAdminAction === 'function') {
    await recordAdminAction(user, 'auth.login', { detail: { method: 'password', mfa: false } })
  }
  return authJsonResponse({ ok: true, redirect: '/admin' }, 200, getPendingCookies())
}
