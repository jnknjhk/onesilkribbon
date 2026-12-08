const shippingKeys = ['shipping_rate', 'free_shipping_threshold', 'free_shipping_enabled']

export async function readShippingSettings(client, keys = shippingKeys) {
  const { data, error } = await client.from('settings').select('key, value').in('key', keys)
  return { settings: Object.fromEntries((data || []).map(row => [row.key, row.value])), error }
}
