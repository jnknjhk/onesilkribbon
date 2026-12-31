import { alternateLinks, localPath } from '@/lib/locale-paths'
import { localizedPage } from '@/lib/localized-seo'
import { productTitle } from '@/lib/languages'
import { cache } from 'react'
import { unstable_cache } from 'next/cache'
import { storefrontProduct } from '@/lib/storefront-copy'
import { safeJsonLd } from '@/lib/safe-json-ld'
import { supabaseAdmin as supabaseServer } from '@osr/core/lib/supabase'
import { notFound } from 'next/navigation'
import CollectionClient from './CollectionClient'
import { COLLECTION_META } from '@/lib/collections'
import { RIBBON_HOUSE_SLUGS, RIBBON_HUB_PATH } from '@/lib/storefront-nav'
import { FABRIC_COLLECTION, buildFabricFilters, compactFabricCard, fabricCollectionCard, sellablePublicProducts } from '@/lib/fabric'
import { getPublicFabricTypes } from '@/lib/fabric-types-server'
import { displayImageUrl } from '@/lib/display-image'
import { STOREFRONT_CATALOG_CACHE_TAG, STOREFRONT_JOURNAL_CACHE_TAG, STOREFRONT_SITE_IMAGES_CACHE_TAG } from '@/lib/cache-tags'

export const revalidate = 60

// Enable on-demand ISR for collection URLs without enumerating them at build time.
export function generateStaticParams() {
  return []
}

const PUBLIC_ORIGIN = 'https://onesilkribbon.com'
const normalizePublicImage = value => typeof value === 'string'
  ? value.replace(/^http:\/\/(?:127\.0\.0\.1|localhost):8100(\/storage\/v1\/object\/public\/media\/)/i, PUBLIC_ORIGIN + '$1')
  : value
const absoluteImageUrl = value => {
  if (typeof value !== 'string' || !value.trim()) return null
  const normalized = normalizePublicImage(value.trim())
  if (/^https?:\/\//i.test(normalized)) return normalized
  if (normalized.startsWith('/') && !normalized.startsWith('//')) return PUBLIC_ORIGIN + normalized
  return null
}

// seoTitle 只用于 <title>，name 继续给 H1、面包屑、结构化数据用。
// 原来集合页 <title> 直接取 name，拼上品牌模板也只有 36 个字符——
// "Fine Silk Ribbons | One Silk Ribbon"，把 60 字符的标题位浪费了将近一半，
// 而 "2mm silk ribbon"、"hand frayed silk ribbon" 这类规格词恰恰是
// 大词抢不过、又确实有人搜的长尾。这里只做加法：保留原名，补规格和品类。


// generateMetadata 和页面组件都要用同一张 hero 图，用 cache() 包一层避免同一次请求打两次库
const getHeroImage = cache(unstable_cache(async (slug) => {
  const { data } = await supabaseServer.from('site_images').select('url').eq('key', `hero_${slug}`).single()
  return normalizePublicImage(data?.url) || null
}, ['collection-hero-image'], {
  revalidate: 60,
  tags: [STOREFRONT_SITE_IMAGES_CACHE_TAG],
}))

// Metadata and the visible catalog must use the same successful snapshot.
const getActiveProducts = cache(unstable_cache(async (slug) => {
  const columns = slug === FABRIC_COLLECTION
    ? 'id, name, slug, first_image:images->>0, collection, specifications, attribute_config'
    : 'id, name, slug, first_image:images->>0, is_featured'
  const { data, error } = await supabaseServer
    .from('products')
    .select(columns)
    .eq('collection', slug)
    .eq('is_active', true)
    .order('sort_order', { ascending: true, nullsFirst: false })
    .order('created_at', { ascending: true })
  if (error) throw new Error('Unable to load collection products. Please try again.')
  let rows = data || []
  // A capped first response could silently truncate a large collection; re-read
  // every row in stable pages once the response reaches the page size.
  if (rows.length >= 500) {
    rows = []
    const pageSize = 500
    for (let offset = 0; ; offset += pageSize) {
      const { data: page, error: pageError } = await supabaseServer
        .from('products')
        .select(columns)
        .eq('collection', slug)
        .eq('is_active', true)
        .order('sort_order', { ascending: true, nullsFirst: false })
        .order('created_at', { ascending: true })
        .order('id', { ascending: true })
        .range(offset, offset + pageSize - 1)
      if (pageError) throw new Error('Unable to load collection products. Please try again.')
      rows.push(...(page || []))
      if ((page || []).length < pageSize) break
    }
  }
  return rows.map(storefrontProduct)
}, ['collection-active-products'], {
  revalidate: 60,
  tags: [STOREFRONT_CATALOG_CACHE_TAG],
}))

const firstProductImage = product => normalizePublicImage(product?.first_image) || null

const getCollectionSkuRows = unstable_cache(async (fabric, productIds) => {
  const skusByProduct = new Map()
  const pageSize = 500
  const batchSize = 200
  for (let start = 0; start < productIds.length; start += batchSize) {
    const batch = productIds.slice(start, start + batchSize)
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await supabaseServer
        .from('product_skus')
        .select(fabric ? 'product_id, id, price_gbp, colour_hex, colour, attributes, is_active' : 'product_id, id, price_gbp, colour_hex, stock_qty, is_active')
        .in('product_id', batch)
        .eq('is_active', true)
        .order('price_gbp', { ascending: true })
        .order('id')
        .range(offset, offset + pageSize - 1)
      if (error) throw new Error('Unable to load collection prices. Please try again.')
      for (const sku of data || []) {
        const price = Number(sku.price_gbp)
        if (!Number.isFinite(price) || price <= 0) continue
        if (!skusByProduct.has(sku.product_id)) skusByProduct.set(sku.product_id, [])
        skusByProduct.get(sku.product_id).push(sku)
      }
      if ((data || []).length < pageSize) break
    }
  }
  return [...skusByProduct.entries()]
}, ['collection-sku-rows'], {
  revalidate: 60,
  tags: [STOREFRONT_CATALOG_CACHE_TAG],
})

