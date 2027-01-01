import { VINTAGE_CRINKLE_SPLIT, readProductSplit, splitLegacyTarget, splitProductChoices } from './product-splits'

export const VINTAGE_CRINKLE_COLLECTION = VINTAGE_CRINKLE_SPLIT.collection
export const VINTAGE_CRINKLE_SOURCE_SLUG = VINTAGE_CRINKLE_SPLIT.sourceSlug

export const readVintageCrinkleFamily = db => readProductSplit(db, VINTAGE_CRINKLE_SPLIT)
export const vintageCrinkleLegacyTarget = (db, skuId) => splitLegacyTarget(db, VINTAGE_CRINKLE_SPLIT, skuId)

export function vintageCrinkleColourChoices(db, family) {
  return splitProductChoices(db, VINTAGE_CRINKLE_SPLIT, family, {
    columns: 'id,slug,images,attribute_config,product_skus!inner(id,sku_code,attributes,colour,width_mm,length_m,price_gbp,is_active)',
    failure: 'Unable to load vintage crinkle silk ribbon colour links.',
    choice: (product, _skus, name) => ({
      name,
      image: product.images?.[0],
      sizes: {},
    }),
  })
}
