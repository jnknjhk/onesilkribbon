import { merchantVariantAttributes } from './product-variants'
import { FINE_SILK_SPLIT, readProductSplit, splitLegacyTarget, splitProductChoices } from './product-splits'

export const FINE_SILK_COLLECTION = FINE_SILK_SPLIT.collection
export const FINE_SILK_SOURCE_SLUG = FINE_SILK_SPLIT.sourceSlug

export const readFineSilkFamily = db => readProductSplit(db, FINE_SILK_SPLIT)
export const fineSilkLegacyTarget = (db, skuId) => splitLegacyTarget(db, FINE_SILK_SPLIT, skuId)

export function fineSilkColourChoices(db, family) {
  return splitProductChoices(db, FINE_SILK_SPLIT, family, {
    columns: 'id,slug,images,attribute_config,product_skus!inner(id,sku_code,attributes,colour,width_mm,length_m,price_gbp,is_active)',
    failure: 'Unable to load fine silk ribbon colour links.',
    choice: (product, skus, name) => {
      const sizes = {}
      for (const sku of skus) {
        const size = merchantVariantAttributes(product, sku).size
        if (size && !Object.hasOwn(sizes, size)) sizes[size] = sku.id
      }
      return {
        name,
        image: product.images?.[0],
        sizes,
      }
    },
  })
}
