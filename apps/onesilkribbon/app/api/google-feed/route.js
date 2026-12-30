import { supabaseAdmin } from '@osr/core/lib/supabase'
import { readFineSilkFamily } from '@/lib/fine-silk-ribbons'
import { readWoodSpoolFamily } from '@/lib/wooden-spools'
import { readVintageCrinkleFamily } from '@/lib/vintage-crinkle-ribbons'
import { buildFeedXml, emptyFeedResponse, readFeedActiveProducts, readFeedActiveSkus } from '@/lib/google-feed'

// Google Merchant Center 商品数据源（RSS 2.0 / Google Shopping XML）。
// Match the collection cache so external catalog changes reach the feed promptly.
export const revalidate = 60
// GET handlers no longer opt into the full-route cache by default in Next 15.
export const dynamic = 'force-static'

export async function GET() {
  try {
    const [products, family, spoolFamily, vintageFamily] = await Promise.all([
      readFeedActiveProducts(supabaseAdmin),
      readFineSilkFamily(supabaseAdmin),
      readWoodSpoolFamily(supabaseAdmin),
      readVintageCrinkleFamily(supabaseAdmin),
    ])

    const productIds = (products || []).map(p => p.id)
    const skus = productIds.length > 0 ? await readFeedActiveSkus(supabaseAdmin, productIds) : []
    const xml = buildFeedXml({ products, skus, family, spoolFamily, vintageFamily })

    return new Response(xml, {
      status: 200,
      headers: { 'Content-Type': 'application/xml; charset=utf-8' },
    })
  } catch (err) {
    console.error('[google-feed]', err)
    // 出错也要返回结构合法的空 RSS，而不是一段 JSON 或者 HTML 错误页——
    // 后者会被 Google 的抓取器当成"完全无法解析"直接标记整个数据源失败。
    return emptyFeedResponse(500, 'Temporarily unavailable')
  }
}
