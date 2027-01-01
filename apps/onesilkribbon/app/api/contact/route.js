import { createHmac } from 'node:crypto'
import { clientIpKey as sharedClientIpKey } from '@/lib/client-ip'
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { escapeHtml } from '@osr/core/lib/escape-html'
import { sendEmail } from '@/lib/email'

// 和联系页输入框的 maxLength 保持一致
const MAX_LEN = { name: 100, email: 254, subject: 200, message: 5000 }
const MAX_BODY_BYTES = 64 * 1024
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

// 频率上限。这个接口不用登录、会以本站名义发邮件，不设上限就能被拿来刷：
// 给站主灌垃圾留言、或者让自动回复发到任意邮箱。按 email_log 里已经发过的记录算，
// 所以多台服务器实例之间也是同一个计数。
const ENQUIRIES_PER_HOUR = 30            // 全站每小时最多收这么多条留言
const AUTOREPLIES_PER_HOUR = 20          // 全站每小时最多发这么多封自动回复
const AUTOREPLIES_PER_ADDRESS_PER_DAY = 2 // 同一个邮箱一天最多收到这么多封自动回复
const OWNER_PER_IP_PER_10_MIN = 5        // 单个来源每 10 分钟最多提交这么多条留言
const OWNER_PER_EMAIL_PER_DAY = 3        // 同一个邮箱一天最多提交这么多条留言
const AUTOREPLIES_PER_IP_PER_HOUR = 5    // 单个来源每小时最多触发这么多封自动回复

// Shared rightmost-XFF parser (lib/client-ip.js); missing/invalid headers map
// to the fixed fail-closed 'unknown' bucket.
function clientIpKey(req) {
  return typeof sharedClientIpKey === 'function' ? sharedClientIpKey(req) : 'unknown'
}

function fingerprint(value) {
  const key = process.env.CONTACT_RATE_SALT || process.env.SUPABASE_SERVICE_KEY || 'osr-contact-rate'
  return createHmac('sha256', key).update(String(value || '')).digest('hex').slice(0, 32)
}

// Sub-addressing (+tag) must not multiply a recipient's daily budget.
function normalizeAddressKey(email) {
  const normalized = String(email || '').trim().toLowerCase()
  const at = normalized.lastIndexOf('@')
  if (at <= 0) return normalized
  return `${normalized.slice(0, at).split('+')[0]}@${normalized.slice(at + 1)}`
}

// Atomically reserve a single stage of buckets through consume_checkout_budget.
// Source (per-IP/per-email) buckets are consumed before global buckets so a
// throttled source never burns shared hourly quota; autoreply buckets are only
// consumed after the owner enquiry has been accepted.
async function consumeBuckets(specs) {
  try {
    const { data, error } = await supabaseAdmin.rpc('consume_checkout_budget', {
      p_buckets: specs.map(bucket => ({
        key: bucket.key, limit: bucket.limit, window_seconds: bucket.window_seconds,
      })),
    })
    if (error) {
      if (error.code === 'PGRST202' || error.code === '42883') {
        console.error('[contact] 频率限制迁移尚未应用，回退到邮件记录计数')
      } else {
        console.error('[contact] 频率限制计数失败，回退到邮件记录计数:', error.message || error.code || 'unknown')
      }
      return null
    }
    const results = Array.isArray(data?.buckets)
      ? new Map(data.buckets.map(bucket => [bucket.key, bucket]))
      : null
    let allowed = data?.allowed !== false
    let retryAfter = 0
    for (const spec of specs) {
      const bucket = results?.get(spec.key)
      if (bucket?.allowed !== false) continue
      allowed = false
      retryAfter = Math.max(retryAfter, Math.ceil(Number(bucket.retry_after) || 1))
    }
    if (!allowed && !retryAfter) {
      for (const bucket of data?.buckets || []) {
        if (bucket?.allowed === false) retryAfter = Math.max(retryAfter, Math.ceil(Number(bucket.retry_after) || 1))
      }
    }
    return { allowed, retryAfter: allowed ? 0 : (retryAfter || 3600) }
  } catch (err) {
    console.error('[contact] 频率限制计数异常，回退到邮件记录计数:', err?.message || 'unknown')
    return null
  }
}

