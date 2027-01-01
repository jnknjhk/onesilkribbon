import { api } from '../../lib/api'

export function copySuffix(random = globalThis.crypto) {
  try {
    const uuid = random?.randomUUID?.()
    if (uuid) return String(uuid).replace(/-/g, '').slice(0, 8)
  } catch {}
  return (Date.now().toString(36) + Math.random().toString(36).slice(2)).slice(-10)
}

// RFC 4122 v4 request id matching the server's product_save_requests key.
// Kept local to the duplicate flow so retries reuse the same id and the server
// returns the already-created product instead of inserting a duplicate.
export function duplicateRequestId(random = globalThis.crypto) {
  try {
    const uuid = random?.randomUUID?.()
    if (uuid) return String(uuid).toLowerCase()
  } catch {}
  try {
    if (random?.getRandomValues) {
      const bytes = new Uint8Array(16)
      random.getRandomValues(bytes)
      bytes[6] = (bytes[6] & 0x0f) | 0x40
      bytes[8] = (bytes[8] & 0x3f) | 0x80
      const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
    }
  } catch {}
  const hex = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20)}`
}

export function buildDuplicateBody(p, skus, suffix = copySuffix(), requestId = duplicateRequestId()) {
  const nameSuffix = ' (Copy)'
  const rawName = String(p?.name || 'Product').trim()
  const safeName = rawName.length + nameSuffix.length <= 200
    ? `${rawName}${nameSuffix}`
    : `${rawName.slice(0, Math.max(1, 200 - nameSuffix.length)).trimEnd()}${nameSuffix}`
  const slugSuffix = `-copy-${suffix}`
  const rawSlug = String(p?.slug || 'product').trim().toLowerCase()
  const maxSlugBase = Math.max(1, 80 - slugSuffix.length)
  const slugBase = rawSlug.slice(0, maxSlugBase).replace(/-+$/g, '') || 'product'
  return {
    action: 'create',
    request_id: requestId,
    product: {
      name: safeName,
      slug: `${slugBase}${slugSuffix}`,
      description: typeof p?.description === 'string' ? p.description : '',
      care_instructions: p.care_instructions ?? null,
      collection: p.collection,
      is_active: false,
      is_featured: false,
      sort_order: p.sort_order || 0,
      images: Array.isArray(p?.images) ? p.images : [],
      attribute_config: Array.isArray(p?.attribute_config) ? p.attribute_config : [],
      specifications: Array.isArray(p?.specifications) ? p.specifications : [],
      // Backend admin_save_product copies admin_sku_costs from this product id.
      ...(p.id ? { duplicate_from: p.id } : {}),
    },
    // 以前复制时没带 colour / width_mm / length_m，属性里没写这几项的 SKU 复制出来就丢了
    skus: (skus || []).map(k => ({
      attributes: k?.attributes && typeof k.attributes === 'object' && !Array.isArray(k.attributes) ? k.attributes : {},
      colour: k.colour, colour_hex: k.colour_hex,
      width_mm: k.width_mm, length_m: k.length_m,
      price_gbp: k.price_gbp, stock_qty: k.stock_qty, is_active: k.is_active,
      images: Array.isArray(k?.images) ? k.images : [],
    })),
  }
}

// Pending duplicate attempts keyed by source product id. A lost response is
// ambiguous (the copy may already exist), so manual retries must reuse the
// same request_id and slug until the server confirms success or a definite
// rejection. Cleared on success, definite error or explicit abandonment.
const pendingDuplicates = new Map()

export function clearDuplicateAttempt(id) {
  pendingDuplicates.delete(String(id))
}

// 复制：读完整商品 + 全部 SKU（含已停用的），新建一个下架的副本
// 成本通过 product.duplicate_from 交给后端从原商品复制。
// 请求编号在整次复制中保持不变：响应丢失时自动/手动重试是幂等的；
// 只有明确收到网址冲突 409 时才换一个新的网址后缀重新创建。
export async function duplicateProduct(id, retriedVerification = false) {
  const sourceKey = String(id)
  const { product: p, skus } = await api(`/api/admin/products?id=${id}`)
  const sourceUpdatedAt = p?.updated_at ?? null
  let attempt = pendingDuplicates.get(sourceKey)
  if (attempt && sourceUpdatedAt !== null && attempt.sourceUpdatedAt !== sourceUpdatedAt) {
    pendingDuplicates.delete(sourceKey)
    attempt = null
  }
  const hadPending = Boolean(attempt)
  if (!attempt) {
    attempt = { requestId: duplicateRequestId(), suffix: copySuffix(), sourceUpdatedAt }
    pendingDuplicates.set(sourceKey, attempt)
  }
  let res
  let slugRetried = false
  let ambiguousRetried = false
  for (;;) {
    try {
      res = await api('/api/admin/products', {
        method: 'POST',
        body: buildDuplicateBody(p, skus, attempt.suffix, attempt.requestId),
      })
      break
    } catch (error) {
      // A random suffix can still collide with a manually chosen URL once; retry with a fresh suffix.
      const slugCollision = error?.status === 409 && /网址|slug/i.test(error?.message || '')
      if (slugCollision) {
        if (slugRetried) { pendingDuplicates.delete(sourceKey); throw error }
        slugRetried = true
        attempt.suffix = copySuffix()
        continue
      }
      // A lost response is ambiguous: retry with the SAME request_id and slug so
      // an already-created copy is returned instead of duplicated. Keep the
      // pending attempt for a later manual retry too.
      if (typeof error?.status !== 'number') {
        if (ambiguousRetried) throw error
        ambiguousRetried = true
        continue
      }
      pendingDuplicates.delete(sourceKey)
      throw error
    }
  }
  if (!res?.id) throw new Error(res?.error || '复制失败')
  if (hadPending) {
    try {
      await api(`/api/admin/products?id=${res.id}`)
    } catch (error) {
      if (error?.status === 404 && !retriedVerification) {
        pendingDuplicates.delete(sourceKey)
        return duplicateProduct(id, true)
      }
      throw error
    }
  }
  pendingDuplicates.delete(sourceKey)
  const internalName = typeof p.internal_name === 'string' ? p.internal_name.trim() : ''
  if (internalName) {
    try {
      await api('/api/admin/products', { method: 'PATCH', body: { id: res.id, internal_name: internalName } })
    } catch {}
  }
  return res.id
}
