import { WOOD_SPOOL_SPLIT, readProductSplit, splitProductChoices } from './product-splits'
import { merchantVariantAttributes } from './product-variants'

export const readWoodSpoolFamily = db => readProductSplit(db, WOOD_SPOOL_SPLIT)

export function woodSpoolSizeChoices(db, family) {
  return splitProductChoices(db, WOOD_SPOOL_SPLIT, family, {
    columns: 'id,slug,attribute_config,product_skus!inner(id,sku_code,attributes,colour,width_mm,length_m,price_gbp,is_active)',
    failure: 'Unable to load the wooden spool sizes.',
    choice: (product, skus, size) => {
      const finishes = {}
      for (const sku of skus) {
        const color = merchantVariantAttributes(product, sku).color
        if (color && !Object.hasOwn(finishes, color)) finishes[color] = sku.id
      }
      return {
        name: size.replace('cm*', ' × ').replace(/cm$/, ' cm'),
        finishes,
      }
    },
  })
}
