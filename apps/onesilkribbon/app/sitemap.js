import { alternateLinks, indexedPaths, origin } from '@/lib/locale-paths'
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { FINE_SILK_CONTENT_UPDATED_AT, fineSilkColourNote } from '@/lib/fine-silk-colour-notes'
import { handFrayedColourNoteUpdatedAt } from '@/lib/hand-frayed-colour-notes'
import { fabricTypePages, matchesFabricType } from '@/lib/fabric-seo'
import { sellablePublicProducts } from '@/lib/fabric'
import { RIBBON_HOUSE_SLUGS, RIBBON_HUB_CONTENT_UPDATED_AT, RIBBON_HUB_PATH } from '@/lib/storefront-nav'

// Vercel continued serving the old sitemap after a direct catalogue cutover.
// Generate this small metadata route from the live catalogue on request.
export const dynamic = 'force-dynamic'

function modified(...values) {
  const latest = Math.max(...values.filter(Boolean).map(value => new Date(value).getTime()).filter(Number.isFinite))
  return Number.isFinite(latest) ? { lastModified: new Date(latest) } : {}
}

// Legacy loopback media references are restored to the public storefront origin
// by normalizeMediaUrl; replicate that here without adding a client-bundled import.
function normalizeSitemapImage(value, origin) {
  const match = value.match(/^http:\/\/(?:127\.0\.0\.1|localhost):8100(\/storage\/v1\/object\/public\/media\/.*)$/i)
  return match ? origin + match[1] : value
}

function isPrivateHost(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '')
  if (host === 'localhost' || host.endsWith('.localhost') || host === '0.0.0.0' || host === '::1') return true
  if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host)) return true
  if (/^172\.(?:1[6-9]|2\d|3[01])\./.test(host)) return true
  if (/^f[cd][0-9a-f]{2}:/.test(host) || /^fe80:/.test(host)) return true
  return false
}

const encodeSegment = value => encodeURIComponent(String(value ?? ''))

function sitemapImages(sources, origin) {
  if (!Array.isArray(sources)) return {}
  const urls = new Set()
  for (const source of sources) {
    if (typeof source !== 'string') continue
    const trimmed = source.trim()
    if (/[\u0000-\u001f\u007f\\]/.test(trimmed)) continue
    const value = normalizeSitemapImage(trimmed, origin)
    if (!/^https?:\/\/|^\/(?!\/)/i.test(value)) continue
    const url = URL.parse(value, origin)
    if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || isPrivateHost(url.hostname)) continue
    url.hash = ''
    // The Next.js sitemap serializer writes image locations as raw XML text.
    urls.add(url.href.replace(/&/g, '&amp;'))
    if (urls.size === 1000) break
  }
  return urls.size ? { images: [...urls] } : {}
}

async function readPublishedRows(table, fields, activeField) {
  const rows = []
  const pageSize = 500
  let cursor
  for (;;) {
    let query = supabaseAdmin.from(table).select('id, ' + fields)
      .eq(activeField, true).order('id').limit(pageSize)
    if (cursor) query = query.gt('id', cursor)
    const { data, error } = await query
    if (error) throw new Error('Unable to generate sitemap')
    rows.push(...data)
    if (data.length < pageSize) return rows
    cursor = data.at(-1).id
  }
}

// Read active sellable SKU evidence in bounded product-id batches with a
// cursor, so a large catalogue cannot be truncated by the PostgREST row cap.
async function readActiveSkuRows(productIds) {
  const byProduct = new Map()
  const batchSize = 200
  const pageSize = 500
  for (let start = 0; start < productIds.length; start += batchSize) {
    const batch = productIds.slice(start, start + batchSize)
    let cursor
    for (;;) {
      let query = supabaseAdmin.from('product_skus')
        .select('id, product_id, price_gbp, is_active')
        .in('product_id', batch).eq('is_active', true)
        .order('id').limit(pageSize)
      if (cursor) query = query.gt('id', cursor)
      const { data, error } = await query
      if (error) throw new Error('Unable to generate sitemap')
      const rows = data || []
      for (const sku of rows) {
        if (!sku?.product_id) continue
        if (!byProduct.has(sku.product_id)) byProduct.set(sku.product_id, [])
        byProduct.get(sku.product_id).push(sku)
      }
      if (rows.length < pageSize) break
      cursor = rows.at(-1).id
    }
  }
  return byProduct
}

const STATIC_PAGE_UPDATED_AT = {
  '/about': '2026-12-18T00:00:00Z',
  '/contact': '2026-12-18T00:00:00Z',
  '/faq': '2026-12-26T00:00:00Z',
  '/shipping-returns': '2026-12-18T00:00:00Z',
  '/bespoke': '2026-12-18T00:00:00Z',
  '/care-guide': '2026-12-26T00:00:00Z',
  '/ribbon-guide': '2026-12-26T00:00:00Z',
}

