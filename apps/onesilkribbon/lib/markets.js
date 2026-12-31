import { CHECKOUT_COUNTRIES } from './checkout-countries.js'

export const marketKey = 'store_markets_v1'
export const fxKey = 'store_fx_v1'
export const currencies = {
  // Popular
  GB: 'GBP', US: 'USD', CA: 'CAD', AU: 'AUD', NZ: 'NZD',
  // Europe
  DE: 'EUR', FR: 'EUR', NL: 'EUR', IT: 'EUR', ES: 'EUR', SE: 'SEK', BE: 'EUR',
  AT: 'EUR', DK: 'DKK', IE: 'EUR', CH: 'CHF', NO: 'NOK', FI: 'EUR', PT: 'EUR',
  PL: 'PLN', CZ: 'CZK', GR: 'EUR', HU: 'EUR', RO: 'EUR', BG: 'EUR', LU: 'EUR',
  IS: 'EUR', SK: 'EUR', SI: 'EUR', HR: 'EUR', EE: 'EUR', LV: 'EUR', LT: 'EUR',
  CY: 'EUR', MT: 'EUR',
  // Asia Pacific
  CN: 'CNY', HK: 'HKD', MO: 'HKD', TW: 'TWD', JP: 'JPY', KR: 'KRW', SG: 'SGD',
  MY: 'MYR', TH: 'THB', PH: 'PHP', ID: 'USD', VN: 'USD', IN: 'INR',
  // Americas
  MX: 'MXN', BR: 'BRL', CL: 'USD', CO: 'USD', AR: 'USD',
  // Middle East & Africa
  AE: 'AED', SA: 'SAR', QA: 'QAR', KW: 'USD', IL: 'ILS', TR: 'USD', ZA: 'ZAR',
}
export const foreignCurrencies = [...new Set(Object.values(currencies))].filter(c => c !== 'GBP')
export const templates = {
  US: { label: '美国', shipping: '9.90', threshold: '79.00' },
  EU: { label: '欧洲', shipping: '6.90', threshold: '59.00' },
  CA: { label: '加拿大、澳洲', shipping: '7.90', threshold: '69.00' },
  ASIA: { label: '亚洲', shipping: '5.90', threshold: '49.00' },
}

export const emptyMarkets = { rules: {}, manual: {} }
const object = value => value && typeof value === 'object' && !Array.isArray(value)
const money = v => typeof v === 'string' && /^\d{1,5}(?:\.\d{1,2})?$/.test(v)
export function validMarkets(model) {
  if (!object(model) || !object(model.rules) || !object(model.manual) ||
      Object.keys(model).some(k => !['manual','rules'].includes(k))) return false
  return Object.entries(model.rules).every(([code, rule]) =>
    code !== 'GB' && Object.hasOwn(currencies, code) && object(rule) &&
    Object.keys(rule).every(k => ['mode','shipping','threshold','free'].includes(k)) &&
    ['inherit','custom','closed'].includes(rule.mode) && typeof rule.free === 'boolean' &&
    money(rule.shipping) && money(rule.threshold)) &&
    Object.entries(model.manual).every(([currency, rate]) => foreignCurrencies.includes(currency) &&
      typeof rate === 'string' && /^\d{1,5}(?:\.\d{1,6})?$/.test(rate) && Number(rate) > 0)
}

export function marketDocument(settings) {
  const raw = settings?.[marketKey]
  if (raw == null) return { revision: null, model: emptyMarkets }
  try {
    const doc = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (validMarkets(doc?.model)) return doc
  } catch {}
  // Corrupted or partially written settings must not take down public delivery
  // and checkout endpoints; fall back to base UK delivery rules and log it.
  console.error('[markets] Invalid market settings; falling back to default delivery rules')
  return { revision: null, model: emptyMarkets }
}

export function deliveryFor(base, rules, country) {
  const rule = rules[country]
  if (!Object.hasOwn(currencies, country) || rule?.mode === 'closed') return null
  if (rule?.mode !== 'custom') return base
  return { shippingRate: rule.shipping, freeShippingEnabled: rule.free, freeShippingThreshold: rule.threshold }
}

