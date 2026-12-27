import { revalidateTag } from 'next/cache'
import { verifyAdmin } from '@/admin/auth'
import { recordAdminAction } from '@/admin/lib/audit'
import { errorResponse } from '@osr/core/lib/api-error'
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { isValidUuid, sanitizePhotoUrls, validateReviewInput } from '@/lib/reviews'
import { PRODUCT_DETAIL_CACHE_TAG } from '@/lib/product-detail-cache'

const VALID_STATUSES = new Set(['pending', 'approved', 'rejected'])

function safeRevalidateProducts() {
  try { revalidateTag(PRODUCT_DETAIL_CACHE_TAG, 'max') } catch {}
}

export async function GET(req) {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const { searchParams } = new URL(req.url)
    const status = searchParams.get('status') || 'all'
    let query = supabaseAdmin
      .from('product_reviews')
      .select('id, product_id, author_name, author_location, author_email, order_number, variant_label, rating, title, body, photos, verified_purchase, status, created_at, updated_at, products(id, name, slug, collection)')
      .order('created_at', { ascending: false })
      .limit(200)
    if (VALID_STATUSES.has(status)) query = query.eq('status', status)

    const [reviewsRes, allStatusesRes, productsRes] = await Promise.all([
      query,
      supabaseAdmin.from('product_reviews').select('status'),
      supabaseAdmin.from('products').select('id, name, slug, collection').eq('is_active', true).order('name').limit(300),
    ])
    if (reviewsRes.error) {
      if (['42P01', 'PGRST205'].includes(reviewsRes.error.code)) {
        return Response.json({ reviews: [], counts: { pending: 0, approved: 0, rejected: 0, all: 0 }, products: [], migrationPending: true })
      }
      throw reviewsRes.error
    }

    const counts = { pending: 0, approved: 0, rejected: 0, all: 0 }
    for (const row of allStatusesRes.data || []) {
      counts.all += 1
      if (Object.hasOwn(counts, row.status)) counts[row.status] += 1
    }

    return Response.json({
      reviews: reviewsRes.data || [],
      counts,
      products: productsRes.data || [],
    })
  } catch (err) {
    return errorResponse(err, { tag: 'admin-reviews-get' })
  }
}

export async function POST(req) {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const body = await req.json()
    const { value, error: validationError } = validateReviewInput(body)
    if (validationError) return Response.json({ error: validationError }, { status: 400 })

    const status = VALID_STATUSES.has(body?.status) ? body.status : 'approved'
    const verifiedPurchase = body?.verifiedPurchase !== false
    const photos = sanitizePhotoUrls(body?.photos)

    const { data, error } = await supabaseAdmin
      .from('product_reviews')
      .insert({
        ...value,
        photos,
        verified_purchase: verifiedPurchase,
        status,
      })
      .select('*')
      .single()
    if (error) throw error

    await recordAdminAction(admin, 'review.create', {
      targetType: 'product_review',
      targetId: data.id,
      detail: { productId: data.product_id, rating: data.rating, status },
    })
    safeRevalidateProducts()
    return Response.json({ success: true, review: data }, { status: 201 })
  } catch (err) {
    return errorResponse(err, { tag: 'admin-reviews-post' })
  }
}

export async function PATCH(req) {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const body = await req.json()
    const id = typeof body?.id === 'string' ? body.id.trim() : ''
    if (!isValidUuid(id)) return Response.json({ error: '无效的评价 ID' }, { status: 400 })

    const patch = { updated_at: new Date().toISOString() }
    if (VALID_STATUSES.has(body?.status)) patch.status = body.status
    if (typeof body?.verified_purchase === 'boolean') patch.verified_purchase = body.verified_purchase
    if (Array.isArray(body?.photos)) patch.photos = sanitizePhotoUrls(body.photos)

    const { data, error } = await supabaseAdmin
      .from('product_reviews')
      .update(patch)
      .eq('id', id)
      .select('*')
      .single()
    if (error) throw error

    await recordAdminAction(admin, 'review.moderate', {
      targetType: 'product_review',
      targetId: id,
      detail: { status: data.status, verified_purchase: data.verified_purchase },
    })
    safeRevalidateProducts()
    return Response.json({ success: true, review: data })
  } catch (err) {
    return errorResponse(err, { tag: 'admin-reviews-patch' })
  }
}

export async function DELETE(req) {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const { searchParams } = new URL(req.url)
    const id = (searchParams.get('id') || '').trim()
    if (!isValidUuid(id)) return Response.json({ error: '无效的评价 ID' }, { status: 400 })

    const { error } = await supabaseAdmin.from('product_reviews').delete().eq('id', id)
    if (error) throw error

    await recordAdminAction(admin, 'review.delete', { targetType: 'product_review', targetId: id })
    safeRevalidateProducts()
    return Response.json({ success: true })
  } catch (err) {
    return errorResponse(err, { tag: 'admin-reviews-delete' })
  }
}
