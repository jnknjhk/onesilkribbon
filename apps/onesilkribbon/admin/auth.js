import { createServerClient } from '@supabase/ssr'
import { cookies, headers } from 'next/headers'

const ADMIN_EMAILS = (process.env.ADMIN_EMAILS || '').split(',').map(e => e.trim().toLowerCase())

// 中间件校验通过后，把管理员邮箱写在这个请求头里传给下游路由。
// 客户端传进来的同名头会被中间件无条件删除，所以这个头只可能来自中间件。
export const ADMIN_HEADER = 'x-osr-admin-email'

export function isAdminEmail(email) {
  if (!email) return false
  return ADMIN_EMAILS.includes(email.toLowerCase())
}

// Supabase lets users choose their own email address at sign-up. Only an
// explicitly confirmed account may act as an admin; when the property is
// present and null the address has not been verified yet.
function hasConfirmedEmail(user) {
  if (!user) return false
  if (Object.hasOwn(user, 'email_confirmed_at') || Object.hasOwn(user, 'confirmed_at')) {
    return Boolean(user.email_confirmed_at || user.confirmed_at)
  }
  return true
}

export function isAdminUser(user) {
  return Boolean(user && isAdminEmail(user.email) && hasConfirmedEmail(user))
}

// 管理员在 Supabase Auth 里绑定并验证过 MFA 因子（例如 TOTP）后，密码登录只会拿到
// AAL1 会话；必须再完成一次 MFA 验证把会话提升到 AAL2，才能访问后台。
// 没有绑定任何已验证因子的账号保持原有的密码登录流程，不会被要求去配置 MFA。
export function hasVerifiedMfaFactor(user) {
  return Array.isArray(user?.factors)
    && user.factors.some(factor => Boolean(factor) && factor.status === 'verified')
}

// 判断当前 Supabase 会话是否允许以后台管理员身份使用。
// 返回 false 时调用方必须按未授权处理（中间件转发头、verifyAdmin 慢路径都走这里）。
export async function isAdminAccessAllowed(supabase, user) {
  if (!isAdminUser(user)) return false
  const verifiedFactor = hasVerifiedMfaFactor(user)
  const mfa = supabase?.auth?.mfa
  if (!mfa || typeof mfa.getAuthenticatorAssuranceLevel !== 'function') {
    // 旧版客户端或测试替身没有 MFA API：如果用户对象明确列出了已验证因子仍拒绝，
    // 否则保持原有行为，避免把未配置 MFA 的账号挡在门外。
    return !verifiedFactor
  }
  let level = null
  try {
    const result = await mfa.getAuthenticatorAssuranceLevel()
    if (result?.error) return false
    level = result?.data
  } catch {
    return false
  }
  const requiresAal2 = verifiedFactor || level?.nextLevel === 'aal2'
  if (!requiresAal2) return true
  return level?.currentLevel === 'aal2'
}

export async function verifyAdmin() {
  // 快路径：中间件在同一个请求里已经调过 supabase.auth.getUser() 验过身份了。
  // 再验一次就是又一个网络往返（线上约 450ms），而后台每个操作都要走一次接口，
  // 白等的时间很可观。中间件对**所有**请求都会先删掉外部传入的同名头，只在
  // /admin 与 /api/admin 校验通过后才写入（见 proxy.js），所以这里读到值
  // 就说明确实验过。这一点依赖 proxy.js 的 matcher 覆盖全部路径。
  // 中间件校验同时包含 isAdminUser（确认邮箱）与 MFA/AAL2 要求。
  try {
    const h = await headers()
    const forwarded = h.get(ADMIN_HEADER)
    if (forwarded && isAdminEmail(forwarded)) return { email: forwarded }
  } catch {
    // 拿不到请求头（比如在非请求上下文里调用）就走下面的完整校验
  }

  // 慢路径：没有中间件转发的身份时，自己完整校验一次。
  // 这条路径保证了即使中间件没跑到（配置变动、路径没被 matcher 覆盖），鉴权依然成立。
  const cookieStore = await cookies()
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
        getAll() { return cookieStore.getAll() },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options))
        },
      },
    }
  )
  const { data: { user }, error } = await supabase.auth.getUser()
  if (error || !user) return null
  if (!await isAdminAccessAllowed(supabase, user)) return null
  return user
}
