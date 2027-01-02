import sharp from 'sharp'

const QUALITY = { 160: 80, 480: 86, 960: 88, 1600: 90 }
const MAX_INPUT_PIXELS = 40_000_000

export function encodeDisplayImage(input, width) {
  return sharp(input, { limitInputPixels: MAX_INPUT_PIXELS })
    .autoOrient()
    .resize({ width, height: width * 2, fit: 'inside', withoutEnlargement: true })
    .toColourspace('srgb')
    .webp({ quality: QUALITY[width], effort: 5, smartSubsample: true })
    .toBuffer()
}

export async function validateGifImage(input) {
  const meta = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS }).metadata()
  if (meta?.format !== 'gif' || !(meta?.width > 0) || !(meta?.height > 0)) {
    throw new Error('Invalid GIF image')
  }
  return meta
}
