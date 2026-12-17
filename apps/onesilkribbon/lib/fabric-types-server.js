import { unstable_cache } from 'next/cache'
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { isMissingFabricTypesRelation, PUBLIC_FABRIC_TYPE_COLUMNS, toPublicFabricType } from './fabric-types'
import { PRODUCT_DETAIL_CACHE_TAG } from './product-detail-cache'
import { STOREFRONT_CATALOG_CACHE_TAG } from './cache-tags'

export const getPublicFabricTypes = unstable_cache(async () => {
  const { data, error } = await supabaseAdmin
    .from('fabric_types')
    .select(PUBLIC_FABRIC_TYPE_COLUMNS)
    .order('position', { ascending: true })
    .order('name_en', { ascending: true })
  // During an app-first rollout the table can be missing briefly; render the
  // storefront from legacy values instead of failing every silk-fabric page.
  if (isMissingFabricTypesRelation(error)) return []
  if (error) throw new Error('Unable to load fabric types. Please try again.')
  return (data || []).map(toPublicFabricType).filter(Boolean)
}, ['fabric-types-public'], { revalidate: 60, tags: [PRODUCT_DETAIL_CACHE_TAG, STOREFRONT_CATALOG_CACHE_TAG] })
