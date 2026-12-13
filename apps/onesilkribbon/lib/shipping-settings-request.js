import { shippingSettingsFromApi } from '@/lib/pricing'

export async function fetchShippingSettings(signal, country) {
  const response = await fetch(country ? '/api/settings?country=' + encodeURIComponent(country) : '/api/settings', { signal, cache: 'no-store' })
  if (!response.ok) throw new Error('Delivery charges unavailable')
  return shippingSettingsFromApi(await response.json())
}
