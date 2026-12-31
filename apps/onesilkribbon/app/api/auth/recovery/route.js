import { publicOrigin } from '@/lib/public-origin'
import { createServerClient } from '@supabase/ssr'
import { NextResponse } from 'next/server'
import { safeNextPath } from '@osr/core/lib/safe-next'

function escapeAttr(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function redirect(origin, path, status = 307) {
  const response = NextResponse.redirect(`${origin}${path}`, status)
  response.headers.set('Cache-Control', 'no-store')
  // Do not leak the token hash in the Referer header to the next page.
  response.headers.set('Referrer-Policy', 'no-referrer')
  return response
}

function validateRecoveryParams(tokenHash, type) {
  if (type !== 'recovery') return '/account/reset-password?error=invalid_type'
  if (!tokenHash || tokenHash.length > 500 || /[\s\u0000-\u001f\u007f]/.test(tokenHash)) {
    return '/account/reset-password?error=missing_token'
  }
  return null
}

// GET renders a confirmation page with a POST form instead of consuming the
// single-use recovery token immediately, so email security scanners (Safe Links,
// Proofpoint, Mimecast) prefetching the link cannot expire it before the user clicks.
export async function GET(request) {
  const { searchParams } = new URL(request.url)
  const origin = publicOrigin(request)
  const tokenHash = searchParams.get('token_hash') || searchParams.get('token') || ''
  const type = searchParams.get('type') || 'recovery'
  const next = safeNextPath(searchParams.get('next') || searchParams.get('redirect_to'), '/account/reset-password')

  const invalidRedirect = validateRecoveryParams(tokenHash, type)
  if (invalidRedirect) return redirect(origin, invalidRedirect)

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta name="robots" content="noindex,nofollow" />
  <title>Reset Password — One Silk Ribbon</title>
  <style>
    body{margin:0;background:#F7F3EE;color:#1C1714;font-family:Georgia,serif;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:24px}
    .card{max-width:420px;width:100%;background:#fff;border:1px solid #E8DFD3;padding:40px 32px;text-align:center}
    h1{font-size:22px;font-weight:300;letter-spacing:.12em;text-transform:uppercase;margin:0 0 14px}
    p{font-size:14px;color:#5A4F46;line-height:1.7;margin:0 0 28px}
    button{background:#1C1714;color:#F7F3EE;border:0;padding:14px 32px;font-size:12px;letter-spacing:.18em;text-transform:uppercase;cursor:pointer;font-family:inherit}
    button:hover{background:#3A312A}
  </style>
</head>
<body>
  <main class="card">
    <h1>One Silk Ribbon</h1>
    <p>Continue below to verify your password reset link and choose a new password.</p>
    <form method="POST" action="/api/auth/recovery">
      <input type="hidden" name="token_hash" value="${escapeAttr(tokenHash)}" />
      <input type="hidden" name="type" value="recovery" />
      <input type="hidden" name="next" value="${escapeAttr(next)}" />
      <button type="submit">Continue to Reset Password</button>
    </form>
  </main>
</body>
</html>`

  return new NextResponse(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  })
}

// POST verifies the single-use recovery token on the server so the reset works
// in any browser/device, sets the session cookies, and redirects with 303.
export async function POST(request) {
  const origin = publicOrigin(request)
  const { searchParams } = new URL(request.url)
  const contentType = request.headers.get('content-type') || ''

  let tokenHash = ''
  let type = 'recovery'
  let nextRaw = ''

  if (contentType.includes('application/json')) {
    const body = await request.json().catch(() => null)
    tokenHash = String(body?.token_hash || body?.token || '')
    type = String(body?.type || 'recovery')
    nextRaw = body?.next || body?.redirect_to || ''
  } else {
    const form = await request.formData().catch(() => null)
    if (form) {
      tokenHash = String(form.get('token_hash') || form.get('token') || '')
      type = String(form.get('type') || 'recovery')
      nextRaw = String(form.get('next') || form.get('redirect_to') || '')
    }
  }
  if (!tokenHash) tokenHash = searchParams.get('token_hash') || searchParams.get('token') || ''
  if (!nextRaw) nextRaw = searchParams.get('next') || searchParams.get('redirect_to') || ''

  const next = safeNextPath(nextRaw, '/account/reset-password')
  const invalidRedirect = validateRecoveryParams(tokenHash, type)
  if (invalidRedirect) return redirect(origin, invalidRedirect, 303)

  const response = redirect(origin, next, 303)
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
    return redirect(origin, '/account/reset-password?error=expired', 303)
  }
  return response
}
