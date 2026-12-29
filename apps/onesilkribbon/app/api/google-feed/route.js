import { storefrontCopy } from '@/lib/storefront-copy'
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { variantUrl, variantImage, merchantVariantAttributes, merchantFeedIds, skuLabel, merchantSkuInStock } from '@/lib/product-variants'
import { readFineSilkFamily } from '@/lib/fine-silk-ribbons'
import { readWoodSpoolFamily } from '@/lib/wooden-spools'
import { readVintageCrinkleFamily } from '@/lib/vintage-crinkle-ribbons'
import { toPlainParagraphs } from '@/lib/seo-meta'
import { displayImageUrl } from '@/lib/display-image'
import { fabricSkuColour, sellablePublicProducts } from '@/lib/fabric'

// Google Merchant Center 商品数据源（RSS 2.0 / Google Shopping XML）。
// Match the collection cache so external catalog changes reach the feed promptly.
export const revalidate = 60
// GET handlers no longer opt into the full-route cache by default in Next 15.
export const dynamic = 'force-static'

const SITE_URL = 'https://onesilkribbon.com'
const BRAND    = 'One Silk Ribbon'
const CURRENCY = 'GBP'

// Official Google Product Taxonomy IDs (verified against google.com/basepages/producttype/taxonomy-with-ids.en-US.txt).
// Handmade/own-brand pieces have no GTIN, so the feed states identifier_exists=false
// and supplies the exact taxonomy ID plus a merchant-defined product_type.
const GOOGLE_CATEGORY_RIBBONS     = '505412' // Arts & Entertainment > Hobbies & Creative Arts > Arts & Crafts > Art & Crafting Materials > Embellishments & Trims > Ribbons & Trim
const GOOGLE_CATEGORY_FABRIC      = '47'     // Arts & Entertainment > Hobbies & Creative Arts > Arts & Crafts > Art & Crafting Materials > Textiles > Fabric
const GOOGLE_CATEGORY_CRAFT_TOOLS = '504639' // Arts & Entertainment > Hobbies & Creative Arts > Arts & Crafts > Art & Crafting Tools
const GOOGLE_CATEGORY_SPOOLS      = '6154'   // Arts & Entertainment > Hobbies & Creative Arts > Arts & Crafts > Art & Crafting Tools > Thread & Yarn Tools > Thread & Yarn Spools
const GOOGLE_CATEGORY_HOOPS       = '6158'   // Arts & Entertainment > Hobbies & Creative Arts > Arts & Crafts > Art & Crafting Tools > Frames, Hoops & Stretchers
const GOOGLE_CATEGORY_BROOCHES    = '197'    // Apparel & Accessories > Jewelry > Brooches & Lapel Pins

const FEED_TAXONOMY_BY_COLLECTION = {
  'fine-silk-ribbons': { category: GOOGLE_CATEGORY_RIBBONS, type: 'Silk Ribbons > Fine Silk Ribbons' },
  'hand-frayed-silk-ribbons': { category: GOOGLE_CATEGORY_RIBBONS, type: 'Silk Ribbons > Hand-Frayed Silk Ribbons' },
  'vintage-inspired-ribbons': { category: GOOGLE_CATEGORY_RIBBONS, type: 'Silk Ribbons > Vintage-Inspired Ribbons' },
  'handcrafted-adornments': { category: GOOGLE_CATEGORY_RIBBONS, type: 'Silk Ribbons > Handcrafted Adornments' },
  'studio-tools': { category: GOOGLE_CATEGORY_CRAFT_TOOLS, type: 'Studio Tools > Wooden Spools & Embroidery Frames' },
}

function feedSpecification(product, key) {
  const wanted = String(key || '').trim().toLowerCase()
  const specs = product?.specifications
  if (Array.isArray(specs)) {
    for (const item of specs) {
      if (item && typeof item === 'object' && String(item.key ?? '').trim().toLowerCase() === wanted) {
        return feedText(item.value)
      }
    }
    return ''
  }
  if (specs && typeof specs === 'object') {
    for (const [specKey, specValue] of Object.entries(specs)) {
      if (specKey.trim().toLowerCase() === wanted) return feedText(specValue)
    }
  }
  return ''
}

function feedTaxonomy(product) {
  const collection = feedText(product?.collection)
  const identity = `${feedText(product?.slug)} ${feedText(product?.name)}`
  if (collection === 'silk-fabric') {
    const fabricType = storefrontCopy(feedSpecification(product, 'Fabric type'))
    return {
      category: GOOGLE_CATEGORY_FABRIC,
      type: fabricType ? `Silk Fabric > ${fabricType}` : 'Silk Fabric',
    }
  }
  if (collection === 'studio-tools') {
    const category = /spool/i.test(identity)
      ? GOOGLE_CATEGORY_SPOOLS
      : /hoop|stand|frame/i.test(identity)
        ? GOOGLE_CATEGORY_HOOPS
        : GOOGLE_CATEGORY_CRAFT_TOOLS
    return { category, type: FEED_TAXONOMY_BY_COLLECTION[collection].type }
  }
  if (collection === 'handcrafted-adornments' && /brooch/i.test(identity)) {
    return { category: GOOGLE_CATEGORY_BROOCHES, type: FEED_TAXONOMY_BY_COLLECTION[collection].type }
  }
  return FEED_TAXONOMY_BY_COLLECTION[collection] || { category: '', type: '' }
}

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

