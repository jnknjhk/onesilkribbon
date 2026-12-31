import { verifyAdmin } from '@/admin/auth'
import { recordAdminAction } from '@/admin/lib/audit'
import { revalidateProductDetails } from '@/admin/lib/revalidate'
import { fetchAll } from '@/admin/api/_helpers'
import { errorResponse } from '@osr/core/lib/api-error'
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { isValidUuid, sanitizePhotoUrls, validateReviewInput } from '@/lib/reviews'

const VALID_STATUSES = new Set(['pending', 'approved', 'rejected'])
const DEFAULT_PAGE_SIZE = 50
const MAX_PAGE_SIZE = 200

function safeRevalidateProducts() {
  try { revalidateProductDetails() } catch {}
}

export async function GET(req) {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const { searchParams } = new URL(req.url)
    const status = searchParams.get('status') || 'all'
    const page = Math.max(1, parseInt(searchParams.get('page'), 10) || 1)
    const pageSize = Math.max(1, Math.min(MAX_PAGE_SIZE, parseInt(searchParams.get('pageSize'), 10) || DEFAULT_PAGE_SIZE))
    const from = (page - 1) * pageSize
    const to = from + pageSize - 1

    let query = supabaseAdmin
      .from('product_reviews')
      .select('id, product_id, author_name, author_location, author_email, order_number, variant_label, rating, title, body, photos, verified_purchase, status, created_at, updated_at, products(id, name, slug, collection)', { count: 'exact' })
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to)
    if (VALID_STATUSES.has(status)) query = query.eq('status', status)

    const [reviewsRes, pendingCountRes, approvedCountRes, rejectedCountRes, productsRes] = await Promise.all([
      query,
      supabaseAdmin.from('product_reviews').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
      supabaseAdmin.from('product_reviews').select('id', { count: 'exact', head: true }).eq('status', 'approved'),
      supabaseAdmin.from('product_reviews').select('id', { count: 'exact', head: true }).eq('status', 'rejected'),
      fetchAll(() => supabaseAdmin.from('products').select('id, name, slug, collection').eq('is_active', true).order('name').order('id')),
    ])
    if (reviewsRes.error) {
      if (['42P01', 'PGRST205'].includes(reviewsRes.error.code)) {
        return Response.json({ reviews: [], counts: { pending: 0, approved: 0, rejected: 0, all: 0 }, products: [], total: 0, page: 1, totalPages: 1, migrationPending: true })
      }
      throw reviewsRes.error
    }
    if (pendingCountRes.error) throw pendingCountRes.error
    if (approvedCountRes.error) throw approvedCountRes.error
    if (rejectedCountRes.error) throw rejectedCountRes.error
    if (productsRes.error) throw productsRes.error

    const pending = pendingCountRes.count || 0
    const approved = approvedCountRes.count || 0
    const rejected = rejectedCountRes.count || 0
    const counts = { pending, approved, rejected, all: pending + approved + rejected }
    const total = reviewsRes.count ?? (VALID_STATUSES.has(status) ? counts[status] : counts.all)

    return Response.json({
      reviews: reviewsRes.data || [],
      counts,
      products: productsRes.data || [],
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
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
