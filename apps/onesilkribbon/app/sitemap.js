import { unstable_cache } from 'next/cache'
import { alternateLinks, indexedPaths, origin } from '@/lib/locale-paths'
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { FINE_SILK_CONTENT_UPDATED_AT, fineSilkColourNote } from '@/lib/fine-silk-colour-notes'
import { handFrayedColourNoteUpdatedAt } from '@/lib/hand-frayed-colour-notes'
import { VINTAGE_CRINKLE_CONTENT_UPDATED_AT, vintageCrinkleColourNote } from '@/lib/vintage-crinkle-colour-notes'
import { fabricTypePages, matchesFabricType } from '@/lib/fabric-seo'
import { sellablePublicProducts } from '@/lib/fabric'
import { readActiveSkuRows } from '@/lib/active-skus'
import { RIBBON_HOUSE_SLUGS, RIBBON_HUB_CONTENT_UPDATED_AT, RIBBON_HUB_PATH } from '@/lib/storefront-nav'
import { STOREFRONT_CATALOG_CACHE_TAG, STOREFRONT_JOURNAL_CACHE_TAG } from '@/lib/cache-tags'

// Cache sitemap catalogue reads for 5 minutes and invalidate immediately when
// admin writes products or journal posts (revalidateTag + revalidatePath).
export const revalidate = 300

const MAX_PRODUCT_SITEMAP_IMAGES = 20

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

function sitemapImages(sources, origin, maxImages = 1000) {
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
    if (urls.size === maxImages) break
  }
  return urls.size ? { images: [...urls] } : {}
}

function sellableSkuImages(skus) {
  if (!Array.isArray(skus)) return []
  const out = []
  for (const sku of skus) {
    if (!sku || sku.is_active === false || !(Number(sku.price_gbp) > 0)) continue
    if (Array.isArray(sku.images)) out.push(...sku.images)
  }
  return out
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

// Keep cached payload strictly JSON-serializable (arrays & plain objects, no Map/Date).
const readSitemapSnapshot = unstable_cache(
  async () => {
    const [activeProducts, posts] = await Promise.all([
      readPublishedRows('products', 'slug, collection, specifications, attribute_config, images, updated_at', 'is_active'),
      readPublishedRows('journal_posts', 'slug, cover_image, sections, updated_at', 'is_published'),
    ])
    const skusByProduct = await readActiveSkuRows(
      supabaseAdmin,
      (activeProducts || []).map(product => product.id).filter(Boolean),
      'Unable to generate sitemap',
      { includeImages: true },
    )
    return {
      activeProducts: activeProducts || [],
      posts: posts || [],
      skusByProductEntries: [...skusByProduct.entries()],
    }
  },
  ['storefront-sitemap'],
  { revalidate: 300, tags: [STOREFRONT_CATALOG_CACHE_TAG, STOREFRONT_JOURNAL_CACHE_TAG] },
)

const STATIC_PAGE_UPDATED_AT = {
  '/about': '2026-12-30T00:00:00Z',
  '/contact': '2026-12-18T00:00:00Z',
  '/faq': '2026-12-29T00:00:00Z',
  '/shipping-returns': '2026-12-29T00:00:00Z',
  '/bespoke': '2026-12-29T00:00:00Z',
  '/care-guide': '2026-12-29T00:00:00Z',
  '/ribbon-guide': '2026-12-28T00:00:00Z',
}

export default async function sitemap() {
  const baseUrl = origin

  const { activeProducts, posts, skusByProductEntries } = await readSitemapSnapshot()
  const skusByProduct = new Map(skusByProductEntries)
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
    ...sitemapImages(
      [...(Array.isArray(p.images) ? p.images : []), ...sellableSkuImages(skusByProduct.get(p.id))],
      baseUrl,
      MAX_PRODUCT_SITEMAP_IMAGES,
    ),
    ...modified(
      p.updated_at,
      fineSilkColourNote(p.collection, p.slug) && FINE_SILK_CONTENT_UPDATED_AT,
      handFrayedColourNoteUpdatedAt(p.collection, p.slug),
      vintageCrinkleColourNote(p.collection, p.slug) && VINTAGE_CRINKLE_CONTENT_UPDATED_AT,
    ),
    changeFrequency: 'weekly',
    priority: 0.8,
  }))

  // Collection pages —— 只收录真的有上架商品的系列。
  const collectionsWithProducts = [...new Set((products || []).map(p => p.collection))].filter(Boolean)
  const collectionPages = collectionsWithProducts.map(slug => {
    const collectionProducts = products.filter(product => product.collection === slug)
    return {
      url: `${baseUrl}/collections/${encodeSegment(slug)}`,
      ...modified(
        slug === 'fine-silk-ribbons' && FINE_SILK_CONTENT_UPDATED_AT,
        slug === 'vintage-inspired-ribbons' && VINTAGE_CRINKLE_CONTENT_UPDATED_AT,
        ...collectionProducts.map(product => handFrayedColourNoteUpdatedAt(product.collection, product.slug)),
        ...collectionProducts.map(product => product.updated_at),
      ),
      changeFrequency: 'weekly',
      priority: 0.8,
    }
  })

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

  // /journal 列表页同理：一篇文章都没有的时候不提交，避免软 404。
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