export default async function sitemap() {
  const baseUrl = origin

  // Product pages
  const [activeProducts, posts] = await Promise.all([
    readPublishedRows('products', 'slug, collection, specifications, attribute_config, images, updated_at', 'is_active'),
    readPublishedRows('journal_posts', 'slug, cover_image, sections, updated_at', 'is_published'),
  ])
  const skusByProduct = await readActiveSkuRows((activeProducts || []).map(product => product.id).filter(Boolean))
  const products = sellablePublicProducts(activeProducts, skusByProduct)

  const catalogUpdatedAt = modified(
    RIBBON_HUB_CONTENT_UPDATED_AT,
    ...(products || []).map(product => product.updated_at),
    ...(posts || []).map(post => post.updated_at),
  )

  // Static pages
  const staticPages = [
    { url: baseUrl, ...catalogUpdatedAt, changeFrequency: 'weekly', priority: 1 },
    { url: `${baseUrl}/collections`, ...catalogUpdatedAt, changeFrequency: 'weekly', priority: 0.9 },
    { url: `${baseUrl}/about`, ...modified(STATIC_PAGE_UPDATED_AT['/about']), changeFrequency: 'monthly', priority: 0.7 },
    { url: `${baseUrl}/contact`, ...modified(STATIC_PAGE_UPDATED_AT['/contact']), changeFrequency: 'monthly', priority: 0.6 },
    { url: `${baseUrl}/faq`, ...modified(STATIC_PAGE_UPDATED_AT['/faq']), changeFrequency: 'monthly', priority: 0.6 },
    { url: `${baseUrl}/shipping-returns`, ...modified(STATIC_PAGE_UPDATED_AT['/shipping-returns']), changeFrequency: 'monthly', priority: 0.5 },
    { url: `${baseUrl}/bespoke`, ...modified(STATIC_PAGE_UPDATED_AT['/bespoke']), changeFrequency: 'monthly', priority: 0.6 },
    { url: `${baseUrl}/care-guide`, ...modified(STATIC_PAGE_UPDATED_AT['/care-guide']), changeFrequency: 'monthly', priority: 0.5 },
    { url: `${baseUrl}/ribbon-guide`, ...modified(STATIC_PAGE_UPDATED_AT['/ribbon-guide']), changeFrequency: 'monthly', priority: 0.6 },
  ]

  const productPages = (products || []).map(p => ({
    url: `${baseUrl}/collections/${encodeSegment(p.collection)}/${encodeSegment(p.slug)}`,
    ...sitemapImages(p.images, baseUrl),
    ...modified(
      p.updated_at,
      fineSilkColourNote(p.collection, p.slug) && FINE_SILK_CONTENT_UPDATED_AT,
      handFrayedColourNoteUpdatedAt(p.collection, p.slug),
    ),
    changeFrequency: 'weekly',
    priority: 0.8,
  }))

  // Collection pages —— 只收录真的有上架商品的系列。
  // 原来是硬编码 6 个系列全量提交，其中 patterned-ribbons 一个商品都没有（是故意留空的，
  // 等新品上架）。空系列页返回 200 但页面上什么都没有，Google 会判成"软 404"并计入
  // 未编入索引。改成按实际商品推导：系列一有商品就自动进 sitemap，清空了就自动退出，
  // 不需要回来改这个文件。
  const collectionsWithProducts = [...new Set((products || []).map(p => p.collection))].filter(Boolean)
  const collectionPages = collectionsWithProducts.map(slug => ({
    url: `${baseUrl}/collections/${encodeSegment(slug)}`,
    ...modified(
      slug === 'fine-silk-ribbons' && FINE_SILK_CONTENT_UPDATED_AT,
      ...products.filter(product => product.collection === slug).map(product => product.updated_at),
    ),
    changeFrequency: 'weekly',
    priority: 0.8,
  }))

  const ribbonProducts = products.filter(product => RIBBON_HOUSE_SLUGS.includes(product.collection))
  const ribbonHub = ribbonProducts.length > 0 ? [{
    url: baseUrl + RIBBON_HUB_PATH,
    ...modified(RIBBON_HUB_CONTENT_UPDATED_AT, ...ribbonProducts.map(product => product.updated_at)),
    changeFrequency: 'weekly',
    priority: 0.8,
  }] : []

  const fabricPages = fabricTypePages.flatMap(page => {
    const matching = products.filter(product => matchesFabricType(product, page.id))
    if (matching.length === 0) return []
    return [{
      url: baseUrl + page.path,
      ...modified(...matching.map(product => product.updated_at)),
      changeFrequency: 'weekly',
      priority: 0.8,
    }]
  })

  const journalPages = (posts || []).map(p => ({
    url: `${baseUrl}/journal/${encodeSegment(p.slug)}`,
    ...modified(p.updated_at),
    ...sitemapImages([
      p.cover_image,
      ...(Array.isArray(p.sections) ? p.sections : []).filter(section => section?.type === 'image').map(section => section.url),
    ], baseUrl),
    changeFrequency: 'monthly',
    priority: 0.6,
  }))

  // /journal 列表页同理：一篇文章都没有的时候它只是一句 "No articles yet."，
  // 提交上去就是白送一个软 404。发了第一篇文章后会自动出现在这里。
  const journalIndex = journalPages.length > 0
    ? [{
      url: `${baseUrl}/journal`,
      ...modified(...(posts || []).map(post => post.updated_at)),
      changeFrequency: 'weekly',
      priority: 0.7,
    }]
    : []

  const pages = [...staticPages, ...journalIndex, ...collectionPages, ...ribbonHub, ...fabricPages, ...productPages, ...journalPages]
  return pages.flatMap(page => {
    const path = new URL(page.url).pathname
    if (!indexedPaths.includes(path)) return [page]
    const { languages } = alternateLinks(path)
    return Object.entries(languages).filter(([tag]) => tag !== 'x-default').map(([, url]) => ({
      ...page, url, alternates: { languages },
    }))
  })
}
