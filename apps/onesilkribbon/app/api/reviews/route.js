import { supabaseAdmin } from '@osr/core/lib/supabase'
import { clientIpKey } from '@/lib/client-ip'
import { isValidUuid, readApprovedProductReviews, validateReviewInput, verifyPurchaseForOrder } from '@/lib/reviews'

const RATE_WINDOW_MS = 15 * 60 * 1000
const RATE_MAX_REQUESTS = 5
const ipBuckets = new Map()

function allowReviewSubmission(ip) {
  const now = Date.now()
  const key = ip || 'unknown'
  const recent = (ipBuckets.get(key) || []).filter(ts => now - ts < RATE_WINDOW_MS)
  if (recent.length >= RATE_MAX_REQUESTS) return false
  recent.push(now)
  ipBuckets.set(key, recent)
  if (ipBuckets.size > 500) {
    for (const [k, list] of ipBuckets) {
      if (!list.some(ts => now - ts < RATE_WINDOW_MS)) ipBuckets.delete(k)
    }
  }
  return true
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
    const ip = clientIpKey(req)
    if (!allowReviewSubmission(ip)) {
      return Response.json({ error: 'Too many review submissions. Please try again later.' }, { status: 429 })
    }

    const body = await req.json().catch(() => null)
    if (!body || typeof body !== 'object') {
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
