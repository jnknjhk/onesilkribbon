import { MEDIA_PATH, normalizeMediaUrl } from './media-url.mjs'
import {
  DISPLAY_IMAGE_WIDTHS, displayVariant, hasUploadDisplayImages, uploadDisplayImageBase,
} from './display-image-settings.mjs'

const SITE = 'https://onesilkribbon.com'
const VARIANT_SUFFIX = /-\d+\.webp$/
const DISPLAY_BASE_PATH = /\/display-webp-v1\/(?:[a-f0-9]{32}|uploads\/.+)$/

// 客户端只做确定性 URL 规则，不携带 124 KB 历史图片映射：
// 服务端页面已经把已知原图解析成 display-webp-v1 的 variant/base 地址；
// 这里按请求宽度重写 `-<width>.webp`，并兼容新上传规则的历史原始 URL。
export function clientDisplayImageUrl(source, width = DISPLAY_IMAGE_WIDTHS.at(-1)) {
  if (typeof source !== 'string' || !source) return source

  source = normalizeMediaUrl(source)
  let url
  try {
    url = new URL(source, SITE)
  } catch {
    return source
  }
  const target = DISPLAY_IMAGE_WIDTHS.find(candidate => candidate >= width) ?? DISPLAY_IMAGE_WIDTHS.at(-1)
  const relative = source.startsWith('/')

  if (url.pathname.includes('/display-webp-v1/')) {
    const basePath = url.pathname.replace(VARIANT_SUFFIX, '')
    if (DISPLAY_BASE_PATH.test(basePath)) {
      const variant = displayVariant(basePath, target)
      return relative ? variant : `${url.origin}${variant}`
    }
  }

  const ownSite = url.origin === SITE || url.origin === 'https://www.onesilkribbon.com'
  const publicMedia = MEDIA_PATH
  if ((ownSite || url.origin === process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, '')) &&
      url.pathname.startsWith(publicMedia)) {
    const objectPath = url.pathname.slice(publicMedia.length)
    if (hasUploadDisplayImages(objectPath)) {
      const base = `${url.origin}${publicMedia}${uploadDisplayImageBase(objectPath)}`
      return displayVariant(base, target)
    }
  }

  return source
}
