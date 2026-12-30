import { supabaseAdmin } from '@osr/core/lib/supabase'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function isValidUuid(value) {
  return typeof value === 'string' && UUID_RE.test(value.trim())
}

export function sanitizePhotoUrls(photos) {
  if (!Array.isArray(photos)) return []
  return photos
    .map(item => (typeof item === 'string' ? item.trim() : ''))
    .filter(url => url && (/^https:\/\//i.test(url) || (url.startsWith('/') && !url.startsWith('//'))))
    .slice(0, 4)
}

export function validateReviewInput(input = {}) {
  const productId = typeof input.productId === 'string' ? input.productId.trim() : ''
  const authorName = typeof input.authorName === 'string' ? input.authorName.trim() : ''
  const authorLocation = typeof input.authorLocation === 'string' ? input.authorLocation.trim().slice(0, 80) : ''
  const authorEmail = typeof input.authorEmail === 'string' ? input.authorEmail.trim().toLowerCase().slice(0, 200) : ''
  const orderNumber = typeof input.orderNumber === 'string' ? input.orderNumber.trim().toUpperCase().slice(0, 64) : ''
  const variantLabel = typeof input.variantLabel === 'string' ? input.variantLabel.trim().slice(0, 120) : ''
  const title = typeof input.title === 'string' ? input.title.trim().slice(0, 140) : ''
  const body = typeof input.body === 'string' ? input.body.trim() : ''
  const rating = Number(input.rating)
  const photos = sanitizePhotoUrls(input.photos)

  if (!isValidUuid(productId)) return { error: 'Invalid product.' }
  if (!authorName || authorName.length > 80) return { error: 'Please enter your name (1–80 characters).' }
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return { error: 'Rating must be between 1 and 5.' }
  if (body.length < 3 || body.length > 2000) return { error: 'Please write a review (3–2000 characters).' }
  if (authorEmail && !EMAIL_RE.test(authorEmail)) return { error: 'Please enter a valid email address.' }

  return {
    value: {
      product_id: productId,
      author_name: authorName,
      author_location: authorLocation || null,
      author_email: authorEmail || null,
      order_number: orderNumber || null,
      variant_label: variantLabel || null,
      rating,
      title: title || null,
      body,
      photos,
    },
  }
}

export function summarizeReviews(rows = []) {
  const list = Array.isArray(rows) ? rows : []
  if (list.length === 0) return { reviews: [], reviewCount: 0, averageRating: 0 }
  const sum = list.reduce((acc, row) => acc + (Number(row.rating) || 0), 0)
  return {
    reviews: list,
    reviewCount: list.length,
    averageRating: Math.round((sum / list.length) * 10) / 10,
  }
}

export async function readApprovedProductReviews(productId, db = supabaseAdmin) {
  if (!isValidUuid(productId)) return { reviews: [], reviewCount: 0, averageRating: 0 }
  const { data, error } = await db
    .from('product_reviews')
    .select('id, product_id, author_name, author_location, variant_label, rating, title, body, photos, verified_purchase, created_at')
    .eq('product_id', productId)
    .eq('status', 'approved')
    .order('created_at', { ascending: false })
    .limit(50)
  if (error) {
    // Gracefully degrade before migration is applied.
    if (['42P01', 'PGRST205'].includes(error.code)) {
      return { reviews: [], reviewCount: 0, averageRating: 0 }
    }
    throw error
  }
  return summarizeReviews(data || [])
}

export async function verifyPurchaseForOrder(orderNumber, authorEmail = '', productId = '', db = supabaseAdmin) {
  if (!orderNumber) return false
  const cleanEmail = String(authorEmail || '').trim().toLowerCase()
  if (!cleanEmail) return false
  const { data, error } = await db
    .from('orders')
    .select('id, status, customer_email')
    .eq('order_number', orderNumber)
    .in('status', ['paid', 'shipped', 'delivered'])
    .maybeSingle()
  if (error || !data || !data.customer_email) return false
  if (String(data.customer_email).trim().toLowerCase() !== cleanEmail) return false
  if (productId && isValidUuid(productId) && data.id) {
    const { data: item, error: itemError } = await db
      .from('order_items')
      .select('id')
      .eq('order_id', data.id)
      .eq('product_id', productId)
      .limit(1)
      .maybeSingle()
    if (itemError || !item) return false
  }
  return true
}
