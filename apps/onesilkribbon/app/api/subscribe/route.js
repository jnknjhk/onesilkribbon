import { supabaseAdmin } from '@osr/core/lib/supabase'
import { NextResponse, after } from 'next/server'
import { createHmac, randomBytes } from 'crypto'
import { sendEmail } from '@/lib/email'

// 拦截明显假域名
const BLOCKED_DOMAINS = ['test.com','fake.com','example.com','mailinator.com','guerrillamail.com','tempmail.com','throwaway.email','yopmail.com','sharklasers.com','trashmail.com']
const MAX_BODY_BYTES = 64 * 1024
const SUBSCRIBE_ATTEMPTS_PER_IP_PER_HOUR = 5
const SUBSCRIBE_ATTEMPTS_GLOBAL_PER_HOUR = 30
const SUBSCRIBER_SOURCES = new Set(['welcome_popup', 'home_newsletter'])

function siteBase() {
  try { return new URL(process.env.NEXT_PUBLIC_SITE_URL || 'https://onesilkribbon.com').origin }
  catch { return 'https://onesilkribbon.com' }
}

// Only store the known public sign-up entry points; never persist arbitrary
// request text (CSV/UI integrity).
function subscriberSource(source) {
  return typeof source === 'string' && SUBSCRIBER_SOURCES.has(source) ? source : 'welcome_popup'
}

// 退信/投诉抑制表由 Resend webhook 维护。迁移尚未执行时保持旧行为（放行）；
// 其它查询错误交给外层按发送失败处理。
async function isSuppressed(email) {
  const table = supabaseAdmin.from('email_suppressions')
  if (!table || typeof table.select !== 'function') return false
  const { data, error } = await table.select('email').eq('email', email).maybeSingle()
  if (error) {
    if (error.code === 'PGRST205' || error.code === '42P01') return false
    throw error
  }
  return Boolean(data)
}

// Shared rightmost-XFF parser (lib/client-ip.js); missing/invalid headers map
// to the fixed fail-closed 'unknown' bucket. Loaded lazily so module init stays
// resilient if the helper is unavailable; import failure still fails closed.
let clientIpModulePromise = null
async function clientIpKey(req) {
  try {
    if (!clientIpModulePromise) clientIpModulePromise = import('@/lib/client-ip')
    const mod = await clientIpModulePromise
    if (typeof mod?.clientIpKey === 'function') return mod.clientIpKey(req)
  } catch {
    clientIpModulePromise = null
  }
  return 'unknown'
}

async function fingerprintIp(req) {
  const dailySalt = new Date().toISOString().slice(0, 10)
  const key = process.env.SUBSCRIBE_RATE_SALT || process.env.SUPABASE_SERVICE_KEY || 'osr-subscribe-rate'
  return createHmac('sha256', key)
    .update(`${dailySalt}:${await clientIpKey(req)}`)
    .digest('hex')
    .slice(0, 32)
}

async function consumeSubscribeBuckets(buckets) {
  try {
    const { data, error } = await supabaseAdmin.rpc('consume_checkout_budget', { p_buckets: buckets })
    if (error) {
      if (error.code === 'PGRST202' || error.code === '42883') {
        console.error('Subscription rate limit migration is not applied; continuing')
      } else {
        console.error('Subscription rate limit unavailable; continuing')
      }
      return null
    }
    let allowed = data?.allowed !== false
    let retryAfter = 0
    for (const bucket of data?.buckets || []) {
      if (bucket?.allowed !== false) continue
      allowed = false
      retryAfter = Math.max(retryAfter, Math.ceil(Number(bucket.retry_after) || 3600))
    }
    return { allowed, retryAfter: allowed ? 0 : (retryAfter || 3600) }
  } catch {
    console.error('Subscription rate limit unavailable; continuing')
    return null
  }
}

// Atomic per-IP source bucket is consumed before the shared global quota so a
// throttled IP can never burn the site-wide hourly allowance for everyone else.
async function consumeSubscribeBudget(req) {
  if (typeof supabaseAdmin?.rpc !== 'function') return null
  const ipHash = await fingerprintIp(req)
  const source = await consumeSubscribeBuckets([
    { key: `subscribe:ip:${ipHash}:1h`, limit: SUBSCRIBE_ATTEMPTS_PER_IP_PER_HOUR, window_seconds: 3600 },
  ])
  if (!source) return null
  if (!source.allowed) return subscribeLimited(source.retryAfter)
  const global = await consumeSubscribeBuckets([
    { key: 'subscribe:global:1h', limit: SUBSCRIBE_ATTEMPTS_GLOBAL_PER_HOUR, window_seconds: 3600 },
  ])
  if (!global) return null
  if (!global.allowed) return subscribeLimited(global.retryAfter)
  return null
}

