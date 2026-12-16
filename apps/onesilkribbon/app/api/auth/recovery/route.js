import { publicOrigin } from '@/lib/public-origin'
import { createServerClient } from '@supabase/ssr'
import { NextResponse } from 'next/server'
import { safeNextPath } from '@osr/core/lib/safe-next'

// Password-recovery email links should point here with ?token_hash=...&type=recovery.
// Self-hosted GoTrue (MAILER_URLPATHS_RECOVERY=/api/auth/recovery) instead emits
// ?token=...&type=recovery&redirect_to=...; both forms verify on the server so
// the reset works in any browser/device. The PKCE ?code= flow only works in the
// browser that requested the reset.
export async function GET(request) {
  const { searchParams } = new URL(request.url)
  const origin = publicOrigin(request)
  const tokenHash = searchParams.get('token_hash') || searchParams.get('token')
  const type = searchParams.get('type') || 'recovery'
  const next = safeNextPath(searchParams.get('next') || searchParams.get('redirect_to'), '/account/reset-password')

  const redirect = path => {
    const response = NextResponse.redirect(`${origin}${path}`)
    response.headers.set('Cache-Control', 'no-store')
    // Do not leak the token hash in the Referer header to the next page.
    response.headers.set('Referrer-Policy', 'no-referrer')
    return response
  }

  if (type !== 'recovery') return redirect('/account/reset-password?error=invalid_type')
  if (!tokenHash || tokenHash.length > 500 || /[\s\u0000-\u001f\u007f]/.test(tokenHash)) {
    return redirect('/account/reset-password?error=missing_token')
  }

  const response = redirect(next)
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
          cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options))
        },
      },
    }
  )

  const { data, error } = await supabase.auth.verifyOtp({ type: 'recovery', token_hash: tokenHash })
  if (error || !data?.session) {
    console.error('[auth/recovery] recovery token verification failed', error?.message)
    return redirect('/account/reset-password?error=expired')
  }
  return response
}
