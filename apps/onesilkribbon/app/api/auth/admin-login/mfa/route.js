import { isAdminUser } from '@/admin/auth'
import { recordAdminAction } from '@/admin/lib/audit'
import { authJsonResponse, checkLoginLockout, clearLoginFailures, createAdminLoginSupabase, loginRateKey, parseAdminLoginBody, recordLoginFailure } from '@/admin/lib/login-guard'

// Minimal TOTP MFA completion step for admin login. Reads the AAL1 session
// cookie issued by the password step, challenges/verifies the verified TOTP
// factor server-side so @supabase/ssr writes the upgraded AAL2 session cookie,
// then records auth.login and clears the failure counter.
export async function POST(request) {
  const parsed = await parseAdminLoginBody(request)
  if (parsed.error) return parsed.error
  const { body } = parsed

  const factorId = typeof body.factorId === 'string' ? body.factorId.trim() : ''
  const code = typeof body.code === 'string' ? body.code.trim() : ''
  if (!factorId || factorId.length > 100 || !/^\d{6}$/.test(code)) {
    return authJsonResponse({ error: 'invalid_request' }, 400)
  }

  const { supabase, getPendingCookies } = createAdminLoginSupabase(request)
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
  return authJsonResponse({ ok: true, redirect: '/admin' }, 200, getPendingCookies())
}
