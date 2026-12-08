import { shippingSettingsFromApi } from '@/lib/pricing'

export async function fetchShippingSettings(signal) {
  const response = await fetch('/api/settings', { signal, cache: 'no-store' })
  if (!response.ok) throw new Error('Delivery charges unavailable')
  return shippingSettingsFromApi(await response.json())
}
