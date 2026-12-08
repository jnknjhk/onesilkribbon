import { WOOD_SPOOL_SPLIT, readProductSplit, splitProductChoices } from './product-splits'
import { merchantVariantAttributes } from './product-variants'

export const readWoodSpoolFamily = db => readProductSplit(db, WOOD_SPOOL_SPLIT)

export function woodSpoolSizeChoices(db, family) {
  return splitProductChoices(db, WOOD_SPOOL_SPLIT, family, {
    columns: 'id,slug,attribute_config,product_skus!inner(id,attributes,colour,price_gbp)',
    failure: 'Unable to load the wooden spool sizes.',
    choice: (product, skus, size) => ({
      name: size.replace('cm*', ' × ').replace(/cm$/, ' cm'),
      finishes: Object.fromEntries(skus.map(sku => [merchantVariantAttributes(product, sku).color, sku.id])),
    }),
  })
}
