import { normalizeMediaUrl } from '../lib/media-url.mjs'

export const SITE = 'https://onesilkribbon.com'
export const IMAGE_FORMAT = /\.(?:png|jpe?g|avif)$/i
const SITE_ORIGINS = new Set([SITE, 'https://www.onesilkribbon.com'])
const STORAGE_PATH = /^\/storage\/v1\/object\/public\/([^/]+)\/(.+)$/

// displayImageUrl() looks up own-site media by pathname and third-party media
// by full URL, so the manifest key must use the same form the storefront sends.
export function classifyImageSource(input, { host, buckets, externalHosts }) {
  try {
    const normalized = typeof input === 'string' ? normalizeMediaUrl(input) : input
    const url = new URL(normalized, SITE)
    if (!IMAGE_FORMAT.test(url.pathname)) return {}
    const storage = url.pathname.match(STORAGE_PATH)
    if (storage && buckets.has(storage[1])) {
      return { key: SITE_ORIGINS.has(url.origin) ? url.pathname : url.href }
    }
    if (SITE_ORIGINS.has(url.origin)) return {}
    if (url.protocol === 'https:' && (externalHosts.has(url.hostname) || url.origin === host)) {
      return { key: url.href }
    }
    return { skippedHost: url.hostname }
  } catch {
    // Non-URL strings are also present in these JSON fields.
    return {}
  }
}

export function storageObject(source) {
  try {
    const url = new URL(source, SITE)
    const match = url.pathname.match(STORAGE_PATH)
    if (!match) return null
    return {
      bucket: match[1],
      path: match[2].split('/').map(part => decodeURIComponent(part)).join('/'),
    }
  } catch {
    return null
  }
}

// Preserve existing mappings unless --prune was explicitly requested; a normal
// --apply must not delete legacy entries that the inventory scan cannot see.
export function selectManifestEntries(manifest, candidates, prune = false) {
  return Object.entries(manifest)
    .filter(([source]) => !prune || candidates.has(source))
    .sort(([a], [b]) => a.localeCompare(b))
}
