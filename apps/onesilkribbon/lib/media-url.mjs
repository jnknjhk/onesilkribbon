// The VPS exposes Storage under the storefront origin. Its loopback endpoint
// is for server-side requests only and must never become a customer's URL.
export const MEDIA_PATH = '/storage/v1/object/public/media/'
const SITE = 'https://onesilkribbon.com'
const legacyOrigins = ['http://127.0.0.1:8100', 'http://localhost:8100']

export function mediaOrigin(storage = process.env.NEXT_PUBLIC_SUPABASE_URL, site = process.env.NEXT_PUBLIC_SITE_URL) {
  if (!site && storage && process.env.NODE_ENV !== 'production') site = storage
  const storefront = new URL(site || SITE)
  if ([SITE, 'https://www.onesilkribbon.com'].includes(storefront.origin)) return SITE
  const url = new URL(storage || storefront.origin)
  const local = host => ['localhost','127.0.0.1','[::1]'].includes(host)
  if (local(url.hostname) && local(storefront.hostname) && process.env.NODE_ENV !== 'production') return url.origin
  if (url.protocol !== 'https:' || local(url.hostname)) {
    if (storefront.protocol === 'https:' && !local(storefront.hostname)) return storefront.origin
    throw new Error('A public media origin is required')
  }
  return url.origin
}

export function publicMediaUrl(path) {
  return mediaOrigin() + MEDIA_PATH + path
}

// Only translate known legacy public bucket URLs, never arbitrary article text,
// signed URLs, third-party hosts or other buckets.
export function normalizeMediaUrl(value) {
  if (typeof value !== 'string') return value
  for (const origin of legacyOrigins) {
    if (value.startsWith(origin + MEDIA_PATH)) return mediaOrigin() + value.slice(origin.length)
  }
  return value
}

export function mediaReferences(value) {
  const url = normalizeMediaUrl(value)
  const base = mediaOrigin()
  if (!url?.startsWith(base + MEDIA_PATH)) return [value]
  const path = url.slice(base.length)
  return [...new Set([value, url, ...legacyOrigins.map(origin => origin + path)])]
}

export function normalizeProductMedia(row) {
  if (!row) return row
  const result = { ...row }
  if (Array.isArray(row.images)) result.images = row.images.map(normalizeMediaUrl)
  if (Array.isArray(row.attribute_config)) {
    result.attribute_config = row.attribute_config.map(attr => Array.isArray(attr?.options) ? {
      ...attr, options: attr.options.map(o => o?.image ? { ...o, image:normalizeMediaUrl(o.image) } : o),
    } : attr)
  }
  return result
}