async function consumeContactBudget({ req, email }) {
  const ipKey = fingerprint(`ip:${clientIpKey(req)}`)
  const emailKey = fingerprint(`email:${normalizeAddressKey(email)}`)
  const ownerSource = [
    { key: `contact:owner:ip:${ipKey}:10m`, limit: OWNER_PER_IP_PER_10_MIN, window_seconds: 600 },
    { key: `contact:owner:email:${emailKey}:24h`, limit: OWNER_PER_EMAIL_PER_DAY, window_seconds: 86400 },
  ]
  const ownerGlobal = [
    { key: 'contact:owner:1h', limit: ENQUIRIES_PER_HOUR, window_seconds: 3600 },
  ]
  const replySource = [
    { key: `contact:autoreply:email:${emailKey}:24h`, limit: AUTOREPLIES_PER_ADDRESS_PER_DAY, window_seconds: 86400 },
    { key: `contact:autoreply:ip:${ipKey}:1h`, limit: AUTOREPLIES_PER_IP_PER_HOUR, window_seconds: 3600 },
  ]
  const replyGlobal = [
    { key: 'contact:autoreply:1h', limit: AUTOREPLIES_PER_HOUR, window_seconds: 3600 },
  ]

  const ownerSourceResult = await consumeBuckets(ownerSource)
  if (!ownerSourceResult) return countFallbackBudget(email)
  if (!ownerSourceResult.allowed) {
    return { ownerAllowed: false, replyAllowed: false, retryAfter: ownerSourceResult.retryAfter }
  }
  const ownerGlobalResult = await consumeBuckets(ownerGlobal)
  if (!ownerGlobalResult) return countFallbackBudget(email)
  if (!ownerGlobalResult.allowed) {
    return { ownerAllowed: false, replyAllowed: false, retryAfter: ownerGlobalResult.retryAfter }
  }
  const replySourceResult = await consumeBuckets(replySource)
  if (!replySourceResult) return countFallbackBudget(email)
  if (!replySourceResult.allowed) {
    return { ownerAllowed: true, replyAllowed: false, retryAfter: 0 }
  }
  const replyGlobalResult = await consumeBuckets(replyGlobal)
  if (!replyGlobalResult) return countFallbackBudget(email)
  return {
    ownerAllowed: true,
    replyAllowed: replyGlobalResult.allowed,
    retryAfter: replyGlobalResult.allowed ? 0 : replyGlobalResult.retryAfter,
  }
}

// Migration rollback window: keep the old email_log counts as a fallback.
async function countFallbackBudget(email) {
  const HOUR = 60 * 60 * 1000
  const [enquiriesLastHour, repliesLastHour, repliesToAddress] = await Promise.all([
    countRecent({ kind: 'contact', sinceMs: HOUR }),
    countRecent({ kind: 'contact_autoreply', sinceMs: HOUR }),
    countRecent({ kind: 'contact_autoreply', sinceMs: 24 * HOUR, to: email }),
  ])
  return {
    ownerAllowed: enquiriesLastHour < ENQUIRIES_PER_HOUR,
    replyAllowed: repliesLastHour < AUTOREPLIES_PER_HOUR && repliesToAddress < AUTOREPLIES_PER_ADDRESS_PER_DAY,
    retryAfter: 3600,
  }
}

// 最近一段时间内某类邮件发了多少封。查询出错（比如 email_log 表还没建）时按 0 算——
// 宁可放过，也不能因为计数查不了就把真实客户的留言挡在外面。
async function countRecent({ kind, sinceMs, to }) {
  let query = supabaseAdmin
    .from('email_log')
    .select('id', { count: 'exact', head: true })
    .eq('kind', kind)
    .gte('created_at', new Date(Date.now() - sinceMs).toISOString())
  if (to) query = query.eq('to_email', to)
  const { count, error } = await query
  if (error) {
    console.error('[contact] 发信计数查询失败（按 0 处理）:', error.message)
    return 0
  }
  return count || 0
}

// 自动回复会发到表单里填的任意邮箱，所以邮件里不能出现对方能控制的内容——
// 否则别人可以借本站的发件地址，给任何人发一封写着他想写的话的邮件。
// 称呼只保留名字第一个词里的字母，没有就不带称呼。
function greetingName(name) {
  const first = String(name).trim().split(/\s+/)[0] || ''
  return first.replace(/[^\p{L}\p{M}'’-]/gu, '').slice(0, 30)
}

// 邮件标题是纯文本，去掉换行等控制字符
const oneLine = (s) => String(s).replace(/[\u0000-\u001F\u007F]+/g, ' ').trim()

function siteBase() {
  try { return new URL(process.env.NEXT_PUBLIC_SITE_URL || 'https://onesilkribbon.com').origin }
  catch { return 'https://onesilkribbon.com' }
}

async function readJsonBody(req, maxBytes) {
  const contentLength = Number(req?.headers?.get?.('content-length'))
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    return { error: 'Request is too large', status: 413 }
  }
  let body
  if (typeof req?.text === 'function') {
    let raw
    try { raw = await req.text() } catch {
      return { error: 'Invalid request body', status: 400 }
    }
    if (Buffer.byteLength(raw, 'utf8') > maxBytes) {
      return { error: 'Request is too large', status: 413 }
    }
    try { body = JSON.parse(raw) } catch {
      return { error: 'Invalid request body', status: 400 }
    }
  } else {
    try { body = await req.json() } catch {
      return { error: 'Invalid request body', status: 400 }
    }
    try {
      if (Buffer.byteLength(JSON.stringify(body ?? null), 'utf8') > maxBytes) {
        return { error: 'Request is too large', status: 413 }
      }
    } catch {
      return { error: 'Invalid request body', status: 400 }
    }
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'Invalid request body', status: 400 }
  }
  return { body }
}

