import { storefrontCopy } from '@/lib/storefront-copy'
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { variantUrl, variantImage, merchantVariantAttributes, merchantFeedIds, skuLabel, merchantSkuInStock } from '@/lib/product-variants'
import { readFineSilkFamily } from '@/lib/fine-silk-ribbons'
import { readWoodSpoolFamily } from '@/lib/wooden-spools'
import { readVintageCrinkleFamily } from '@/lib/vintage-crinkle-ribbons'
import { toPlainParagraphs } from '@/lib/seo-meta'
import { displayImageUrl } from '@/lib/display-image'
import { fabricSkuColour, sellablePublicProducts } from '@/lib/fabric'
import { currencies, convertGbpAmountString } from '@/lib/markets'
import { markets } from '@/lib/market-server'
import { dictionary } from '@/lib/translations-server'
import { feedLanguageForCountry, localizeFeedColour, localizeFeedDescription, localizeFeedProductType, localizeFeedSize, localizeProductName } from '@/lib/feed-localization'

// Multi-country Google Merchant Center XML feed:
//   /api/google-feed/us -> USD prices + ?sku=...&market=US landing URLs
//   /api/google-feed/ca -> CAD prices + ?sku=...&market=CA landing URLs
//   /api/google-feed/au -> AUD prices + ?sku=...&market=AU landing URLs
//   /api/google-feed/ie -> EUR prices + ?sku=...&market=IE landing URLs
//   /api/google-feed/gb -> GBP prices + standard ?sku=... landing URLs
// Live FX rates are read via markets(), so this route is dynamic with CDN/edge
// caching headers (60s fresh, 5m stale-while-revalidate).
export const dynamic = 'force-dynamic'

const SITE_URL = 'https://onesilkribbon.com'
const BRAND = 'One Silk Ribbon'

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

const PRODUCT_COLUMNS = 'id, name, slug, description, collection, images, attribute_config, specifications'
const SKU_COLUMNS = 'id, product_id, sku_code, colour, width_mm, length_m, price_gbp, stock_qty, images, attributes'
const PAGE_SIZE = 500
const SKU_PRODUCT_BATCH = 200
const FEED_CJK = /[\u3400-\u9fff\uf900-\ufaff]/

const feedText = value => typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
const normalizeFeedColour = value => feedText(value).normalize('NFKC').toLowerCase().replace(/\s+/g, ' ')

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
    .map((sku, index) => ({ sku, index, name: (fabricSkuColour(sku) || '') || 'Natural' }))
    .sort((a, b) => Number(a.sku.price_gbp) - Number(b.sku.price_gbp) || a.index - b.index)
    .map((entry, index) => ({ ...entry, index }))
    .sort((a, b) => {
      const aOrder = optionOrder.has(a.name) ? optionOrder.get(a.name) : Number.POSITIVE_INFINITY
      const bOrder = optionOrder.has(b.name) ? optionOrder.get(b.name) : Number.POSITIVE_INFINITY
      if (aOrder !== bOrder) return aOrder - bOrder
      return a.name.localeCompare(b.name, undefined, { numeric: true }) || a.index - b.index
    })
}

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

