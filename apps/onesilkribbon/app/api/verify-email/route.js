import { supabaseAdmin } from '@osr/core/lib/supabase'
import { NextResponse } from 'next/server'
import { errorResponse } from '@osr/core/lib/api-error'
import { sendEmail, unsubscribeFooter } from '@/lib/email'
import { prepareUnsubscribeLinks } from '@/lib/unsubscribe'
import { publicOrigin } from '@/lib/public-origin'

const styles = `
  body{margin:0;padding:0;background:#F7F3EE;font-family:'Georgia',serif}
  .wrapper{max-width:600px;margin:0 auto;background:#fff}
  .header{background:#1C1714;padding:32px 40px;text-align:center}
  .header h1{color:#F7F3EE;font-size:22px;font-weight:300;letter-spacing:.3em;margin:0;text-transform:uppercase}
  .header p{color:#B89B6A;font-size:11px;letter-spacing:.2em;margin:8px 0 0;text-transform:uppercase}
  .body{padding:36px 18px;text-align:center}
  .text{font-size:14px;color:#4a4039;line-height:1.8;margin-bottom:24px}
  .coupon{background:#FAF6F1;border:1px dashed #B89B6A;color:#1C1714;padding:20px 8px;font-size:20px;letter-spacing:.1em;font-family:monospace;word-break:break-all;max-width:340px;margin:14px auto 20px}
  .btn{display:inline-block;background:#1C1714;color:#F7F3EE!important;text-decoration:none;padding:14px 40px;font-size:11px;letter-spacing:.2em;text-transform:uppercase}
  .footer{background:#F7F3EE;padding:24px 40px;text-align:center}
  .footer p{font-size:11px;color:#9A8878;line-height:1.8;margin:0}
  .footer a{color:#B89B6A;text-decoration:none}
`

function siteBase() {
  try { return new URL(process.env.NEXT_PUBLIC_SITE_URL || 'https://onesilkribbon.com').origin }
  catch { return 'https://onesilkribbon.com' }
}

async function isSuppressedEmail(email) {
  try {
    const table = supabaseAdmin.from('email_suppressions')
    if (!table || typeof table.select !== 'function') return false
    const { data, error } = await table.select('email').eq('email', email).maybeSingle()
    if (error) {
      if (error.code === 'PGRST205' || error.code === '42P01') return false
      throw error
    }
    return Boolean(data)
  } catch (err) {
    if (err?.code === 'PGRST205' || err?.code === '42P01') return false
    throw err
  }
}

function redirectResponse(req, path) {
  let target
  try {
    const origin = typeof publicOrigin === 'function' ? publicOrigin(req) : (req?.url || 'https://onesilkribbon.com')
    target = new URL(path, origin)
  } catch {
    target = new URL(path, 'https://onesilkribbon.com')
  }
  // 303 converts the POST into a GET at the destination instead of replaying
  // the form submission with 307.
  const response = NextResponse.redirect(target, 303)
  response.headers.set('Cache-Control', 'private, no-store')
  response.headers.set('Referrer-Policy', 'no-referrer')
  return response
}

