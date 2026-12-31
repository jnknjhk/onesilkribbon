import { unstable_cache } from 'next/cache'
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { NextResponse } from 'next/server'
import { errorResponse } from '@osr/core/lib/api-error'
import { readShippingSettings } from '@/lib/read-shipping-settings'
import { PRODUCT_DETAIL_CACHE_TAG } from '@/lib/product-detail-cache'
import { STOREFRONT_SETTINGS_CACHE_TAG } from '@/lib/cache-tags'

// 前台读运费设置用，公开。写入在 /api/admin/settings——管理员接口必须放在
// /api/admin 下面，才有中间件那一层 401 兜底。
// 保持 force-dynamic 以按 ?country= 动态响应，底层通过带标签的 unstable_cache
// 缓存 60 秒，后台调用 revalidateSettings() 时会立即失效，避免每次请求直打 Supabase。
export const dynamic = 'force-dynamic'

const getCachedShippingSettings = unstable_cache(
  async (country) => {
    const result = await readShippingSettings(supabaseAdmin, undefined, country)
    // Never cache transient DB errors; throw so Next.js skips caching and the
    // route handler returns a 500 errorResponse.
    if (result.error) throw result.error
    return result
  },
  ['api-shipping-settings'],
  { revalidate: 60, tags: [STOREFRONT_SETTINGS_CACHE_TAG, PRODUCT_DETAIL_CACHE_TAG] },
)

export async function GET(req) {
  const rawCountry = req?.nextUrl?.searchParams.get('country') || 'GB'
  const country = /^[A-Za-z]{2}$/.test(rawCountry.trim()) ? rawCountry.trim().toUpperCase() : 'GB'
  try {
    const { settings, blocked } = await getCachedShippingSettings(country)
    if (blocked) return NextResponse.json({ error: 'Delivery unavailable' }, { status: 422 })
    return NextResponse.json(settings, {
      headers: { 'Cache-Control': 'public, max-age=30, stale-while-revalidate=120' },
    })
  } catch (error) {
    return errorResponse(error, { tag: 'settings-get' })
  }
}
