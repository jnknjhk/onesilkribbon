import { CHECKOUT_COUNTRIES } from './checkout-countries.js'

export const marketKey = 'store_markets_v1'
export const fxKey = 'store_fx_v1'
export const currencies = {
  GB: 'GBP', US: 'USD', CA: 'CAD', AU: 'AUD', DE: 'EUR', FR: 'EUR', NL: 'EUR',
  IT: 'EUR', ES: 'EUR', SE: 'SEK', BE: 'EUR', AT: 'EUR', DK: 'DKK', IE: 'EUR',
  CH: 'CHF', CN: 'CNY', HK: 'HKD', JP: 'JPY', SG: 'SGD', AE: 'AED',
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
  return new Intl.NumberFormat(locale, { style: 'currency', currency, currencyDisplay: 'code' })
    .format(Number(pounds) * rate)
}

export function guessCountry(saved, hinted, zone, locale, rules) {
  const zones = { 'Asia/Shanghai':'CN','Asia/Hong_Kong':'HK','Asia/Tokyo':'JP','Asia/Singapore':'SG',
    'Asia/Dubai':'AE','Europe/London':'GB','Europe/Paris':'FR','Europe/Berlin':'DE','Europe/Amsterdam':'NL',
    'Europe/Rome':'IT','Europe/Madrid':'ES','Europe/Stockholm':'SE','Europe/Brussels':'BE','Europe/Vienna':'AT',
    'Europe/Copenhagen':'DK','Europe/Dublin':'IE','Europe/Zurich':'CH','America/Toronto':'CA','America/Vancouver':'CA',
    'America/Edmonton':'CA','America/Winnipeg':'CA','America/New_York':'US','America/Chicago':'US',
    'America/Los_Angeles':'US','America/Denver':'US','America/Phoenix':'US','Pacific/Honolulu':'US' }
  const region = zone?.startsWith('Australia/') ? 'AU' : zones[zone]
  return [saved,hinted,region,locale?.split('-').at(-1),'GB'].find(code =>
    CHECKOUT_COUNTRIES.some(c => c.code === code) && rules[code]?.mode !== 'closed')
}