async function readActiveProducts() {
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

function normalizeCountryParam(raw) {
  const cleaned = String(raw || '').trim().replace(/\.xml$/i, '').toUpperCase()
  return Object.hasOwn(currencies, cleaned) ? cleaned : null
}

function buildItemXml({ product, sku, family, feedId, colourLabel, market, lang = 'en', entries = null }) {
  if (!feedId) return ''
  if (!Number.isFinite(Number(sku.price_gbp)) || Number(sku.price_gbp) <= 0) return ''
  const image = absoluteFeedUrl(displayImageUrl(variantImage(product, sku)))
  if (!image) return ''

  const baseLink = variantUrl(`${SITE_URL}/collections/${product.collection}/${product.slug}`, sku)
  const link = market.country === 'GB' ? baseLink : `${baseLink}&market=${encodeURIComponent(market.country)}`
  const { color: attributeColor, size } = merchantVariantAttributes(product, sku)
  const rawColor = colourLabel === undefined ? attributeColor : colourLabel
  const fixedSize = family?.sizes?.[product.id]
  const baseName = storefrontCopy(product.name)
  const localizedName = lang !== 'en' && entries ? localizeProductName(entries, product, baseName) : baseName
  const color = lang !== 'en' && entries ? localizeFeedColour(entries, rawColor) : rawColor
  const displaySize = lang !== 'en' && entries ? localizeFeedSize(entries, fixedSize || size) : (fixedSize || size)
  const label = family
    ? (fixedSize ? color : displaySize)
    : colourLabel === undefined
      ? (lang !== 'en' && entries ? [color, displaySize].filter(Boolean).join(', ') || skuLabel(sku, product) : skuLabel(sku, product))
      : [color, displaySize].filter(Boolean).join(', ')
  const title = [localizedName, label].filter(Boolean).join(' - ')
  const fallbackDescription = Array.from(storefrontCopy(toPlainParagraphs(product.description).join(' '))).slice(0, 5000).join('')
  const colour = family?.colours?.[product.id]
    ? (lang !== 'en' && entries ? localizeFeedColour(entries, family.colours[product.id]) : family.colours[product.id])
    : color
  const description = lang !== 'en' && entries
    ? localizeFeedDescription({
      lang,
      entries,
      product,
      localizedTitle: localizedName,
      colour,
      size: displaySize,
      fallbackDescription,
    })
    : fallbackDescription
  const availability = merchantSkuInStock(product, sku) ? 'in_stock' : 'out_of_stock'
  const amount = convertGbpAmountString(sku.price_gbp, market.currency, market.rate)
  const price = `${amount} ${market.currency}`
  const taxonomy = feedTaxonomy(product)
  const productType = taxonomy.type
    ? (lang !== 'en' && entries ? localizeFeedProductType(entries, taxonomy.type) : taxonomy.type)
    : ''

  const fields = [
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
    ['g:identifier_exists', 'false'],
    ...(taxonomy.category ? [['g:google_product_category', taxonomy.category]] : []),
    ...(productType ? [['g:product_type', productType]] : []),
    ...(typeof sku.sku_code === 'string' && sku.sku_code.length <= 70 && /^[\x21-\x7e]+$/.test(sku.sku_code)
      ? [['g:mpn', sku.sku_code]]
      : []),
  ]
  if (colour) fields.push(['g:color', colour])
  if (displaySize) fields.push(['g:size', displaySize])
  if (product.collection === 'silk-fabric') {
    fields.push(['g:unit_pricing_measure', '1 m'])
    fields.push(['g:unit_pricing_base_measure', '1 m'])
  }

  const fieldsXml = fields
    .map(([tag, value]) => `      <${tag}>${xmlEscape(value)}</${tag}>`)
    .join('\n')

  return `    <item>\n${fieldsXml}\n    </item>`
}

function emptyFeedResponse(status, note) {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">
  <channel>
    <title>${xmlEscape(BRAND)} Product Feed</title>
    <link>${xmlEscape(SITE_URL)}</link>
    <description>${xmlEscape(note)}</description>
  </channel>
</rss>
`
  return new Response(xml, {
    status,
    headers: { 'Content-Type': 'application/xml; charset=utf-8' },
  })
}

export async function GET(request, context) {
  try {
    const params = await context?.params
    const country = normalizeCountryParam(params?.country)
    if (!country) return emptyFeedResponse(404, 'Unsupported feed country')

    const requestedLang = request?.nextUrl?.searchParams?.get('lang')
      || (request?.url ? new URL(request.url).searchParams.get('lang') : '')
    const lang = feedLanguageForCountry(country, requestedLang)

    const marketSnapshot = await markets()
    const rules = marketSnapshot?.model?.rules || {}
    if (rules[country]?.mode === 'closed') {
      return emptyFeedResponse(404, `Destination ${country} is currently closed`)
    }

    const currency = currencies[country]
    const rate = country === 'GB' ? 1 : Number(marketSnapshot?.rates?.[currency])
    if (country !== 'GB' && !(Number.isFinite(rate) && rate > 0)) {
      return emptyFeedResponse(503, `Exchange rate unavailable for ${currency}`)
    }

    const market = { country, currency, rate }

    const [products, family, spoolFamily, vintageFamily, translationDict] = await Promise.all([
      readActiveProducts(),
      readFineSilkFamily(supabaseAdmin),
      readWoodSpoolFamily(supabaseAdmin),
      readVintageCrinkleFamily(supabaseAdmin),
      lang !== 'en' ? dictionary(lang) : Promise.resolve(null),
    ])
    const entries = translationDict?.entries || null

    const productIds = (products || []).map(p => p.id)
    const skus = productIds.length > 0 ? await readActiveSkus(productIds) : []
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
            product,
            sku,
            feedId: feedIds.get(sku.id),
            market,
            lang,
            entries,
            family: family?.colours[product.id] ? family : (spoolFamily?.sizes[product.id] ? spoolFamily : (vintageFamily?.colours[product.id] ? vintageFamily : null)),
            ...(colours ? { colourLabel: colours.get(sku.id) } : {}),
          }))
      })
      .filter(Boolean)
      .join('\n')

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">
  <channel>
    <title>${xmlEscape(BRAND)} Product Feed (${xmlEscape(country)} / ${xmlEscape(currency)})</title>
    <link>${xmlEscape(SITE_URL)}</link>
    <description>Google Shopping product feed for ${xmlEscape(BRAND)} (${xmlEscape(country)} in ${xmlEscape(currency)})</description>
${itemsXml}
  </channel>
</rss>
`

    return new Response(xml, {
      status: 200,
      headers: {
        'Content-Type': 'application/xml; charset=utf-8',
        'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300',
      },
    })
  } catch (err) {
    console.error('[google-feed-country]', err)
    return emptyFeedResponse(500, 'Temporarily unavailable')
  }
}
