import { unstable_cache } from 'next/cache'
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { FABRIC_COLLECTION, productIsPubliclySellable } from './fabric'
import { STOREFRONT_CATALOG_CACHE_TAG } from './cache-tags'

async function readAvailability() {
  try {
    const { data, error } = await supabaseAdmin
      .from('products')
      .select('id, product_skus!inner(id)')
      .eq('collection', FABRIC_COLLECTION)
      .eq('is_active', true)
      .eq('product_skus.is_active', true)
      .gt('product_skus.price_gbp', 0)
      .limit(1)
    if (!error && data?.length) return { fabricAvailable: true }
    // Catalogue-only listings are recognised by a normalised specification key
    // plus at least one catalogue colour, so read active fabrics in pages and
    // apply the same public-sellability predicate as the pages.
    const pageSize = 500
    for (let offset = 0; ; offset += pageSize) {
      const { data: rows, error: catalogueError } = await supabaseAdmin.from('products')
        .select('id, collection, specifications, attribute_config')
        .eq('collection', FABRIC_COLLECTION).eq('is_active', true)
        .order('id').range(offset, offset + pageSize - 1)
      if (catalogueError) return { fabricAvailable: false }
      if ((rows || []).some(product => productIsPubliclySellable(
        { ...product, collection: FABRIC_COLLECTION, is_active: true },
        [],
      ))) {
        return { fabricAvailable: true }
      }
      if ((rows || []).length < pageSize) return { fabricAvailable: false }
    }
  } catch {
    return { fabricAvailable: false }
  }
}

// Cached so the global navigation does not issue a query on every request.
// A new active fabric product reaches the navigation within a minute; drafts
// (is_active=false) never do.
export const getStorefrontAvailability = unstable_cache(
  readAvailability,
  ['storefront-availability'],
  { revalidate: 60, tags: [STOREFRONT_CATALOG_CACHE_TAG] }
)