// Metadata and the visible catalog share one snapshot of active products and
// their sellable SKU evidence, so unsellable active rows never reach either.
const getCollectionSnapshot = cache(async (slug) => {
  const rawProducts = await getActiveProducts(slug)
  if (!rawProducts.length) {
    return { rawProducts, sellableProducts: [], skusByProduct: new Map(), fallbackImage: null }
  }
  const fabric = slug === FABRIC_COLLECTION
  const productIds = rawProducts.map(product => product.id).filter(Boolean)
  const skusByProduct = new Map(await getCollectionSkuRows(fabric, productIds))
  const sellableProducts = sellablePublicProducts(rawProducts, skusByProduct)
  return {
    rawProducts,
    sellableProducts,
    skusByProduct,
    fallbackImage: firstProductImage(sellableProducts[0]),
  }
})

const getRelatedJournalArticle = unstable_cache(async (journalSlug) => {
  if (!journalSlug) return null
  const { data } = await supabaseServer.from('journal_posts')
    .select('slug, title').eq('slug', journalSlug).eq('is_published', true).maybeSingle()
  return data || null
}, ['collection-related-article'], {
  revalidate: 60,
  tags: [STOREFRONT_JOURNAL_CACHE_TAG],
})

export async function generateMetadata({ params }) {
  const { slug } = await params
  const meta = COLLECTION_META[slug]
  if (!meta) return { title: 'Collection', robots: { index: false, follow: false } }

  // 系列还没上架商品时先别让它进索引（比如 patterned-ribbons 是特意留空等新品的）。
  // follow 保持开启，页面上的导航链接权重照常传递；上架第一个商品后会自动恢复收录，
  // 不需要回来改代码。
  let products
  let socialImage
  if (slug === FABRIC_COLLECTION) {
    const fabric = await getFabricCollection()
    products = fabric.products
    socialImage = fabric.hero
  } else {
    const [snapshot, hero] = await Promise.all([getCollectionSnapshot(slug), getHeroImage(slug)])
    products = snapshot.sellableProducts
    socialImage = hero || snapshot.fallbackImage
  }
  const socialImageUrl = absoluteImageUrl(
    typeof displayImageUrl === 'function' ? displayImageUrl(normalizePublicImage(socialImage)) : socialImage,
  )
  // 根布局的 title.template 会自动拼上 "| One Silk Ribbon"，<title> 用短标题；
  // openGraph/twitter 不走 template，单独给带完整品牌的版本。
  // 英文站集合页根据 GSC 真实查询词优化 SERP 标题与摘要（不改动 COLLECTION_META 以保持多语言翻译键稳定）。
  const enSeo = {
    'fine-silk-ribbons': {
      title: 'Thin Silk Embroidery Ribbon, 2mm–13mm',
      desc: 'Shop ultra-fine 100% mulberry silk embroidery ribbon on 10m spools in 2mm–13mm widths for silk ribbon embroidery, doll clothes & mini bows. Tracked delivery.',
    },
    'hand-frayed-silk-ribbons': {
      title: 'Frayed Silk Ribbon for Wedding Bouquets',
      desc: 'Hand-frayed raw-edge mulberry silk ribbon on wooden spools for bridal bouquets, invitations & gifts. 0.5"–2.5" widths, 16–30 momme. Tracked delivery.',
    },
    'vintage-inspired-ribbons': {
      title: 'Vintage Crinkle Silk Ribbon — 10mm Spools',
      desc: 'Shop 10mm vintage crinkled 100% mulberry silk ribbon on wooden spools for wedding bouquets, stationery & luxury gift wrapping. Tracked international delivery.',
    },
    'silk-fabric': {
      title: 'Mulberry Silk Fabric by the Metre & Yard',
      desc: 'Shop 100% mulberry silk fabric by the metre (1 m ≈ 1.09 yd), cut to order in 0.1 m steps. Chiffon, crepe satin (charmeuse), habotai, organza & twill.',
    },
    'studio-tools': {
      title: 'Wooden Ribbon Spools & Embroidery Frames',
      desc: 'Explore hardwood wooden ribbon spools, adjustable beechwood embroidery hoops and tabletop stands designed for silk ribbon storage and needlework.',
    },
  }[slug]
  const title = enSeo?.title || meta.seoTitle || meta.name
  const description = enSeo?.desc || meta.desc
  const socialTitle = `${meta.name} | One Silk Ribbon`

  const alternates = products.length ? alternateLinks('/collections/' + slug) : { canonical: '/collections/' + slug }
  const alternateLocale = alternates.languages
    ? ['zh_CN', 'de_DE', 'fr_FR', 'es_ES', 'it_IT', 'ja_JP']
    : undefined

  return {
    title,
    description,
    alternates,
    ...(products.length === 0 ? { robots: { index: false, follow: true } } : {}),
    openGraph: {
      title: socialTitle,
      description,
      url: `https://onesilkribbon.com/collections/${slug}`,
      siteName: 'One Silk Ribbon',
      locale: 'en_GB',
      ...(alternateLocale ? { alternateLocale } : {}),
      type: 'website',
      images: socialImageUrl ? [{ url: socialImageUrl, alt: meta.name }] : [],
    },
    twitter: {
      card: 'summary_large_image',
      title: socialTitle,
      description,
      images: socialImageUrl ? [socialImageUrl] : [],
    },
  }
}

