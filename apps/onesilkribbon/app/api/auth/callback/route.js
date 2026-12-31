import { publicOrigin } from '@/lib/public-origin'
import { createServerClient } from '@supabase/ssr'
import { NextResponse } from 'next/server'
import { safeNextPath } from '@osr/core/lib/safe-next'
import { claimGuestOrders, ensureUserProfile } from '@/lib/user-records'

export async function GET(request) {
  const { searchParams } = new URL(request.url)
  const origin = publicOrigin(request)
  const code = searchParams.get('code')
  const tokenHash = searchParams.get('token_hash') || searchParams.get('token')
  const otpType = searchParams.get('type') || 'signup'
  // next 来自 URL，必须过滤成站内路径——否则 next=.evil.com 拼在 origin 后面
  // 就成了 https://本站.evil.com，登录完直接被送去钓鱼站（见 safe-next.js）
  const next = safeNextPath(searchParams.get('next'))
  const error = searchParams.get('error')

  const redirect = path => {
    const res = NextResponse.redirect(`${origin}${path}`)
    res.headers.set('Cache-Control', 'no-store')
    res.headers.set('Referrer-Policy', 'no-referrer')
    return res
  }

  if (error) {
    return redirect('/login?error=auth_failed')
  }

  if (!code && !tokenHash) {
    return redirect('/login?error=no_code')
  }

  // 先建一个指向目标页的 response
  const response = redirect(next)

  // 用 NextResponse 的 cookies 来读写，这样 cookie 才能真正写入浏览器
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
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  const { data: exchanged, error: exchangeError } = tokenHash
    ? await supabase.auth.verifyOtp({ token_hash: tokenHash, type: otpType })
    : await supabase.auth.exchangeCodeForSession(code)

  if (exchangeError) {
    console.error('Exchange error:', exchangeError)
    return redirect('/login?error=auth_failed')
  }

  // 建档的主力是数据库上的 on_auth_user_created 触发器（注册时必经）。
  // 这里再补一层，专门覆盖"触发器上线之前就注册过、但一直没有档案"的老账号：
  // 他们不会再往 auth.users 插行，只会走登录，所以触发器碰不到他们。
  // 失败不能影响登录本身——没有档案顶多是资料页少几个字段，登录被挡住客户就流失了。
  if (exchanged?.user) {
    try {
      await claimGuestOrders(exchanged.user)
    } catch (e) {
      console.error('[auth/callback] 游客订单归户失败（不影响登录）:', e.message)
    }
    try {
      await ensureUserProfile(exchanged.user)
    } catch (e) {
      console.error('[auth/callback] 建档失败（不影响登录）:', e.message)
    }
    try {
      const mod = await import('@/lib/customer-acquisition')
      const cookieAttr = typeof mod?.parseAuthAttributionCookie === 'function'
        ? mod.parseAuthAttributionCookie(request)
        : null
      const metaAttr = exchanged.user?.user_metadata?.signup_attribution || null
      if (typeof mod?.recordCustomerAcquisition === 'function' && exchanged.user?.email) {
        await mod.recordCustomerAcquisition({
          email: exchanged.user.email,
          entrySource: 'register',
          attribution: cookieAttr || metaAttr,
          capturedAt: exchanged.user.created_at || undefined,
        })
      }
    } catch { /* non-fatal */ }
    response.cookies.set('osr_auth_attr', '', {
      path: '/api/auth/callback',
      maxAge: 0,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
    })
  }

  // session 已通过 response.cookies 写入浏览器，直接跳转
  return response
}