function absoluteFeedUrl(value) {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  if (!trimmed) return ''
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return `${SITE_URL}${trimmed}`
  return ''
}

function buildItemXml({ product, sku, family, feedId, colourLabel }) {
  if (!feedId) return ''
  if (!Number.isFinite(Number(sku.price_gbp)) || Number(sku.price_gbp) <= 0) return ''
  const image = absoluteFeedUrl(displayImageUrl(variantImage(product, sku)))
  if (!image) return '' // 没有图片的变体，Google 一定会拒收，不如干脆不提交这一条

  const link = variantUrl(`${SITE_URL}/collections/${product.collection}/${product.slug}`, sku)
  const { color: attributeColor, size } = merchantVariantAttributes(product, sku)
  const color = colourLabel === undefined ? attributeColor : colourLabel
  const fixedSize = family?.sizes?.[product.id]
  const label = family
    ? (fixedSize ? color : size)
    : colourLabel === undefined ? skuLabel(sku, product) : [color, size].filter(Boolean).join(', ')
  const title = [storefrontCopy(product.name), label].filter(Boolean).join(' - ')
  const description = Array.from(storefrontCopy(toPlainParagraphs(product.description).join(' '))).slice(0, 5000).join('')
  const availability = merchantSkuInStock(product, sku) ? 'in_stock' : 'out_of_stock'
  const price = `${Number(sku.price_gbp || 0).toFixed(2)} ${CURRENCY}`
  const taxonomy = feedTaxonomy(product)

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
    // No GTINs exist for these handmade/own-brand products; declare it so
    // Merchant Center does not flag the catalogue for missing identifiers.
    ['g:identifier_exists', 'false'],
    ...(taxonomy.category ? [['g:google_product_category', taxonomy.category]] : []),
    ...(taxonomy.type ? [['g:product_type', taxonomy.type]] : []),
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

const PRODUCT_COLUMNS = 'id, name, slug, description, collection, images, attribute_config, specifications'
const SKU_COLUMNS = 'id, product_id, sku_code, colour, width_mm, length_m, price_gbp, stock_qty, images, attributes'
const PAGE_SIZE = 500
const SKU_PRODUCT_BATCH = 200
const FEED_CJK = /[\u3400-\u9fff\uf900-\ufaff]/

async function readActiveProducts() {
  // A capped first page means the catalogue is larger than one PostgREST
  // response; re-read every page with an ID cursor so nothing is dropped.
  const probe = await supabaseAdmin.from('products').select(PRODUCT_COLUMNS).eq('is_active', true)
  if (probe.error) throw probe.error
  if ((probe.data || []).length < PAGE_SIZE) return probe.data || []
  const rows = []
  let cursor
  for (;;) {
    let query = supabaseAdmin.from('products').select(PRODUCT_COLUMNS).eq('is_active', true)
      .order('id').limit(PAGE_SIZE)
    if (cursor) query = query.gt('id', cursor)
    const { data, error } = await query
    if (error) throw error
    rows.push(...(data || []))
    if (!data || data.length < PAGE_SIZE) return rows
    cursor = data.at(-1).id
  }
}

async function readActiveSkus(productIds) {
  const rows = []
  for (let start = 0; start < productIds.length; start += SKU_PRODUCT_BATCH) {
    const batch = productIds.slice(start, start + SKU_PRODUCT_BATCH)
    let lastId = null
    for (;;) {
      let query = supabaseAdmin.from('product_skus')
        .select(SKU_COLUMNS)
        .in('product_id', batch).eq('is_active', true)
        .order('id').limit(PAGE_SIZE)
      if (lastId) query = query.gt('id', lastId)
      const { data, error } = await query
      if (error) throw error
      rows.push(...(data || []))
      if (!data || data.length < PAGE_SIZE) break
      lastId = data.at(-1).id
    }
  }
  return rows
}

const feedText = value => typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
const feedDefaultColour = value => /^(默认|default)$/i.test(value)
const normalizeFeedColour = value => feedText(value).normalize('NFKC').toLowerCase().replace(/\s+/g, ' ')

// Legacy rows may store the colour only as COLOR/color attributes. Reuse the
// shared fabric helper when bound (production); the local fallback implements
// the same lookup for isolated script tests.
function fallbackSkuColour(sku) {
  const direct = feedText(sku?.colour)
  if (direct && !feedDefaultColour(direct)) return direct
  const attributes = sku?.attributes && typeof sku.attributes === 'object' ? sku.attributes : {}
  for (const key of ['Colour', 'Color', '颜色']) {
    const value = feedText(attributes[key])
    if (value && !feedDefaultColour(value)) return value
  }
  for (const [key, raw] of Object.entries(attributes)) {
    if (!/^(colou?r|颜色)$/i.test(key.trim())) continue
    const value = feedText(raw)
    if (value && !feedDefaultColour(value)) return value
  }
  return ''
}

function fabricRawColour(sku) {
  return typeof fabricSkuColour === 'function' ? (fabricSkuColour(sku) || '') : fallbackSkuColour(sku)
}

function feedSellableSku(sku) {
  if (!sku || sku.is_active === false) return false
  const price = Number(sku.price_gbp)
  return Number.isFinite(price) && price > 0
}

function orderedFabricSkus(product, list) {
  const optionOrder = new Map()
  const colourAttribute = (Array.isArray(product.attribute_config) ? product.attribute_config : [])
    .find(item => /^(colou?r|颜色)$/i.test(feedText(item?.name)))
  for (const [index, option] of (Array.isArray(colourAttribute?.options) ? colourAttribute.options : []).entries()) {
    const value = feedText(option && typeof option === 'object' ? option.value : option)
    if (value && !optionOrder.has(value)) optionOrder.set(value, index)
  }
  return list
    .map((sku, index) => ({ sku, index, name: fabricRawColour(sku) || 'Natural' }))
    .sort((a, b) => Number(a.sku.price_gbp) - Number(b.sku.price_gbp) || a.index - b.index)
    .map((entry, index) => ({ ...entry, index }))
    .sort((a, b) => {
      const aOrder = optionOrder.has(a.name) ? optionOrder.get(a.name) : Number.POSITIVE_INFINITY
      const bOrder = optionOrder.has(b.name) ? optionOrder.get(b.name) : Number.POSITIVE_INFINITY
      if (aOrder !== bOrder) return aOrder - bOrder
      return a.name.localeCompare(b.name, undefined, { numeric: true }) || a.index - b.index
    })
}

// Match the product page: skip duplicate raw colour rows hidden by fabricView
// and give colliding English display names the same shade suffix.
function fabricColourLabels(product, list) {
  const seen = new Set()
  const colours = []
  for (const entry of orderedFabricSkus(product, list)) {
    const key = normalizeFeedColour(entry.name)
    if (seen.has(key)) continue
    seen.add(key)
    colours.push(entry)
  }
  const counts = new Map()
  for (const entry of colours) {
    const color = merchantVariantAttributes(product, entry.sku).color || (FEED_CJK.test(entry.name) ? 'Unnamed colour' : entry.name)
    const key = normalizeFeedColour(color)
    counts.set(key, (counts.get(key) || 0) + 1)
  }
  const labels = new Map()
  colours.forEach((entry, index) => {
    let color = merchantVariantAttributes(product, entry.sku).color || (FEED_CJK.test(entry.name) ? 'Unnamed colour' : entry.name)
    if (counts.get(normalizeFeedColour(color)) > 1) {
      const code = entry.name.match(/^(\d+)\s*#/)?.[1]
      color += code ? ` (Shade ${code})` : ` (Option ${index + 1})`
    }
    labels.set(entry.sku.id, color)
  })
  return labels
}

export async function GET() {
  try {
    const [products, family, spoolFamily, vintageFamily] = await Promise.all([
      readActiveProducts(),
      readFineSilkFamily(supabaseAdmin),
      readWoodSpoolFamily(supabaseAdmin),
      readVintageCrinkleFamily(supabaseAdmin),
    ])

    const productIds = (products || []).map(p => p.id)
    const skus = productIds.length > 0 ? await readActiveSkus(productIds) : []
    // Filter zero/invalid-price or inactive rows before ordering/deduplicating
    // colours so a stale zero-price duplicate cannot hide the sellable colour.
    const sellableSkus = skus.filter(feedSellableSku)

    const skusByProduct = {}
    for (const sku of sellableSkus) {
      if (!skusByProduct[sku.product_id]) skusByProduct[sku.product_id] = []
      skusByProduct[sku.product_id].push(sku)
    }

    const feedIds = merchantFeedIds(sellableSkus)
    const publicProducts = sellablePublicProducts(products, skusByProduct)
    const itemsXml = publicProducts
      .flatMap(product => {
        const productSkus = skusByProduct[product.id] || []
        const colours = product.collection === 'silk-fabric' ? fabricColourLabels(product, productSkus) : null
        return productSkus
          .filter(sku => !colours || colours.has(sku.id))
          .map(sku => buildItemXml({
            product, sku, feedId: feedIds.get(sku.id),
            family: family?.colours[product.id] ? family : (spoolFamily?.sizes[product.id] ? spoolFamily : (vintageFamily?.colours[product.id] ? vintageFamily : null)),
            ...(colours ? { colourLabel: colours.get(sku.id) } : {}),
          }))
      })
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
