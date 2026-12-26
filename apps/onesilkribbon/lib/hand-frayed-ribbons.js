import { normalizeProductMedia } from './media-url.mjs'
import { merchantVariantAttributes, validSkus } from './product-variants.js'
import { storefrontProduct } from './storefront-copy.js'

export const HAND_FRAYED_COLLECTION = 'hand-frayed-silk-ribbons'

function shortColourName(product) {
  const name = String(product?.name || '').trim()
  const cleaned = name
    .replace(/\s+hand[- ]frayed\b.*$/i, '')
    .replace(/\s+mulberry\s+silk\s+ribbon\b.*$/i, '')
    .trim()
  return cleaned || name
}

export async function handFrayedColourChoices(db) {
  const { data, error } = await db
    .from('products')
    .select('id, name, slug, collection, images, attribute_config, sort_order, created_at, product_skus!inner(id, attributes, colour, width_mm, length_m, price_gbp, is_active)')
    .eq('collection', HAND_FRAYED_COLLECTION)
    .eq('is_active', true)
    .order('sort_order', { ascending: true, nullsFirst: false })
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
  if (error) throw new Error('Unable to load hand-frayed silk ribbon colour links.')

  const choices = []
  for (const row of data || []) {
    const product = storefrontProduct(normalizeProductMedia(row))
    const skus = validSkus(product.product_skus || [])
      .sort((a, b) => Number(a.price_gbp) - Number(b.price_gbp) || String(a.id).localeCompare(String(b.id)))
    if (!skus.length) continue
    const sizes = {}
    for (const sku of skus) {
      const size = merchantVariantAttributes(product, sku).size
      if (size && !Object.hasOwn(sizes, size)) sizes[size] = sku.id
    }
    choices.push({
      id: product.id,
      name: shortColourName(product),
      path: `/collections/${HAND_FRAYED_COLLECTION}/${product.slug}`,
      image: Array.isArray(product.images) ? product.images[0] || null : null,
      firstSkuId: skus[0].id,
      sizes,
    })
  }
  return choices
}
