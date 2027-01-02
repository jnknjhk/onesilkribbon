import { createHmac, timingSafeEqual } from 'node:crypto'
import { supabaseAdmin } from '@osr/core/lib/supabase'

// Resend webhook: hard bounces and spam complaints suppress future mail to the
// address. Svix signs every delivery with RESEND_WEBHOOK_SECRET (whsec_<base64>).
const MAX_BODY_BYTES = 256 * 1024
const TIMESTAMP_TOLERANCE_SECONDS = 300
const isMissingTable = error => error?.code === 'PGRST205' || error?.code === '42P01'

function svixTimestampFresh(timestamp) {
  if (typeof timestamp !== 'string' || !/^\d{1,20}$/.test(timestamp)) return false
  const value = Number(timestamp)
  if (!Number.isSafeInteger(value)) return false
  return Math.abs(Math.floor(Date.now() / 1000) - value) <= TIMESTAMP_TOLERANCE_SECONDS
}

function parseSecret(value) {
  if (typeof value !== 'string' || !value.startsWith('whsec_')) return null
  const encoded = value.slice('whsec_'.length)
  if (!encoded || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return null
  try {
    const key = Buffer.from(encoded, 'base64')
    return key.length ? key : null
  } catch {
    return null
  }
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a))
  const right = Buffer.from(String(b))
  return left.length === right.length && timingSafeEqual(left, right)
}

function verifySvixSignature({ secret, id, timestamp, signature, body }) {
  if (!id || !timestamp || !signature) return false
  if (id.length > 256 || timestamp.length > 32 || signature.length > 4096) return false
  if (/[\s\u0000-\u001f\u007f]/.test(id) || !svixTimestampFresh(timestamp)) return false
  const expected = createHmac('sha256', secret)
    .update(`${id}.${timestamp}.${body}`)
    .digest('base64')
  const candidates = String(signature).trim().split(/\s+/).flatMap(part => {
    const comma = part.indexOf(',')
    if (comma < 1) return []
    if (part.slice(0, comma) !== 'v1') return []
    const value = part.slice(comma + 1)
    return value ? [value] : []
  })
  if (!candidates.length) return false
  let valid = false
  for (const candidate of candidates) {
    if (safeEqual(expected, candidate)) valid = true
  }
  return valid
}

function normalizeEmail(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

function recipientsFrom(data) {
  const raw = Array.isArray(data?.to) ? data.to : [data?.to ?? data?.recipient ?? data?.email]
  const out = []
  for (const value of raw) {
    const email = normalizeEmail(value)
    if (!email || email.length > 254) continue
    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) continue
    if (!out.includes(email)) out.push(email)
  }
  return out
}

// Best-effort email_log status update; the suppression row is authoritative.
async function markEmailLog(data, reason) {
  const rawId = data?.email_id ?? data?.id
  const providerId = typeof rawId === 'string' ? rawId.trim().slice(0, 200) : ''
  if (!providerId) return
  try {
    const table = supabaseAdmin.from('email_log')
    if (!table || typeof table.update !== 'function') return
    const query = table.update({
      status: 'failed',
      error: reason === 'bounced' ? 'Resend: 邮件被退回' : 'Resend: 收件人投诉',
    }).eq('provider_id', providerId)
    if (query && typeof query.then === 'function') await query
  } catch {
    // Never let log bookkeeping fail webhook processing.
  }
}

