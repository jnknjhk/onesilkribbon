import { storefrontCopy } from '@/lib/storefront-copy'
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { variantUrl, variantImage, merchantVariantAttributes, merchantFeedIds, skuLabel, merchantSkuInStock } from '@/lib/product-variants'
import { readFineSilkFamily } from '@/lib/fine-silk-ribbons'
import { readWoodSpoolFamily } from '@/lib/wooden-spools'
import { toPlainParagraphs } from '@/lib/seo-meta'
import { displayImageUrl } from '@/lib/display-image'

// Google Merchant Center 商品数据源（RSS 2.0 / Google Shopping XML）。
// Match the collection cache so external catalog changes reach the feed promptly.
export const revalidate = 60
// GET handlers no longer opt into the full-route cache by default in Next 15.
export const dynamic = 'force-static'

const SITE_URL = 'https://onesilkribbon.com'
const BRAND    = 'One Silk Ribbon'
const CURRENCY = 'GBP'

// 商品变体（SKU）粒度是 Google Shopping 的最小单位——同一个产品下不同颜色/尺寸，
// 价格、库存、图片都可能不一样，必须各自作为独立的 <item> 提交，靠 g:item_group_id
// 把它们重新分组显示成"一个商品、多个规格"。如果只按产品维度提交一条，
// 库存/价格没法精确到每个变体，也不符合 Google 的多规格商品数据规范。
function xmlEscape(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function buildItemXml({ product, sku, family, feedId }) {
  if (!feedId) return ''
  if (!Number.isFinite(Number(sku.price_gbp)) || Number(sku.price_gbp) <= 0) return ''
  const image = displayImageUrl(variantImage(product, sku))
  if (!image) return '' // 没有图片的变体，Google 一定会拒收，不如干脆不提交这一条

  const link = variantUrl(`${SITE_URL}/collections/${product.collection}/${product.slug}`, sku)
  const { color, size } = merchantVariantAttributes(product, sku)
  const fixedSize = family?.sizes?.[product.id]
  const label = family ? (fixedSize ? color : size) : skuLabel(sku, product)
  const title = [storefrontCopy(product.name), label].filter(Boolean).join(' - ')
  const description = Array.from(storefrontCopy(toPlainParagraphs(product.description).join(' '))).slice(0, 5000).join('')
  const availability = merchantSkuInStock(product, sku) ? 'in_stock' : 'out_of_stock'
  const price = `${Number(sku.price_gbp || 0).toFixed(2)} ${CURRENCY}`

  const fields = [
    // Google g:id is limited to 50 ASCII characters. structuredSku keeps any
    // already-compliant code stable and falls back to the SKU UUID otherwise.
    ['g:id', feedId],
    ['g:item_group_id', family?.id || product.id],
    ['title', title],
    ['g:description', description],
    ['link', link],
    ['g:image_link', image],
    ['g:availability', availability],
    ['g:price', price],
    ['g:brand', BRAND],
    ['g:condition', 'new'],
    // MPN is optional; Merchant Center limits it to 70 characters.
    ...(typeof sku.sku_code === 'string' && sku.sku_code.length <= 70 && /^[\x21-\x7e]+$/.test(sku.sku_code)
      ? [['g:mpn', sku.sku_code]]
      : []),
  ]
  const colour = family?.colours?.[product.id] || color
  if (colour) fields.push(['g:color', colour])
  if (fixedSize || size) fields.push(['g:size', fixedSize || size])
  if (product.collection === 'silk-fabric') {
    fields.push(['g:unit_pricing_measure', '1 m'])
    fields.push(['g:unit_pricing_base_measure', '1 m'])
  }

  const fieldsXml = fields
    .map(([tag, value]) => `      <${tag}>${xmlEscape(value)}</${tag}>`)
    .join('\n')

  return `    <item>\n${fieldsXml}\n    </item>`
}

export async function GET() {
  try {
    const [{ data: products, error }, family, spoolFamily] = await Promise.all([
      supabaseAdmin.from('products')
        .select('id, name, slug, description, collection, images, attribute_config, specifications')
        .eq('is_active', true),
      readFineSilkFamily(supabaseAdmin),
      readWoodSpoolFamily(supabaseAdmin),
    ])

    if (error) throw error

    const productIds = (products || []).map(p => p.id)
    const skus = []
    if (productIds.length > 0) {
      const pageSize = 500
      let lastId = null
      for (;;) {
        let query = supabaseAdmin.from('product_skus')
          .select('id, product_id, sku_code, colour, width_mm, length_m, price_gbp, stock_qty, images, attributes')
          .in('product_id', productIds).eq('is_active', true)
          .order('id').limit(pageSize)
        if (lastId) query = query.gt('id', lastId)
        const { data, error: skuError } = await query
        if (skuError) throw skuError
        skus.push(...(data || []))
        if (!data || data.length < pageSize) break
        lastId = data.at(-1).id
      }
    }

    const skusByProduct = {}
    for (const sku of skus) {
      if (!skusByProduct[sku.product_id]) skusByProduct[sku.product_id] = []
      skusByProduct[sku.product_id].push(sku)
    }

    const feedIds = merchantFeedIds(skus)
    const itemsXml = (products || [])
      .flatMap(product => (skusByProduct[product.id] || []).map(sku => buildItemXml({
        product, sku, feedId: feedIds.get(sku.id),
        family: family?.colours[product.id] ? family : (spoolFamily?.sizes[product.id] ? spoolFamily : null),
      })))
      .filter(Boolean)
      .join('\n')

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">
  <channel>
    <title>${xmlEscape(BRAND)} Product Feed</title>
    <link>${xmlEscape(SITE_URL)}</link>
    <description>Google Shopping product feed for ${xmlEscape(BRAND)}</description>
${itemsXml}
  </channel>
</rss>
`

    return new Response(xml, {
      status: 200,
      headers: { 'Content-Type': 'application/xml; charset=utf-8' },
    })
  } catch (err) {
    console.error('[google-feed]', err)
    // 出错也要返回结构合法的空 RSS，而不是一段 JSON 或者 HTML 错误页——
    // 后者会被 Google 的抓取器当成"完全无法解析"直接标记整个数据源失败。
    const fallback = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">
  <channel>
    <title>${xmlEscape(BRAND)} Product Feed</title>
    <link>${xmlEscape(SITE_URL)}</link>
    <description>Temporarily unavailable</description>
  </channel>
</rss>
`
    return new Response(fallback, {
      status: 500,
      headers: { 'Content-Type': 'application/xml; charset=utf-8' },
    })
  }
}