export function readFx(value) {
  try {
    const fx = JSON.parse(value)
    return object(fx?.rates) && Number.isFinite(new Date(fx.checked).getTime()) ? fx : null
  } catch { return null }
}

export function rateFor(model, fx, currency) {
  if (currency === 'GBP') return 1
  const rate = Number(model.manual[currency] ?? fx?.rates?.[currency])
  return Number.isFinite(rate) && rate > 0 ? rate : null
}

export function localPrice(pounds, currency, rate, locale = 'en-GB') {
  const code = String(currency || 'GBP').toUpperCase()
  const minor = convertGbpMinorToCurrencyMinor(Math.round(Number(pounds) * 100), code, rate)
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: code,
    currencyDisplay: 'code',
    minimumFractionDigits: currencyMinorUnits(code),
    maximumFractionDigits: currencyMinorUnits(code),
  }).format(minor / currencyScale(code))
}

export const ZERO_DECIMAL_CURRENCIES = new Set(['JPY', 'KRW'])
export const PAYPAL_ZERO_DECIMAL_CURRENCIES = new Set(['JPY', 'TWD', 'HUF'])
export const PAYPAL_SETTLEMENT_CURRENCIES = new Set([
  'GBP', 'USD', 'CAD', 'AUD', 'NZD', 'EUR', 'SEK', 'DKK', 'NOK', 'CHF', 'PLN',
  'CZK', 'HKD', 'TWD', 'JPY', 'SGD', 'MYR', 'THB', 'PHP', 'MXN', 'BRL', 'ILS',
])

export function isUkVatIncluded(country, subtotalGbp) {
  const code = String(country || '').trim().toUpperCase()
  const amount = Number(subtotalGbp)
  return code === 'GB' && Number.isFinite(amount) && amount <= 135
}

export function currencyMinorUnits(currency, provider = 'stripe') {
  const code = String(currency || 'GBP').toUpperCase()
  if (provider === 'paypal') {
    return PAYPAL_ZERO_DECIMAL_CURRENCIES.has(code) ? 0 : 2
  }
  return ZERO_DECIMAL_CURRENCIES.has(code) ? 0 : 2
}

export function currencyScale(currency, provider = 'stripe') {
  return currencyMinorUnits(currency, provider) === 0 ? 1 : 100
}

export function isPayPalCurrency(currency) {
  return PAYPAL_SETTLEMENT_CURRENCIES.has(String(currency || 'GBP').toUpperCase())
}

export function settlementCurrencyFor(requestedCurrency, rate, provider = 'stripe') {
  const code = String(requestedCurrency || 'GBP').toUpperCase()
  if (code === 'GBP' || !Object.values(currencies).includes(code)) return 'GBP'
  if (!(Number(rate) > 0 && Number.isFinite(Number(rate)))) return 'GBP'
  if (provider === 'paypal' && !isPayPalCurrency(code)) return 'GBP'
  return code
}