async function readCollectionCards(slug, fabricTypes = []) {
  const { sellableProducts: rawProducts, skusByProduct, fallbackImage } = await getCollectionSnapshot(slug)
  const fabric = slug === FABRIC_COLLECTION
  if (!rawProducts.length) return { products: [], fallbackImage }

  if (fabric) {
    const products = rawProducts.map(product => {
      const firstImage = firstProductImage(product)
      const image = firstImage ? displayImageUrl(firstImage) : null
      return fabricCollectionCard({
        ...product, images: image ? [image] : [],
      }, skusByProduct.get(product.id) || [], fabricTypes)
    })
    return { products, fallbackImage }
  }

  // Keep the catalogue order within each group, including older unmarked products.
  const products = rawProducts.toSorted((a, b) => Number(b.is_featured === true) - Number(a.is_featured === true))
    .map(({ id, name, slug: productSlug, first_image }) => {
      const skus = skusByProduct.get(id) || []
      const inStock = skus.some(s => Number(s.stock_qty) > 0)
      const hexes = [...new Set(skus.map(s => s.colour_hex).filter(h => typeof h === 'string' && h.trim()))].slice(0, 5)
      return {
        id, name, slug: productSlug, image: displayImageUrl(first_image || null),
        lowestPrice: parseFloat(skus[0]?.price_gbp || 0),
        firstSku: skus[0] || null,
        inStock,
        hexes,
      }
    })
  return { products, fallbackImage }
}

