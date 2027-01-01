import { orderProductSkus, validSkus, variantUrl } from './product-variants'
import { logInvalidConfiguration, safeParseJsonObject } from './json-safety'

export const FINE_SILK_SPLIT = {
  collection: 'fine-silk-ribbons', sourceSlug: '2mm-mulberry-silk-ribbon', settingsKey: 'fine_silk_ribbon_colours', members: 'colours',
}
export const WOOD_SPOOL_SPLIT = {
  collection: 'studio-tools', sourceSlug: 'artisan-wooden-spools', settingsKey: 'wooden_spool_sizes', members: 'sizes',
}
export const VINTAGE_CRINKLE_SPLIT = {
  collection: 'vintage-inspired-ribbons',
  sourceSlug: '10mm-vintage-crinkle-silk-ribbon-on-wooden-spool-100-pure-mulberry-silk',
  settingsKey: 'vintage_crinkle_ribbon_colours',
  members: 'colours',
}
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

function isSkuId(value) {
  return typeof value === 'string' && uuid.test(value)
}

export async function productRedirectPath(db, product, skuId) {
  const path = `/collections/${product.collection}/${product.slug}`
  if (!isSkuId(skuId)) return path

  const { data, error } = await db.from('product_skus').select('id')
    .eq('id', skuId.toLowerCase()).eq('product_id', product.id)
    .eq('is_active', true).gt('price_gbp', 0).maybeSingle()
  if (error) throw new Error('Unable to resolve the old product link.')
  return data ? variantUrl(path, data) : path
}

export async function readProductSplit(db, split) {
  const { data, error } = await db.from('settings').select('value').eq('key', split.settingsKey).maybeSingle()
  if (error) throw new Error('Unable to load the product family.')
  if (!data) return null
  const parsed = safeParseJsonObject(data.value, { key: split.settingsKey })
  if (!parsed) return null
  const members = parsed[split.members]
  if (!members || typeof members !== 'object' || Array.isArray(members)) {
    logInvalidConfiguration({ key: split.settingsKey }, 'invalid-members')
    return null
  }
  return parsed
}

export async function splitProductChoices(db, split, family, { columns, failure, choice }) {
  const members = family[split.members]
  const { data, error } = await db.from('products').select(columns)
    .eq('collection', split.collection).eq('is_active', true).eq('product_skus.is_active', true)
    .in('id', Object.keys(members)).order('sort_order').order('slug')
  if (error) throw new Error(failure)

  return (data || []).flatMap(product => {
    const valid = validSkus(product.product_skus)
    const skus = typeof orderProductSkus === 'function' ? orderProductSkus(product, valid) : valid
    return skus.length ? [{
      id: product.id, path: `/collections/${split.collection}/${product.slug}`, firstSkuId: skus[0].id,
      ...choice(product, skus, members[product.id]),
    }] : []
  })
}

export async function splitLegacyTarget(db, split, skuId) {
  const collectionPath = `/collections/${split.collection}`
  const family = await readProductSplit(db, split)
  if (!family) return null
  if (!isSkuId(skuId)) return collectionPath

  const { data, error } = await db.from('product_skus')
    .select('id, products!inner(slug)').eq('id', skuId.toLowerCase()).eq('is_active', true).gt('price_gbp', 0)
    .eq('products.is_active', true).eq('products.collection', split.collection)
    .in('product_id', Object.keys(family[split.members])).maybeSingle()
  if (error) throw new Error('Unable to resolve the old product link.')
  return data ? variantUrl(`${collectionPath}/${data.products.slug}`, data) : collectionPath
}
