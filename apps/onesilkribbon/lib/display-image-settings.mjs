export const DISPLAY_IMAGE_WIDTHS = [160, 480, 960, 1600]
export const DISPLAY_IMAGE_DIR = 'display-webp-v1'
export const DISPLAY_UPLOAD_SUFFIX = '-webpv1'
export const DISPLAY_IMAGE_CACHE = '31536000'

export function displayVariant(base, width) {
  return `${base}-${width}.webp`
}

export function uploadDisplayImageBase(originalPath) {
  return `${DISPLAY_IMAGE_DIR}/uploads/${originalPath}`
}

export function hasUploadDisplayImages(originalPath) {
  return /^(product|site|journal|general)\/\d+-[a-f0-9]{12}-webpv1\.(jpg|png|webp|avif)$/.test(originalPath)
}