function subscribeLimited(retryAfter) {
  return NextResponse.json({ error: 'Please wait before requesting another email.' }, {
    status: 429,
    headers: { 'Retry-After': String(retryAfter), 'Cache-Control': 'no-store' },
  })
}

const styles = `
  body{margin:0;padding:0;background:#F7F3EE;font-family:'Georgia',serif}
  .wrapper{max-width:600px;margin:0 auto;background:#fff}
  .header{background:#1C1714;padding:32px 40px;text-align:center}
  .header h1{color:#F7F3EE;font-size:22px;font-weight:300;letter-spacing:.3em;margin:0;text-transform:uppercase}
  .header p{color:#B89B6A;font-size:11px;letter-spacing:.2em;margin:8px 0 0;text-transform:uppercase}
  .body{padding:40px;text-align:center}
  .text{font-size:14px;color:#4a4039;line-height:1.8;margin-bottom:24px}
  .btn{display:inline-block;background:#1C1714;color:#F7F3EE!important;text-decoration:none;padding:16px 48px;font-size:11px;letter-spacing:.2em;text-transform:uppercase;margin:8px 0 32px}
  .footer{background:#F7F3EE;padding:24px 40px;text-align:center}
  .footer p{font-size:11px;color:#9A8878;line-height:1.8;margin:0}
  .footer a{color:#B89B6A;text-decoration:none}
`

