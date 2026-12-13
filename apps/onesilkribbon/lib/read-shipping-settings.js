import { currencies, deliveryFor, fxKey, marketKey, marketDocument, readFx, rateFor } from './markets.js'

const shippingKeys = ['shipping_rate', 'free_shipping_threshold', 'free_shipping_enabled']

export async function readShippingSettings(client, keys = shippingKeys, country, displayCurrency) {
  const { data, error } = await client.from('settings').select('key, value').in('key', country ? [...keys, marketKey, fxKey] : keys)
  const settings = Object.fromEntries((data || []).filter(row => keys.includes(row.key)).map(row => [row.key, row.value]))
  if (!country || error) return { settings, error }
  const extra = Object.fromEntries((data || []).map(row => [row.key, row.value]))
  const { model } = marketDocument(extra)
  const rule = deliveryFor({}, model.rules, country)
  if (!rule) return { settings: {}, blocked: true }
  if (rule.shippingRate != null) {
    settings.shipping_rate = rule.shippingRate
    settings.free_shipping_threshold = rule.freeShippingThreshold
    settings.free_shipping_enabled = String(rule.freeShippingEnabled)
  }
  const currency = Object.values(currencies).includes(displayCurrency) ? displayCurrency : currencies[country]
  const fx = readFx(extra[fxKey])
  const rate = rateFor(model, fx, currency)
  const quote = rate && currency !== 'GBP' ? { currency, rate, country, date: model.manual[currency] ? 'manual' : fx.dates?.[currency] } : null
  return { settings, error, quote }
}
