import { cache } from 'react'
import { unstable_cache } from 'next/cache'
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { FABRIC_COLLECTION, sellablePublicProducts } from './fabric.js'
import { getPublicFabricTypes } from './fabric-types-server.js'
import { fabricTypePages, matchesFabricType } from './fabric-seo.js'
import { storefrontProduct } from './storefront-copy.js'
import { displayImageUrl } from '@/lib/display-image'
import { STOREFRONT_CATALOG_CACHE_TAG } from './cache-tags.js'
import { readActiveSkuRows } from './active-skus.js'

const getTypePage = cache(unstable_cache(async (type) => {
  const page = fabricTypePages.find(item => item.id === type)
  if (!page) return null

  const rows = []
  const pageSize = 500
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabaseAdmin.from('products')
      .select('id, name, slug, collection, first_image:images->>0, specifications, attribute_config')
      .eq('collection', FABRIC_COLLECTION)
      .eq('is_active', true)
      .order('sort_order', { ascending: true, nullsFirst: false })
      .order('id')
      .range(offset, offset + pageSize - 1)
    if (error) throw new Error('Unable to load silk fabrics by type.')
    rows.push(...(data || []))
    if ((data || []).length < pageSize) break
  }
  const skusByProduct = await readActiveSkuRows(supabaseAdmin, rows.map(product => product.id).filter(Boolean), 'Unable to load silk fabrics by type.')
  const fabricTypes = await getPublicFabricTypes()
  const allSellable = sellablePublicProducts(rows, skusByProduct).map(storefrontProduct)
  const siblingTypes = fabricTypePages.filter(item => allSellable.some(product => matchesFabricType(product, item.id)))
  const products = allSellable
    .filter(product => matchesFabricType(product, type))
    .map(product => {
      const prices = (skusByProduct.get(product.id) || [])
        .map(s => Number(s.price_gbp))
        .filter(p => Number.isFinite(p) && p > 0)
      return {
        ...product,
        first_image: displayImageUrl(product.first_image),
        minPrice: prices.length ? Math.min(...prices) : 0,
      }
    })
  if (products.length === 0) return null
  const featured = products.find(product => product.first_image)
  return { ...page, products, featured, fabricTypes, siblingTypes }
}, ['fabric-type-page'], { revalidate: 60, tags: [STOREFRONT_CATALOG_CACHE_TAG] }))

export async function getFabricTypePage(type) {
  return getTypePage(type)
}
