import { supabaseAdmin as db } from '@osr/core/lib/supabase'
import { marketKey, fxKey, foreignCurrencies, marketDocument, readFx, rateFor } from './markets.js'
import { shippingSettingsFromApi } from './pricing.js'
import { readShippingSettings } from './read-shipping-settings.js'

let refresh
let retryAfter = 0
const day = time => new Date(time).toISOString().slice(0, 10)

async function update(previous) {
  const now = Date.now()
  retryAfter = now + 15 * 60000
  try {
    const res = await fetch('https://api.frankfurter.dev/v2/rates?base=GBP&quotes=' + foreignCurrencies.join(','),
      { cache: 'no-store', signal: AbortSignal.timeout(4000) })
    if (!res.ok) throw new Error()
    const rows = await res.json()
    const rates = {}, dates = {}
    for (const currency of foreignCurrencies) {
      const row = rows.find(r => r.base === 'GBP' && r.quote === currency)
      if (!row || !Number.isFinite(row.rate) || row.rate <= 0 || row.rate > 100000 ||
          !Number.isFinite(Date.parse(row.date)) || row.date > day(now + 86400000) ||
          row.date < day(now - 7 * 86400000) || row.date < (previous?.dates?.[currency] || '')) throw new Error()
      rates[currency] = row.rate
      dates[currency] = row.date
    }
    const fx = { checked: now, rates, dates }
    const { error } = await db.from('settings').upsert({ key: fxKey, value: JSON.stringify(fx) }, { onConflict: 'key' })
    if (error) throw error
    return fx
  } catch {
    console.warn('Daily FX refresh unavailable, retaining previous reference rates')
    return previous
  }
}

export async function markets() {
  const { settings, error } = await readShippingSettings(db, [marketKey, fxKey, 'shipping_rate', 'free_shipping_threshold', 'free_shipping_enabled'])
  if (error) throw error
  const doc = marketDocument(settings)
  let fx = readFx(settings[fxKey])
  const missingCurrency = foreignCurrencies.some(c => !(Number(fx?.rates?.[c]) > 0))
  if (!fx?.checked || day(fx.checked) !== day(Date.now()) || missingCurrency) {
    if (!refresh && Date.now() >= retryAfter) refresh = update(fx).finally(() => { refresh = null })
    if (refresh) fx = await refresh
  }
  const rates = Object.fromEntries(foreignCurrencies.map(c => [c, rateFor(doc.model, fx, c)]))
  return { ...doc, fx, rates, stale: !fx || day(fx.checked) !== day(Date.now()), base: shippingSettingsFromApi(settings) }
}
