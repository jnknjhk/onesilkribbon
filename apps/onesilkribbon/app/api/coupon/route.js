import { computeAuthoritativeOrder } from '@/lib/order-pricing'
import { clientIpKey as sharedClientIpKey } from '@/lib/client-ip'
import { supabaseAdmin } from '@osr/core/lib/supabase'

const MAX_BODY_BYTES = 64 * 1024
const COUPON_ATTEMPTS_PER_MINUTE = 20
const COUPON_ATTEMPTS_PER_HOUR = 200

// Shared rightmost-XFF parser (lib/client-ip.js); missing/invalid headers map
// to the fixed fail-closed 'unknown' bucket.
function clientIpKey(req) {
  return typeof sharedClientIpKey === 'function' ? sharedClientIpKey(req) : 'unknown'
}

async function fingerprintIp(ip, window) {
  try {
    const bytes = new TextEncoder().encode(`osr-coupon-rate:${ip}`)
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes)
    const hex = Array.from(new Uint8Array(digest).slice(0, 16), b => b.toString(16).padStart(2, '0')).join('')
    return `coupon:ip:${hex}:${window}`
  } catch {
    return null
  }
}

// Per-IP buckets keep this public preview endpoint from being used as an
// unlimited promo-code oracle or a pricing-query amplifier.
async function consumeCouponBudget(req) {
  if (typeof supabaseAdmin === 'undefined' || typeof supabaseAdmin?.rpc !== 'function') return null
  const ip = clientIpKey(req)
  const [minuteKey, hourKey] = await Promise.all([
    fingerprintIp(ip, '1m'),
    fingerprintIp(ip, '1h'),
  ])
  if (!minuteKey || !hourKey) return null
  const buckets = [
    { key: minuteKey, limit: COUPON_ATTEMPTS_PER_MINUTE, window_seconds: 60 },
    { key: hourKey, limit: COUPON_ATTEMPTS_PER_HOUR, window_seconds: 3600 },
  ]
  try {
    const { data, error } = await supabaseAdmin.rpc('consume_checkout_budget', { p_buckets: buckets })
    if (error) {
      if (error.code === 'PGRST202' || error.code === '42883') {
        console.error('Coupon rate limit migration is not applied; continuing')
      } else {
        console.error('Coupon rate limit unavailable; continuing')
      }
      return null
    }
    if (data?.allowed !== false) return null
    const retryAfter = Math.max(1, ...(data.buckets || [])
      .filter(bucket => bucket.allowed === false)
      .map(bucket => Math.ceil(Number(bucket.retry_after) || 60)))
    return Response.json({ error: 'Too many promo code attempts. Please wait a moment and try again.' }, {
      status: 429,
      headers: { 'Retry-After': String(retryAfter), 'Cache-Control': 'no-store' },
    })
  } catch {
    console.error('Coupon rate limit unavailable; continuing')
    return null
  }
}

export async function POST(req) {
  const invalid = () => Response.json({ error: 'Invalid promo code' }, { status: 400 })
  try {
    const contentLength = Number(req?.headers?.get?.('content-length'))
    if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
      return Response.json({ error: 'Request is too large' }, { status: 413 })
    }
    const body = await req.json()
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
        typeof body.code !== 'string' || !body.code.trim() || body.code.length > 100 ||
        !Array.isArray(body.items)) return invalid()
    const limited = await consumeCouponBudget(req)
    if (limited) return limited
    const result = await computeAuthoritativeOrder({ items: body.items, couponCode: body.code, country: body.country || 'GB' })
    if (!result.ok) {
      if (Array.isArray(result.unavailable) && result.unavailable.length > 0) {
        return Response.json({ error: result.error, code: 'stock_unavailable' }, { status: 409 })
      }
      return invalid()
    }
    return Response.json({ valid: true, code: result.totals.couponCode,
      discountAmount: Number(result.totals.discount) })
  } catch {
    return invalid()
  }
}
