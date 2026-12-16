import { MEDIA_PATH, normalizeMediaUrl } from './media-url.mjs'
import {
  DISPLAY_IMAGE_WIDTHS, displayVariant, hasUploadDisplayImages, uploadDisplayImageBase,
} from './display-image-settings.mjs'

const SITE = 'https://onesilkribbon.com'

export function createDisplayImageUrl(manifest) {
  return function displayImageUrl(source, width = DISPLAY_IMAGE_WIDTHS.at(-1)) {
    if (typeof source !== 'string' || !source) return source

    source = normalizeMediaUrl(source)
    let url
    try {
      url = new URL(source, SITE)
    } catch {
      return source
    }
    const ownSite = url.origin === SITE || url.origin === 'https://www.onesilkribbon.com'
    const key = ownSite ? url.pathname : url.href
    let base = Object.hasOwn(manifest, key) ? manifest[key] : null
    const publicMedia = MEDIA_PATH

    if (!base && (ownSite || url.origin === process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, '')) &&
        url.pathname.startsWith(publicMedia)) {
      const objectPath = url.pathname.slice(publicMedia.length)
      if (hasUploadDisplayImages(objectPath)) {
        base = `${url.origin}${publicMedia}${uploadDisplayImageBase(objectPath)}`
      }
    }
    if (!base) return source

    const target = DISPLAY_IMAGE_WIDTHS.find(candidate => candidate >= width) ?? DISPLAY_IMAGE_WIDTHS.at(-1)
    const variant = displayVariant(base, target)
    return ownSite && !source.startsWith('/') ? new URL(variant, SITE).href : variant
  }
}