async function sendCouponEmail(email, couponCode) {
  const site = siteBase()
  const host = site.replace(/^https?:\/\//, '')
  const unsubscribe = await prepareUnsubscribeLinks(email)
  const html = `
<!DOCTYPE html><html><head><meta charset="utf-8"><style>${styles}</style></head>
<body><div class="wrapper">
  <div class="header"><h1>One Silk Ribbon</h1><p>Handcrafted Mulberry Silk</p></div>
  <div class="body">
    <p style="font-family:'Georgia',serif;font-size:28px;font-style:italic;color:#1C1714;font-weight:300;margin-bottom:16px">A welcome gift for you</p>
    <p class="text">Thank you for joining One Silk Ribbon.<br>Enjoy <strong>10% off</strong> your first order.</p>
    <div class="coupon notranslate" translate="no" dir="ltr">${couponCode}</div>
    <p class="text">Choose Shop Now to apply your discount at checkout in this tab, or enter the code above. Valid for one use.</p>
    <a href="${site}/collections#osr-promo=${encodeURIComponent(couponCode)}" class="btn">Shop Now</a>
    <p class="text" style="margin-top:40px;font-size:13px">Each ribbon is handcrafted from the finest mulberry silk — made to bring a little beauty to your everyday moments.</p>
    ${unsubscribeFooter(unsubscribe.pageUrl)}
  </div>
  <div class="footer">
    <p><a href="${site}">${host}</a> · <a href="mailto:song@onesilkribbon.com">song@onesilkribbon.com</a></p>
    <p style="margin-top:8px">© ${new Date().getFullYear()} One Silk Ribbon. All rights reserved.</p>
    <p style="margin-top:4px">One Silk Ribbon is a trading name of Jinan Yuanmi Trading Co., Ltd. · UK VAT No. GB511227635</p>
    <p style="margin-top:8px"><a href="${site}/shipping-returns">Shipping &amp; Returns</a> · <a href="${site}/privacy">Privacy Policy</a> · <a href="${site}/terms">Terms of Service</a></p>
  </div>
</div></body></html>`

  await sendEmail({
    to: email,
    subject: 'Your exclusive welcome code — One Silk Ribbon',
    html,
    kind: 'welcome_coupon',
    deliveryKey: `welcome/${couponCode}`,
    headers: unsubscribe.headers,
  })
}

function confirmationPage(token) {
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>Confirm your email — One Silk Ribbon</title>
<style>
  body{margin:0;padding:0;background:#F7F3EE;font-family:'Georgia',serif;color:#1C1714}
  .wrapper{max-width:520px;margin:64px auto;background:#fff;padding:40px 28px;text-align:center}
  h1{font-size:24px;font-weight:300;letter-spacing:.08em;margin:0 0 16px}
  p{font-size:14px;line-height:1.8;color:#4a4039;margin:0 0 24px}
  button{background:#1C1714;color:#F7F3EE;border:0;cursor:pointer;padding:14px 40px;font-size:11px;letter-spacing:.2em;text-transform:uppercase}
  a{color:#B89B6A}
</style></head>
<body><div class="wrapper">
  <h1>One Silk Ribbon</h1>
  <p>Please confirm your email address to receive your exclusive 10% welcome discount.</p>
  <form method="post" action="/api/verify-email">
    <input type="hidden" name="token" value="${token}">
    <button type="submit">Confirm My Email</button>
  </form>
  <p style="font-size:12px;color:#9A8878;margin-top:24px">If you didn't subscribe, you can safely ignore this page or contact <a href="mailto:song@onesilkribbon.com">song@onesilkribbon.com</a>.</p>
</div></body></html>`
}

function isCrossSiteRequest(req) {
  const headers = req?.headers
  const get = name => (typeof headers?.get === 'function' ? headers.get(name) : null)
  const fetchSite = get('sec-fetch-site')
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') return true
  const origin = get('origin')
  if (!origin) return false
  const allowed = new Set()
  try { allowed.add(new URL(req.url).origin) } catch {}
  try {
    if (process.env.NEXT_PUBLIC_SITE_URL) {
      const configured = new URL(process.env.NEXT_PUBLIC_SITE_URL).origin
      allowed.add(configured)
      if (configured === 'https://onesilkribbon.com') allowed.add('https://www.onesilkribbon.com')
    }
  } catch {}
  try {
    const originValue = new URL(origin).origin
    if (allowed.has(originValue)) return false
  } catch {}
  return true
}

async function readToken(req) {
  const headers = req?.headers
  const contentType = String(typeof headers?.get === 'function' ? headers.get('content-type') || '' : '').toLowerCase()
  if (contentType.includes('application/json')) {
    const body = await req.json()
    return typeof body?.token === 'string' ? body.token : ''
  }
  if (contentType.includes('multipart/form-data') && typeof req.formData === 'function') {
    const form = await req.formData()
    const value = form?.get?.('token')
    return typeof value === 'string' ? value : ''
  }
  if (typeof req.text === 'function') {
    return new URLSearchParams(await req.text()).get('token') || ''
  }
  return ''
}

export async function GET(req) {
  const token = new URL(req.url).searchParams.get('token')
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return redirectResponse(req, '/?verified=invalid')
  // Email scanners prefetch GET links: show a confirmation button and only
  // claim the coupon / send the welcome mail from the user's POST.
  return new Response(confirmationPage(token), {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'SAMEORIGIN',
    },
  })
}

export async function POST(req) {
  if (isCrossSiteRequest(req)) {
    return new Response('Forbidden', {
      status: 403,
      headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' },
    })
  }
  let token = ''
  try { token = await readToken(req) } catch { token = '' }
  if (!token) token = new URL(req.url).searchParams.get('token') || ''
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return redirectResponse(req, '/?verified=invalid')
  let code
  try {
    const { data: claim, error } = await supabaseAdmin.rpc('claim_welcome_coupon', { p_token: token })
    if (error) {
      if (error.code === 'P0001') return redirectResponse(req, '/?verified=invalid')
      throw error
    }
    code = claim.coupon_code
    if (!claim.emailed_at) {
      // Hard-bounced/complained addresses must not receive marketing coupons.
      // Missing suppression table (migration not applied) is tolerated.
      if (!(await isSuppressedEmail(claim.email))) {
        await sendCouponEmail(claim.email, code)
      }
      const { error: saveError } = await supabaseAdmin.from('welcome_coupon_claims')
        .update({ emailed_at: new Date().toISOString() }).eq('token', token)
      if (saveError) throw saveError
    }
  } catch (err) {
    return errorResponse(err, { status: 503, tag: 'welcome-coupon',
      message: 'Verification is pending. Your existing code is retained; refresh this same link to retry.' })
  }
  return redirectResponse(req, '/?verified=success#osr-promo=' + encodeURIComponent(code))
}