export async function POST(req) {
  const secret = parseSecret(process.env.RESEND_WEBHOOK_SECRET)
  if (!secret) {
    return Response.json({ error: 'Webhook secret is not configured' }, { status: 503 })
  }

  const headers = req?.headers
  const svixId = headers?.get?.('svix-id') || ''
  const svixTimestamp = headers?.get?.('svix-timestamp') || ''
  const svixSignature = headers?.get?.('svix-signature') || ''

  // Reject stale/replayed timestamps and oversized bodies before doing any
  // signature/JSON work. Svix timestamps are seconds since the Unix epoch.
  if (!svixTimestampFresh(svixTimestamp)) {
    return Response.json({ error: 'Webhook signature failed' }, { status: 400 })
  }
  const declaredLength = Number(headers?.get?.('content-length'))
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    return Response.json({ error: 'Invalid webhook body' }, { status: 413 })
  }

  let rawBody
  try {
    rawBody = await req.text()
  } catch {
    return Response.json({ error: 'Invalid webhook body' }, { status: 400 })
  }
  const bodyBytes = typeof rawBody === 'string' ? Buffer.byteLength(rawBody, 'utf8') : 0
  if (typeof rawBody !== 'string' || !rawBody || bodyBytes > MAX_BODY_BYTES) {
    return Response.json({ error: 'Invalid webhook body' }, { status: bodyBytes > MAX_BODY_BYTES ? 413 : 400 })
  }

  if (!verifySvixSignature({
    secret,
    id: svixId,
    timestamp: svixTimestamp,
    signature: svixSignature,
    body: rawBody,
  })) {
    return Response.json({ error: 'Webhook signature failed' }, { status: 400 })
  }

  let event
  try {
    event = JSON.parse(rawBody)
  } catch {
    return Response.json({ error: 'Invalid webhook body' }, { status: 400 })
  }
  if (!event || typeof event !== 'object' || Array.isArray(event)) {
    return Response.json({ error: 'Invalid webhook body' }, { status: 400 })
  }

  if (event.type !== 'email.bounced' && event.type !== 'email.complained') {
    return Response.json({ received: true })
  }

  // Only permanently suppress hard bounces (Permanent / Undetermined / omitted).
  // Transient soft bounces (full inbox, temporary deferral) must not blacklist
  // valid customers permanently.
  if (event.type === 'email.bounced' &&
      String(event.data?.bounce?.type || '').trim().toLowerCase() === 'transient') {
    return Response.json({ received: true, ignored: true })
  }

  const reason = event.type === 'email.bounced' ? 'bounced' : 'complained'
  const recipients = recipientsFrom(event.data)
  if (recipients.length === 0) return Response.json({ received: true })

  try {
    for (let index = 0; index < recipients.length; index++) {
      const providerEventId = recipients.length === 1 ? svixId : `${svixId}:${index + 1}`
      const result = await supabaseAdmin.from('email_suppressions').upsert({
        email: recipients[index],
        reason,
        provider_event_id: providerEventId,
      }, { onConflict: 'email' })
      const error = result?.error
      if (error) {
        if (isMissingTable(error)) {
          console.warn('[resend-webhook] email_suppressions table is not available yet; event ignored')
          return Response.json({ received: true, ignored: true })
        }
        throw error
      }
      // Best-effort sync to subscribers & legacy newsletter_subscribers so
      // hard-bounced or spam-complained addresses are immediately excluded from
      // admin subscriber views and marketing CSV exports.
      const likePattern = recipients[index].replace(/[\\%_]/g, '\\$&')
      try {
        const subTable = supabaseAdmin.from('subscribers')
        if (subTable && typeof subTable.update === 'function') {
          const upd = subTable.update({
            status: 'unsubscribed',
            verified: false,
            verify_token: null,
            token_expires_at: null,
          })
          if (typeof upd?.ilike === 'function') await upd.ilike('email', likePattern)
          else if (typeof upd?.eq === 'function') await upd.eq('email', recipients[index])
        }
      } catch { /* non-fatal: email_suppressions already recorded */ }
      try {
        const legacyTable = supabaseAdmin.from('newsletter_subscribers')
        if (legacyTable && typeof legacyTable.delete === 'function') {
          const del = legacyTable.delete()
          if (typeof del?.ilike === 'function') await del.ilike('email', likePattern)
          else if (typeof del?.eq === 'function') await del.eq('email', recipients[index])
        }
      } catch { /* non-fatal */ }
    }
    await markEmailLog(event.data, reason)
    return Response.json({ received: true })
  } catch (err) {
    console.error('[resend-webhook] failed to record suppression event:', err?.message || err)
    return Response.json({ error: 'Webhook processing failed' }, { status: 503 })
  }
}