async function sendVerificationEmail(email, token, requestId, createdAt) {
  const site = siteBase()
  const host = site.replace(/^https?:\/\//, '')
  const verifyUrl = `${site}/api/verify-email?token=${token}`
  const html = `
<!DOCTYPE html><html><head><meta charset="utf-8"><style>${styles}</style></head>
<body><div class="wrapper">
  <div class="header"><h1>One Silk Ribbon</h1><p>Handcrafted Mulberry Silk</p></div>
  <div class="body">
    <p style="font-family:'Georgia',serif;font-size:28px;font-style:italic;color:#1C1714;font-weight:300;margin-bottom:16px">Almost there</p>
    <p class="text">Please confirm your email address to receive your exclusive 10% welcome discount.</p>
    <a href="${verifyUrl}" class="btn">Confirm My Email</a>
    <p class="text" style="font-size:12px;color:#9A8878">This link is valid for up to 24 hours from your first request.<br>If you didn't subscribe, you can safely ignore this email.</p>
  </div>
  <div class="footer">
    <p><a href="${site}">${host}</a> · <a href="mailto:song@onesilkribbon.com">song@onesilkribbon.com</a></p>
    <p style="margin-top:8px">© ${new Date(createdAt).getUTCFullYear()} One Silk Ribbon. All rights reserved.</p>
    <p style="margin-top:4px">One Silk Ribbon is a trading name of Jinan Yuanmi Trading Co., Ltd. · UK VAT No. GB511227635</p>
    <p style="margin-top:8px"><a href="${site}/shipping-returns">Shipping &amp; Returns</a> · <a href="${site}/privacy">Privacy Policy</a> · <a href="${site}/terms">Terms of Service</a></p>
  </div>
</div></body></html>`

  await sendEmail({
    to: email,
    subject: 'Please confirm your email — One Silk Ribbon',
    html,
    kind: 'subscription_verification',
    deliveryKey: `subscription/${requestId}`,
  })
}

// Background delivery bookkeeping lives per process so a repeated prepare RPC
// for the same unsent request (e.g. overlapping instances) cannot schedule a
// second provider send; Resend's deliveryKey remains the cross-instance guard.
const subscriptionDeliveries = new Set()

function runAfter(task) {
  if (typeof after === 'function') {
    after(task)
    return
  }
  // Non-Next/test fallback: still return the HTTP response without awaiting.
  Promise.resolve().then(task).catch(() => {})
}

async function deliverSubscriptionEmail(request) {
  try {
    await sendVerificationEmail(request.email, request.verify_token, request.id, request.created_at)
    const { error: saveError } = await supabaseAdmin.from('subscription_email_requests')
      .update({ sent_at: new Date().toISOString() }).eq('id', request.id)
    if (saveError) throw saveError
  } catch {
    // Never log subscriber addresses, verification links or provider response bodies.
    console.error('Subscription email delivery failed; retry is safe')
  }
}

let acquisitionModulePromise = null
async function saveSubscriptionAcquisition(email, entrySource, attribution) {
  if (!attribution || typeof attribution !== 'object') return
  try {
    if (!acquisitionModulePromise) acquisitionModulePromise = import('@/lib/customer-acquisition')
    const mod = await acquisitionModulePromise
    if (typeof mod?.recordCustomerAcquisition === 'function') {
      await mod.recordCustomerAcquisition({ email, entrySource, attribution })
    }
  } catch {
    acquisitionModulePromise = null
  }
}

function scheduleSubscriptionDelivery(request, acquisition) {
  // schedule even a no-op for verified (skip) responses so both branches take
  // the same synchronous path and return identical latency/shape.
  const recordAttr = () => saveSubscriptionAcquisition(
    acquisition?.email, acquisition?.entrySource, acquisition?.attribution
  )
  if (!request || request.skip) {
    runAfter(async () => { await recordAttr() })
    return
  }
  const key = String(request.id || request.verify_token || '')
  if (key && subscriptionDeliveries.has(key)) {
    runAfter(async () => { await recordAttr() })
    return
  }
  if (key) subscriptionDeliveries.add(key)
  runAfter(async () => {
    try {
      await Promise.all([deliverSubscriptionEmail(request), recordAttr()])
    } finally {
      if (key) subscriptionDeliveries.delete(key)
    }
  })
}

export async function POST(req) {
  const contentLength = Number(req?.headers?.get?.('content-length'))
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return NextResponse.json({ error: 'Invalid request' }, { status: 413 })
  }
  let body
  if (typeof req?.text === 'function') {
    let raw
    try { raw = await req.text() } catch {
      return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
    }
    if (Buffer.byteLength(raw, 'utf8') > MAX_BODY_BYTES) {
      return NextResponse.json({ error: 'Invalid request' }, { status: 413 })
    }
    try { body = JSON.parse(raw) } catch {
      return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
    }
  } else {
    try { body = await req.json() } catch {
      return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
    }
    if (body && Buffer.byteLength(JSON.stringify(body), 'utf8') > MAX_BODY_BYTES) {
      return NextResponse.json({ error: 'Invalid request' }, { status: 413 })
    }
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  }
  try {
    const { email: rawEmail, source, attribution } = body || {}
    // 统一归一化（trim + 小写），避免同一邮箱因大小写/空格不同被当成两个订阅者
    const email = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : ''

    // 格式验证
    if (!email || email.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) {
      return NextResponse.json({ error: 'Please enter a valid email address' }, { status: 400 })
    }

    // 拦截假域名
    const domain = email.split('@')[1]
    if (BLOCKED_DOMAINS.includes(domain)) {
      return NextResponse.json({ error: 'Please use a real email address' }, { status: 400 })
    }

    // 先消耗频率额度再查抑制表：两个分支占用同样的额度、返回同样的响应形状，
    // 不能通过差异探测某个地址是否在退信/投诉抑制名单中。
    const limited = await consumeSubscribeBudget(req)
    if (limited) return limited

    // 之前退信或投诉过的地址不再发送验证邮件；响应保持与已验证订阅一致，不泄露名单状态。
    if (await isSuppressed(email)) return NextResponse.json({ ok: true })

    if (!process.env.RESEND_API_KEY) throw new Error('Email service unavailable')
    const entrySource = subscriberSource(source)
    const { data: request, error } = await supabaseAdmin.rpc('prepare_subscription_email', {
      p_email: email,
      p_source: entrySource,
      p_token: randomBytes(32).toString('hex'),
    })
    if (error || !request) throw new Error('Subscription preparation unavailable')
    if (request.limited) return NextResponse.json({ error: 'Please wait before requesting another email.' },
      { status: 429, headers: { 'Retry-After': String(request.retry_after) } })
    // Do not reveal whether an address was already verified: both verified
    // (skip) and pending addresses return immediately after the RPC with the
    // same body, and delivery/sent_at work happens in after() for both.
    scheduleSubscriptionDelivery(request, { email, entrySource, attribution })
    return NextResponse.json({ ok: true })

  } catch {
    // Never log subscriber addresses, verification links or provider response bodies.
    console.error('Subscription request failed; retry is safe')
    return NextResponse.json({ error: 'Email delivery could not be confirmed. Please wait a minute and try again.' }, { status: 503 })
  }
}