export function minorToDecimalString(minor, currency = 'GBP', provider = 'stripe') {
  if (!Number.isSafeInteger(minor)) throw new TypeError('Invalid minor amount')
  const units = currencyMinorUnits(currency, provider)
  if (units === 0) return String(minor)
  const sign = minor < 0 ? '-' : ''
  const abs = Math.abs(minor)
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`
}

export function decimalToMinor(value, currency = 'GBP', provider = 'stripe') {
  const num = Number(value)
  if (!Number.isFinite(num)) throw new TypeError('Invalid currency amount')
  return Math.round(num * currencyScale(currency, provider))
}

export function formatMinorCurrency(minor, currency = 'GBP', locale = 'en-GB', provider = 'stripe') {
  const code = String(currency || 'GBP').toUpperCase()
  const units = currencyMinorUnits(code, provider)
  const major = Number(minor) / currencyScale(code, provider)
  return new Intl.NumberFormat(locale || 'en-GB', {
    style: 'currency',
    currency: code,
    currencyDisplay: code === 'GBP' ? 'symbol' : 'code',
    minimumFractionDigits: units,
    maximumFractionDigits: units,
  }).format(major)
}

export function formatMajorCurrency(amount, currency = 'GBP', locale = 'en-GB', provider = 'stripe') {
  const code = String(currency || 'GBP').toUpperCase()
  return formatMinorCurrency(decimalToMinor(amount, code, provider), code, locale, provider)
}

export function convertGbpMinorToCurrencyMinor(gbpPence, currency, rate, provider = 'stripe') {
  const code = String(currency || 'GBP').toUpperCase()
  if (code === 'GBP') return Math.round(Number(gbpPence))
  return Math.round((Number(gbpPence) / 100) * Number(rate) * currencyScale(code, provider))
}

export function convertGbpAmountString(amountGbp, currency = 'GBP', rate = 1, provider = 'stripe') {
  const code = String(currency || 'GBP').toUpperCase()
  const gbpPence = Math.round(Number(amountGbp || 0) * 100)
  const minor = convertGbpMinorToCurrencyMinor(gbpPence, code, rate, provider)
  return minorToDecimalString(minor, code, provider)
}

export function marketCountryFromSearch(search, rules = {}) {
  try {
    const params = new URLSearchParams(typeof search === 'string' ? search : '')
    const raw = String(params.get('market') || '').trim().toUpperCase()
    if (!raw || !Object.hasOwn(currencies, raw)) return null
    if (rules?.[raw]?.mode === 'closed') return null
    return raw
  } catch {
    return null
  }
}

export function resolveOfferMarket(countryCode, snapshot) {
  const country = String(countryCode || '').trim().toUpperCase()
  if (!country || country === 'GB' || !Object.hasOwn(currencies, country)) return null
  const rules = snapshot?.model?.rules || snapshot?.rules || {}
  if (rules[country]?.mode === 'closed') return null
  const currency = currencies[country]
  const rate = Number(snapshot?.rates?.[currency])
  if (!currency || !(Number.isFinite(rate) && rate > 0)) return null
  const base = snapshot?.base || null
  const delivery = base ? deliveryFor(base, rules, country) : null
  return { country, currency, rate, delivery }
}

// Shipping rates in foreign currencies round UP to .90 (or nearest ...90 for zero-decimal currencies).
export function convertShippingRateMinor(gbpShipping, currency, rate, provider = 'stripe') {
  const gbpPence = Math.round(Number(gbpShipping) * 100)
  if (!(gbpPence > 0)) return 0
  const code = String(currency || 'GBP').toUpperCase()
  if (code === 'GBP') return gbpPence
  if (currencyMinorUnits(code, provider) === 0) {
    const raw = Math.round((gbpPence / 100) * Number(rate))
    return Math.max(0, Math.ceil((raw - 90) / 100)) * 100 + 90
  }
  const rawCents = Math.round((gbpPence / 100) * Number(rate) * 100)
  return Math.max(0, Math.ceil((rawCents - 90) / 100)) * 100 + 90
}

// Free-shipping thresholds in foreign currencies round UP to end in 9 (e.g. 69.00, 59.00; or ...900 for zero-decimal currencies).
export function convertFreeThresholdMinor(gbpThreshold, currency, rate, provider = 'stripe') {
  const gbpPence = Math.round(Number(gbpThreshold) * 100)
  if (!(gbpPence > 0)) return 0
  const code = String(currency || 'GBP').toUpperCase()
  if (code === 'GBP') return gbpPence
  if (currencyMinorUnits(code, provider) === 0) {
    const raw = Math.round((gbpPence / 100) * Number(rate))
    return Math.max(0, Math.ceil((raw - 900) / 1000)) * 1000 + 900
  }
  const rawCents = Math.round((gbpPence / 100) * Number(rate) * 100)
  return (Math.max(0, Math.ceil((rawCents - 900) / 1000)) * 10 + 9) * 100
}

export function localizedShippingDescription(settings, currency = 'GBP', rate = 1, locale = 'en-GB') {
  const code = settlementCurrencyFor(currency, rate, 'stripe')
  const fx = code === 'GBP' ? 1 : Number(rate)
  const shipMinor = convertShippingRateMinor(settings?.shippingRate ?? 0, code, fx)
  const freeEnabled = settings?.freeShippingEnabled !== false && settings?.freeShippingEnabled !== 'false'
  const thresholdMinor = convertFreeThresholdMinor(settings?.freeShippingThreshold ?? 0, code, fx)
  if (shipMinor === 0 || (freeEnabled && thresholdMinor === 0)) return 'free'
  const standard = `${formatMinorCurrency(shipMinor, code, locale)} per order`
  return freeEnabled
    ? `free on orders of ${formatMinorCurrency(thresholdMinor, code, locale)} or more, otherwise ${standard}`
    : standard
}

export function calculateSettlementTotals({
  linePenceList = null,
  subtotalGbp = 0,
  discountGbp = 0,
  shippingSettings = null,
  currency = 'GBP',
  rate = 1,
  provider = 'stripe',
} = {}) {
  const settlementCurrency = settlementCurrencyFor(currency, rate, provider)
  const fxRate = settlementCurrency === 'GBP' ? 1 : Number(rate)

  let lineSettlementMinors = []
  let subtotalMinor
  if (Array.isArray(linePenceList)) {
    lineSettlementMinors = linePenceList.map(pence => convertGbpMinorToCurrencyMinor(pence, settlementCurrency, fxRate, provider))
    subtotalMinor = lineSettlementMinors.reduce((sum, n) => sum + n, 0)
  } else {
    subtotalMinor = convertGbpMinorToCurrencyMinor(Math.round(Number(subtotalGbp) * 100), settlementCurrency, fxRate, provider)
  }

  const minChargeMinor = settlementCurrency === 'GBP'
    ? 30
    : Math.max(50, convertGbpMinorToCurrencyMinor(50, settlementCurrency, fxRate, provider))

  const rawDiscountMinor = Number(discountGbp) > 0
    ? convertGbpMinorToCurrencyMinor(Math.round(Number(discountGbp) * 100), settlementCurrency, fxRate, provider)
    : 0
  const discountMinor = rawDiscountMinor > 0
    ? Math.max(0, Math.min(rawDiscountMinor, Math.max(0, subtotalMinor - minChargeMinor)))
    : 0

  const netMinor = Math.max(0, subtotalMinor - discountMinor)
  const freeEnabled = shippingSettings?.freeShippingEnabled ?? true
  const shippingRateMinor = convertShippingRateMinor(shippingSettings?.shippingRate ?? 3.95, settlementCurrency, fxRate, provider)
  const thresholdMinor = convertFreeThresholdMinor(shippingSettings?.freeShippingThreshold ?? 45, settlementCurrency, fxRate, provider)
  const freeShipping = shippingRateMinor === 0 || (freeEnabled && netMinor >= thresholdMinor)
  const shippingMinor = freeShipping ? 0 : shippingRateMinor
  const totalMinor = netMinor + shippingMinor
  const amountToFreeShippingMinor = Math.max(0, thresholdMinor - netMinor)

  return {
    settlementCurrency,
    fxRate,
    minorUnits: currencyMinorUnits(settlementCurrency, provider),
    subtotalMinor,
    discountMinor,
    shippingMinor,
    totalMinor,
    shippingRateMinor,
    thresholdMinor,
    amountToFreeShippingMinor,
    freeShipping,
    settlementSubtotal: minorToDecimalString(subtotalMinor, settlementCurrency, provider),
    settlementDiscount: minorToDecimalString(discountMinor, settlementCurrency, provider),
    settlementShipping: minorToDecimalString(shippingMinor, settlementCurrency, provider),
    settlementTotal: minorToDecimalString(totalMinor, settlementCurrency, provider),
    settlementAmountToFreeShipping: minorToDecimalString(amountToFreeShippingMinor, settlementCurrency, provider),
    lineSettlementMinors,
  }
}

export function orderExpectedSettlement(order) {
  const provider = order?.payment_method === 'paypal' ? 'paypal' : 'stripe'
  const currency = String(order?.settlement_currency || 'GBP').toUpperCase()
  const rawMinor = order?.settlement_amount_minor
  const amountMinor = rawMinor != null && Number.isSafeInteger(Number(rawMinor)) && Number(rawMinor) > 0
    ? Number(rawMinor)
    : Math.round(Number(order?.total_gbp) * 100)
  const total = order?.settlement_total != null
    ? minorToDecimalString(amountMinor, currency, provider)
    : Number(order?.total_gbp || 0).toFixed(2)
  return { currency, amountMinor, total }
}

export function guessCountry(saved, hinted, zone, locale, rules) {
  const zones = {
    'Asia/Shanghai':'CN', 'Asia/Hong_Kong':'HK', 'Asia/Macau':'MO', 'Asia/Taipei':'TW',
    'Asia/Tokyo':'JP', 'Asia/Seoul':'KR', 'Asia/Singapore':'SG', 'Asia/Kuala_Lumpur':'MY',
    'Asia/Bangkok':'TH', 'Asia/Manila':'PH', 'Asia/Jakarta':'ID', 'Asia/Ho_Chi_Minh':'VN',
    'Asia/Kolkata':'IN', 'Asia/Dubai':'AE', 'Asia/Riyadh':'SA', 'Asia/Qatar':'QA',
    'Asia/Kuwait':'KW', 'Asia/Jerusalem':'IL', 'Europe/Istanbul':'TR',
    'Europe/London':'GB', 'Europe/Paris':'FR', 'Europe/Berlin':'DE', 'Europe/Amsterdam':'NL',
    'Europe/Rome':'IT', 'Europe/Madrid':'ES', 'Europe/Stockholm':'SE', 'Europe/Brussels':'BE',
    'Europe/Vienna':'AT', 'Europe/Copenhagen':'DK', 'Europe/Dublin':'IE', 'Europe/Zurich':'CH',
    'Europe/Oslo':'NO', 'Europe/Helsinki':'FI', 'Europe/Lisbon':'PT', 'Europe/Warsaw':'PL',
    'Europe/Prague':'CZ', 'Europe/Athens':'GR', 'Europe/Budapest':'HU', 'Europe/Bucharest':'RO',
    'Europe/Sofia':'BG', 'Europe/Luxembourg':'LU', 'Atlantic/Reykjavik':'IS',
    'Europe/Bratislava':'SK', 'Europe/Ljubljana':'SI', 'Europe/Zagreb':'HR',
    'Europe/Tallinn':'EE', 'Europe/Riga':'LV', 'Europe/Vilnius':'LT', 'Asia/Nicosia':'CY',
    'Europe/Malta':'MT', 'Pacific/Auckland':'NZ', 'Africa/Johannesburg':'ZA',
    'America/Toronto':'CA', 'America/Vancouver':'CA', 'America/Edmonton':'CA', 'America/Winnipeg':'CA',
    'America/New_York':'US', 'America/Chicago':'US', 'America/Los_Angeles':'US',
    'America/Denver':'US', 'America/Phoenix':'US', 'Pacific/Honolulu':'US',
    'America/Mexico_City':'MX', 'America/Sao_Paulo':'BR', 'America/Santiago':'CL',
    'America/Bogota':'CO', 'America/Argentina/Buenos_Aires':'AR',
  }
  const region = zone?.startsWith('Australia/') ? 'AU' : zones[zone]
  return [saved,hinted,region,locale?.split('-').at(-1),'GB'].find(code =>
    CHECKOUT_COUNTRIES.some(c => c.code === code) && rules[code]?.mode !== 'closed')
}