async function isSuppressed(email) {
  try {
    const table = typeof supabaseAdmin?.from === 'function' ? supabaseAdmin.from('email_suppressions') : null
    if (!table || typeof table.select !== 'function') return false
    const { data, error } = await table.select('email').eq('email', email).maybeSingle()
    if (error) {
      if (error.code === 'PGRST205' || error.code === '42P01') return false
      return false
    }
    return Boolean(data)
  } catch {
    return false
  }
}

export async function POST(req) {
  const parsed = await readJsonBody(req, MAX_BODY_BYTES)
  if (parsed.error) {
    return Response.json({ error: parsed.error }, { status: parsed.status })
  }
  try {
    const body = parsed.body
    const name    = String(body.name    ?? '').trim()
    const email   = String(body.email   ?? '').trim().toLowerCase()
    const subject = String(body.subject ?? '').trim()
    const message = String(body.message ?? '').trim()

    // 蜜罐：页面上藏起来的 website 字段，真人看不到也不会填，自动脚本会把所有输入框都填上。
    // 假装发送成功，不给脚本任何反馈。
    if (body.website) return Response.json({ success: true })

    if (!name || !email || !message) {
      return Response.json({ error: 'Please fill in all required fields' }, { status: 400 })
    }
    if (!EMAIL_RE.test(email)) {
      return Response.json({ error: 'Please enter a valid email address' }, { status: 400 })
    }
    if (name.length > MAX_LEN.name || email.length > MAX_LEN.email ||
        subject.length > MAX_LEN.subject || message.length > MAX_LEN.message) {
      return Response.json({ error: 'Your message is too long — please shorten it and try again' }, { status: 400 })
    }

    const budget = await consumeContactBudget({ req, email })
    if (!budget.ownerAllowed) {
      console.error('[contact] 留言频率上限已触发，拒绝本次提交')
      return Response.json({
        error: "We're receiving a lot of messages right now. Please email us directly at song@onesilkribbon.com.",
      }, {
        status: 429,
        headers: { 'Retry-After': String(budget.retryAfter || 3600), 'Cache-Control': 'no-store' },
      })
    }

    // Email to owner — 所有用户填写的内容都先转义
    const site = siteBase()
    const host = site.replace(/^https?:\/\//, '')
    const ownerHtml = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
      body{margin:0;padding:0;background:#F7F3EE;font-family:'Georgia',serif}
      .wrapper{max-width:600px;margin:0 auto;background:#fff}
      .header{background:#1C1714;padding:32px 40px;text-align:center}
      .header h1{color:#F7F3EE;font-size:20px;font-weight:300;letter-spacing:.3em;margin:0;text-transform:uppercase}
      .body{padding:40px}
      .label{font-size:10px;letter-spacing:.2em;text-transform:uppercase;color:#9A8878;margin-bottom:4px}
      .value{font-size:14px;color:#1C1714;margin-bottom:20px;line-height:1.7}
      .message{background:#F7F3EE;padding:20px;font-size:14px;color:#4a4039;line-height:1.9;white-space:pre-wrap}
      .footer{background:#F7F3EE;padding:20px 40px;text-align:center;font-size:11px;color:#9A8878}
    </style></head>
    <body><div class="wrapper">
      <div class="header"><h1>New Enquiry</h1></div>
      <div class="body">
        <p class="label">From</p><p class="value">${escapeHtml(name)} &lt;${escapeHtml(email)}&gt;</p>
        <p class="label">Subject</p><p class="value">${escapeHtml(subject || 'Website Enquiry')}</p>
        <p class="label">Message</p>
        <div class="message">${escapeHtml(message).replace(/\n/g, '<br>')}</div>
      </div>
      <div class="footer">Sent via ${escapeHtml(host)} contact form</div>
    </div></body></html>`

    // Auto-reply to customer — 除了过滤过的称呼，不含任何用户填写的内容（见 greetingName）
    const greet = greetingName(name)
    const replyHtml = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
      body{margin:0;padding:0;background:#F7F3EE;font-family:'Georgia',serif}
      .wrapper{max-width:600px;margin:0 auto;background:#fff}
      .header{background:#1C1714;padding:32px 40px;text-align:center}
      .header h1{color:#F7F3EE;font-size:22px;font-weight:300;letter-spacing:.3em;margin:0;text-transform:uppercase}
      .header p{color:#B89B6A;font-size:11px;letter-spacing:.2em;margin:8px 0 0;text-transform:uppercase}
      .body{padding:48px 40px;text-align:center}
      .text{font-size:14px;color:#4a4039;line-height:1.9;margin-bottom:24px}
      .footer{background:#F7F3EE;padding:24px 40px;text-align:center}
      .footer p{font-size:11px;color:#9A8878;line-height:1.8;margin:0}
      .footer a{color:#B89B6A;text-decoration:none}
    </style></head>
    <body><div class="wrapper">
      <div class="header"><h1>One Silk Ribbon</h1><p>Handcrafted Mulberry Silk</p></div>
      <div class="body">
        <p style="font-family:'Georgia',serif;font-size:28px;font-style:italic;color:#1C1714;font-weight:300;margin-bottom:16px">Thank you${greet ? `, ${escapeHtml(greet)}` : ''}</p>
        <p class="text">We have received your message and will get back to you within 2 working days.</p>
        <p class="text" style="font-size:13px;color:#9A8878">If your enquiry is urgent, please email us directly at<br><a href="mailto:song@onesilkribbon.com" style="color:#B89B6A">song@onesilkribbon.com</a></p>
      </div>
      <div class="footer">
        <p><a href="${escapeHtml(site)}">${escapeHtml(host)}</a> · <a href="mailto:song@onesilkribbon.com">song@onesilkribbon.com</a></p>
        <p style="margin-top:8px">© ${new Date().getFullYear()} One Silk Ribbon. All rights reserved.</p>
        <p style="margin-top:4px">One Silk Ribbon is a trading name of Jinan Yuanmi Trading Co., Ltd. · UK VAT No. GB511227635</p>
        <p style="margin-top:8px"><a href="${escapeHtml(site)}/shipping-returns">Shipping &amp; Returns</a> · <a href="${escapeHtml(site)}/privacy">Privacy Policy</a> · <a href="${escapeHtml(site)}/terms">Terms of Service</a></p>
      </div>
    </div></body></html>`

    // 之前这两个 fetch 的响应完全没检查——Resend 返回错误也会被当成发送成功，
    // 客户看到"已收到你的留言"，而你那边其实什么都没收到。现在逐封检查并落库。
    async function send({ to, replyTo, subject: subj, html, kind }) {
      try {
        await sendEmail({ to, replyTo, subject: subj, html, kind })
        return true
      } catch {
        return false
      }
    }

    // 超过上限或邮箱已在退信/投诉抑制名单中时跳过自动回复，留言照常送到站主；
    // 对客户的响应保持一样，不让刷接口的人看出差异
    const suppressed = budget.replyAllowed ? await isSuppressed(email) : false
    const sendReply = budget.replyAllowed && !suppressed
    if (!budget.replyAllowed) console.error('[contact] 自动回复已达频率上限，本次跳过', { scope: 'autoreply', limited: true })

    const [ownerSent, replySent] = await Promise.all([
      send({ to: 'song@onesilkribbon.com', replyTo: email, subject: oneLine(`New Enquiry: ${subject || 'Website Contact'} — ${name}`), html: ownerHtml, kind: 'contact' }),
      sendReply
        ? send({ to: email, subject: 'We received your message — One Silk Ribbon', html: replyHtml, kind: 'contact_autoreply' })
        : Promise.resolve(true),
    ])

    // 给站主的那封才是关键——它没发出去就等于这条留言丢了，必须让客户知道
    if (!ownerSent) {
      return Response.json({ error: 'Failed to send message' }, { status: 500 })
    }
    // 自动回复失败不影响留言本身已送达，不用打扰客户
    if (!replySent) console.error('[contact] 自动回复发送失败，但留言已送达站主')

    // 把留言同步落库到 contact_enquiries，并记录客户首次录入方式与站外渠道（均非阻断）。
    try {
      const table = typeof supabaseAdmin?.from === 'function' ? supabaseAdmin.from('contact_enquiries') : null
      if (table && typeof table.insert === 'function') {
        const { error: saveErr } = await table.insert({
          email,
          name,
          subject: subject || null,
          message,
        })
        if (saveErr && saveErr.code !== 'PGRST205' && saveErr.code !== '42P01') {
          console.error('[contact] 留言落库失败:', saveErr.code || 'unknown')
        }
      }
    } catch {
      console.error('[contact] 留言落库异常（邮件已送达）')
    }
    try {
      const mod = await import('@/lib/customer-acquisition')
      if (typeof mod?.recordCustomerAcquisition === 'function') {
        await mod.recordCustomerAcquisition({
          email,
          entrySource: 'contact',
          attribution: body.attribution,
        })
      }
    } catch { /* non-fatal */ }

    return Response.json({ success: true })
  } catch (err) {
    console.error('Contact form error:', err)
    return Response.json({ error: 'Failed to send message' }, { status: 500 })
  }
}