async function readCollection(slug, fabricTypes = []) {
  const journalSlug = COLLECTION_META[slug].journalSlug
  const [heroImage, relatedArticle, { products, fallbackImage }] = await Promise.all([
    getHeroImage(slug),
    getRelatedJournalArticle(journalSlug),
    readCollectionCards(slug, fabricTypes),
  ])
  return { hero: displayImageUrl(heroImage || fallbackImage), relatedArticle, products }
}

// Share the same catalogue snapshot across fabric filter URLs.
const getFabricCollection = cache(unstable_cache(async () => {
  const fabricTypes = await getPublicFabricTypes()
  const collection = await readCollection(FABRIC_COLLECTION, fabricTypes)
  return { ...collection, filterOptions: buildFabricFilters(collection.products, fabricTypes) }
}, ['fabric-collection-cards'], {
  revalidate: 60,
  tags: [STOREFRONT_CATALOG_CACHE_TAG, STOREFRONT_JOURNAL_CACHE_TAG, STOREFRONT_SITE_IMAGES_CACHE_TAG],
}))

export default async function CollectionPage({ params }) {
  const { slug } = await params
  const meta = COLLECTION_META[slug]
  // 系列 slug 不在这 6 个已知系列里——之前这里不管 meta 存不存在都照样往下渲染，
  // 只是显示成一个空的、用 slug 当标题的页面，HTTP 状态码还是 200，不是真的 404
  if (!meta) notFound()

  const isFabric = slug === FABRIC_COLLECTION
  // Keep CollectionPage free of request-time query parameters so ISR prerendering
  // succeeds for /collections/silk-fabric; FabricCollectionClient reads URL
  // filters from window.location.search on mount.
  const { hero, relatedArticle, products, filterOptions } = isFabric
    ? await getFabricCollection()
    : await readCollection(slug)

  const { lang } = await params
  const path = '/collections/' + slug
  if (lang && !products.length) notFound()
  const { t, words, tag } = lang ? await localizedPage(lang,path) : { t:value => value, words:{}, tag:'en' }
  const url = 'https://onesilkribbon.com' + localPath(path,lang)
  const isRibbonHouse = typeof RIBBON_HOUSE_SLUGS !== 'undefined' && RIBBON_HOUSE_SLUGS.includes(slug)
  const ribbonHubPath = typeof RIBBON_HUB_PATH !== 'undefined' ? RIBBON_HUB_PATH : '/collections/silk-ribbons'
  const homeCrumb = { name: 'One Silk Ribbon', item: 'https://onesilkribbon.com' + localPath('/', lang) }
  const crumbChain = lang && isFabric
    ? [homeCrumb, { name: t(meta.name), item: url }]
    : isRibbonHouse
      ? [homeCrumb, { name: t('Mulberry Silk Ribbons'), item: 'https://onesilkribbon.com' + localPath(ribbonHubPath, lang) }, { name: t(meta.name), item: url }]
      : [homeCrumb, { name: t('Collections'), item: 'https://onesilkribbon.com' + localPath('/collections', lang) }, { name: t(meta.name), item: url }]
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: t(meta.name),
    inLanguage:tag,
    description:t(meta.desc),
    url,
    breadcrumb: {
      '@type': 'BreadcrumbList',
      itemListElement: crumbChain.map((crumb, index) => ({
        '@type': 'ListItem', position: index + 1, name: crumb.name, item: crumb.item,
      })),
    },
    // 列出这个系列里实际有哪些商品。少了它，Google 只知道"这是一个系列页"，
    // 不知道页面上陈列着什么，也就无从把系列页和具体商品关联起来。
    ...(products.length > 0 ? {
      mainEntity: {
        '@type': 'ItemList',
        numberOfItems: products.length,
        itemListElement: products.map((p, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          url: `https://onesilkribbon.com/collections/${slug}/${p.slug}`,
          name: productTitle(words,p.id,p.name),
        })),
      },
    } : {}),
  }

  const clientProducts = isFabric
    ? (products || []).map(compactFabricCard)
    : (products || [])

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonLd(jsonLd) }}
      />
      <CollectionClient locale={lang} initialProducts={clientProducts} slug={slug} initialHeroImage={hero} relatedArticle={relatedArticle}
        fabricFilterOptions={filterOptions} />
    </>
  )
}
