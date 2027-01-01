import { createHmac } from 'node:crypto'
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { clientIpKey } from '@/lib/client-ip'
import { isValidUuid, readApprovedProductReviews, validateReviewInput, verifyPurchaseForOrder } from '@/lib/reviews'

const MAX_BODY_BYTES = 64 * 1024
const RATE_WINDOW_MS = 15 * 60 * 1000
const RATE_MAX_REQUESTS = 5
const GLOBAL_REVIEWS_PER_HOUR = 30
const ipBuckets = new Map()

function allowReviewFallback(ip) {
  const now = Date.now()
  const key = ip || 'unknown'
  const recent = (ipBuckets.get(key) || []).filter(ts => now - ts < RATE_WINDOW_MS)
  if (recent.length >= RATE_MAX_REQUESTS) return { allowed: false, retryAfter: 900 }
  recent.push(now)
  ipBuckets.set(key, recent)
  if (ipBuckets.size > 500) {
    for (const [k, list] of ipBuckets) {
      if (!list.some(ts => now - ts < RATE_WINDOW_MS)) ipBuckets.delete(k)
    }
  }
  return { allowed: true, retryAfter: 0 }
}

function fingerprintIp(ip) {
  const key = process.env.REVIEW_RATE_SALT || process.env.SUPABASE_SERVICE_KEY || 'osr-review-rate'
  return createHmac('sha256', key).update(`ip:${ip || 'unknown'}`).digest('hex').slice(0, 32)
}

async function consumeReviewBudget(ip) {
  if (typeof supabaseAdmin?.rpc !== 'function') return allowReviewFallback(ip)
  try {
    const ipHash = fingerprintIp(ip)
    const { data: source, error: sourceErr } = await supabaseAdmin.rpc('consume_checkout_budget', {
      p_buckets: [{ key: `review:ip:${ipHash}:15m`, limit: RATE_MAX_REQUESTS, window_seconds: 900 }],
    })
    if (sourceErr) return allowReviewFallback(ip)
    if (source?.allowed === false) {
      const retryAfter = Math.max(1, ...(source.buckets || [])
        .filter(b => b?.allowed === false)
        .map(b => Math.ceil(Number(b.retry_after) || 900)))
      return { allowed: false, retryAfter }
    }
    const { data: global, error: globalErr } = await supabaseAdmin.rpc('consume_checkout_budget', {
      p_buckets: [{ key: 'review:global:1h', limit: GLOBAL_REVIEWS_PER_HOUR, window_seconds: 3600 }],
    })
    if (globalErr) return allowReviewFallback(ip)
    if (global?.allowed === false) {
      const retryAfter = Math.max(1, ...(global.buckets || [])
        .filter(b => b?.allowed === false)
        .map(b => Math.ceil(Number(b.retry_after) || 3600)))
      return { allowed: false, retryAfter }
    }
    return { allowed: true, retryAfter: 0 }
  } catch {
    return allowReviewFallback(ip)
  }
}

export async function GET(req) {
  try {
    const { searchParams } = new URL(req.url)
    const productId = searchParams.get('productId') || ''
    if (!isValidUuid(productId)) {
      return Response.json({ error: 'Invalid productId' }, { status: 400 })
    }
    const summary = await readApprovedProductReviews(productId)
    return Response.json(summary, {
      headers: { 'Cache-Control': 'public, max-age=60, stale-while-revalidate=300' },
    })
  } catch (err) {
    console.error('[reviews:GET]', err?.message || err)
    return Response.json({ error: 'Unable to load reviews' }, { status: 500 })
  }
}

export async function POST(req) {
  try {
    const contentLength = Number(req?.headers?.get?.('content-length'))
    if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
      return Response.json({ error: 'Request is too large' }, { status: 413 })
    }

    const ip = clientIpKey(req)
    const budget = await consumeReviewBudget(ip)
    if (!budget.allowed) {
      return Response.json({ error: 'Too many review submissions. Please try again later.' }, {
        status: 429,
        headers: { 'Retry-After': String(budget.retryAfter || 900), 'Cache-Control': 'no-store' },
      })
    }

    let body = null
    if (typeof req?.text === 'function') {
      const raw = await req.text().catch(() => null)
      if (raw === null) return Response.json({ error: 'Invalid request body' }, { status: 400 })
      if (Buffer.byteLength(raw, 'utf8') > MAX_BODY_BYTES) {
        return Response.json({ error: 'Request is too large' }, { status: 413 })
      }
      try { body = JSON.parse(raw) } catch { body = null }
    } else {
      body = await req.json().catch(() => null)
      if (body && Buffer.byteLength(JSON.stringify(body), 'utf8') > MAX_BODY_BYTES) {
        return Response.json({ error: 'Request is too large' }, { status: 413 })
      }
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return Response.json({ error: 'Invalid request body' }, { status: 400 })
    }
    // Silent honeypot for automated bots
    if (typeof body.website === 'string' && body.website.trim()) {
      return Response.json({ ok: true, status: 'pending' }, { status: 201 })
    }

    const { value, error: validationError } = validateReviewInput(body)
    if (validationError) {
      return Response.json({ error: validationError }, { status: 400 })
    }

    const { data: product, error: prodError } = await supabaseAdmin
      .from('products')
      .select('id')
      .eq('id', value.product_id)
      .eq('is_active', true)
      .maybeSingle()
    if (prodError || !product) {
      return Response.json({ error: 'Product not found' }, { status: 404 })
    }

    const verifiedPurchase = value.order_number
      ? await verifyPurchaseForOrder(value.order_number, value.author_email || '', value.product_id)
      : false

    const { data: inserted, error: insertError } = await supabaseAdmin
      .from('product_reviews')
      .insert({
        ...value,
        photos: [], // Public submissions stay text-only; studio adds verified photos in admin
        verified_purchase: verifiedPurchase,
        status: 'pending',
      })
      .select('id, status')
      .single()

    if (insertError) throw insertError
    return Response.json({ ok: true, id: inserted.id, status: inserted.status }, { status: 201 })
  } catch (err) {
    console.error('[reviews:POST]', err?.message || err)
    return Response.json({ error: 'Unable to submit review right now.' }, { status: 500 })
  }
}
