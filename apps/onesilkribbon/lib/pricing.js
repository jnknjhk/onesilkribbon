// 默认兜底值
export const FREE_SHIPPING_THRESHOLD = 45.00
export const SHIPPING_RATE = 3.95

export function shippingSettingsFromApi(data = {}) {
  const money = (value, fallback) => {
    try {
      const pence = gbpToPence(value)
      return pence >= 0 ? penceToGBP(pence) : fallback
    } catch { return fallback }
  }
  return {
    shippingRate: money(data?.shipping_rate, SHIPPING_RATE),
    freeShippingThreshold: money(data?.free_shipping_threshold, FREE_SHIPPING_THRESHOLD),
    freeShippingEnabled: data?.free_shipping_enabled !== 'false' && data?.free_shipping_enabled !== false,
  }
}

// Display the same zero values and inclusive threshold used by calculateTotals.
export function shippingDescription(settings, format = formatGBP, formatThreshold = format) {
  const { shippingRate, freeShippingThreshold, freeShippingEnabled } = settings
  if (gbpToPence(shippingRate) === 0 || (freeShippingEnabled && gbpToPence(freeShippingThreshold) === 0)) return 'free'
  const standard = `${format(shippingRate)} per order`
  return freeShippingEnabled
    ? `free on orders of ${formatThreshold(freeShippingThreshold)} or more, otherwise ${standard}`
    : standard
}

/**
 * 计算订单总额
 * 商品标价已含税（VAT included in price），结算时只加运费
 * shippingSettings 从数据库读取
 */
export function calculateTotals(subtotal, shippingSettings, discount = 0) {
  const gross = gbpToPence(subtotal)
  const net = Math.max(0, gross - Math.max(0, gbpToPence(discount)))

  const shippingRate          = shippingSettings?.shippingRate          ?? SHIPPING_RATE
  const freeShippingThreshold = shippingSettings?.freeShippingThreshold ?? FREE_SHIPPING_THRESHOLD
  const freeShippingEnabled   = shippingSettings?.freeShippingEnabled   ?? true

  const threshold = gbpToPence(freeShippingThreshold)
  const isFree = freeShippingEnabled && net >= threshold
  const shipping = isFree ? 0 : gbpToPence(shippingRate)
  const total = net + shipping

  return {
    subtotal:             penceToGBP(gross),
    shipping:             penceToGBP(shipping),
    total:                penceToGBP(total),
    freeShipping:         isFree,
    amountToFreeShipping: penceToGBP(Math.max(0, threshold - net)),
  }
}

export function formatGBP(amount, locale = 'en-GB') {
  const safeAmount = gbpToPence(amount) / 100
  return new Intl.NumberFormat(locale || 'en-GB', {
    style: 'currency',
    currency: 'GBP'
  }).format(safeAmount)
}

export function penceToGBP(pence) {
  if (!Number.isSafeInteger(pence)) throw new TypeError('Invalid money')
  const value = BigInt(pence)
  const absolute = value < 0n ? -value : value
  return `${value < 0n ? '-' : ''}${absolute / 100n}.${String(absolute % 100n).padStart(2, '0')}`
}

export function gbpToPence(pounds) {
  const { numerator, denominator } = decimalRatio(pounds)
  return roundedRatio(numerator * 100n, denominator)
}

function decimalRatio(value) {
  if (!['string', 'number'].includes(typeof value)) throw new TypeError('Invalid decimal')
  const text = String(value)
  if (text.length > 100 || !/^-?\d+(?:\.\d+)?$/.test(text)) throw new TypeError('Invalid decimal')
  const [whole, fraction = ''] = text.split('.')
  return { numerator: BigInt(whole + fraction), denominator: 10n ** BigInt(fraction.length) }
}

function roundedRatio(numerator, denominator) {
  const sign = numerator < 0n ? -1n : 1n
  const absolute = numerator * sign
  const result = Number(sign * ((absolute + denominator / 2n) / denominator))
  if (!Number.isSafeInteger(result)) throw new RangeError('Money out of range')
  return result
}

export function lineSubtotalPence({ price, qty }) {
  const unitPrice = decimalRatio(price)
  const quantity = decimalRatio(qty)
  return roundedRatio(unitPrice.numerator * quantity.numerator * 100n, unitPrice.denominator * quantity.denominator)
}

export function cartSubtotalPence(items) {
  const total = items.reduce((sum, item) => sum + lineSubtotalPence(item), 0)
  if (!Number.isSafeInteger(total)) throw new RangeError('Money out of range')
  return total
}

export function couponDiscountPence(coupon, subtotal) {
  const value = decimalRatio(coupon.discount_value)
  if (value.numerator < 0n || !['percentage', 'fixed'].includes(coupon.discount_type)) throw new TypeError('Invalid coupon')
  const amount = coupon.discount_type === 'percentage'
    ? roundedRatio(BigInt(subtotal) * value.numerator, value.denominator * 100n)
    : gbpToPence(coupon.discount_value)
  return Math.max(0, Math.min(amount, subtotal - 30))
}
