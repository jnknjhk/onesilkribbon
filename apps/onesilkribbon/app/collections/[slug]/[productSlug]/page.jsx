import { normalizeProductMedia } from '@/lib/media-url.mjs'
import { cache } from 'react'
import { storefrontProduct } from '@/lib/storefront-copy'
import { unstable_cache } from 'next/cache'
import { supabaseAdmin as supabaseServer } from '@osr/core/lib/supabase'
import { permanentRedirect, notFound } from 'next/navigation'
import ProductClient, { FabricProductClient } from './ProductClient'
import { findRenamedProduct } from '@osr/core/lib/product-redirects'
import { safeProductHtml } from '@/lib/product-content'
import { FABRIC_COLLECTION, fabricView, initialFabricSku, orderFabricSkus, sellablePublicProducts, fabricTypeSlug, fabricTypeSpecification, fabricMomme, fabricWidth } from '@/lib/fabric'
import { selectInitialSku, validSkus, orderProductSkus, productGroupSchema, variantUrl, merchantSkuInStock } from '@/lib/product-variants'
import { selectRelatedProducts } from '@/lib/related-products'
import { displayImageUrl } from '@/lib/display-image'
import { FINE_SILK_COLLECTION, FINE_SILK_SOURCE_SLUG, readFineSilkFamily, fineSilkLegacyTarget, fineSilkColourChoices } from '@/lib/fine-silk-ribbons'
import { HAND_FRAYED_COLLECTION, handFrayedColourChoices } from '@/lib/hand-frayed-ribbons'
import { VINTAGE_CRINKLE_COLLECTION, VINTAGE_CRINKLE_SOURCE_SLUG, readVintageCrinkleFamily, vintageCrinkleLegacyTarget, vintageCrinkleColourChoices } from '@/lib/vintage-crinkle-ribbons'
import { fineSilkColourNote } from '@/lib/fine-silk-colour-notes'
import { handFrayedColourNote } from '@/lib/hand-frayed-colour-notes'
import { vintageCrinkleColourNote } from '@/lib/vintage-crinkle-colour-notes'
import { WOOD_SPOOL_SPLIT, productRedirectPath, splitLegacyTarget } from '@/lib/product-splits'
import { readWoodSpoolFamily, woodSpoolSizeChoices } from '@/lib/wooden-spools'
import { breadcrumbList, safeJsonLd } from '@/lib/safe-json-ld'
import { COLLECTION_META } from '@/lib/collections'
import { RIBBON_HOUSE_SLUGS, RIBBON_HUB_PATH } from '@/lib/storefront-nav'
import { fabricTypePages, matchesFabricType } from '@/lib/fabric-seo'
import { buildMetaDescription, fabricProductMetaDescription } from '@/lib/seo-meta'
import { formatGBP, shippingSettingsFromApi } from '@/lib/pricing'
import { readShippingSettings } from '@/lib/read-shipping-settings'
import { currencies, convertGbpAmountString, convertShippingRateMinor, minorToDecimalString, resolveOfferMarket } from '@/lib/markets'
import { CHECKOUT_COUNTRIES } from '@/lib/checkout-countries'
import { markets as readMarketsSnapshot } from '@/lib/market-server'
import { dictionary as readTranslationDictionary } from '@/lib/translations-server'
import {
  feedLanguageForCountry,
  localizeFeedColour,
  localizeFeedDescription,
  localizeFeedSize,
  localizeProductName,
} from '@/lib/feed-localization'
import { productReturnPolicy } from '@/lib/merchant-return-policy'
import { readApprovedProductReviews } from '@/lib/reviews'
import { PRODUCT_DETAIL_CACHE_TAG } from '@/lib/product-detail-cache'
import { getPublicFabricTypes } from '@/lib/fabric-types-server'

export const revalidate = 60

const SITE_ORIGIN = 'https://onesilkribbon.com'
const productCacheOptions = { revalidate: 60, tags: [PRODUCT_DETAIL_CACHE_TAG] }
const siblingVariantUrls = (choices, currentId) => choices.filter(choice => choice.id !== currentId)
  .map(choice => variantUrl(`${SITE_ORIGIN}${choice.path}`, { id: choice.firstSkuId }))

// 运费设置和结账时用的是同一份数据（settings 表），这样结构化数据里申报的运费
// 永远跟实际收的一致——搜索结果写免邮、结账却要付钱是最糟的情况。
// cache() 让 generateMetadata 和页面组件共用同一次查询。
const getSettings = cache(async () => {
  const load = async () => {
    const { settings, error } = await readShippingSettings(supabaseServer)
    if (error) throw new Error('Unable to load shipping settings.')
    return shippingSettingsFromApi(settings)
  }
  try {
    return await (typeof unstable_cache === 'function'
      ? unstable_cache(load, ['storefront-shipping-settings'], { revalidate: 60, tags: [PRODUCT_DETAIL_CACHE_TAG] })()
      : load())
  } catch { return null }
})

const getMarketSnapshot = cache(async () => {
  const load = async () => await readMarketsSnapshot()
  try {
    return await (typeof unstable_cache === 'function'
      ? unstable_cache(load, ['storefront-market-snapshot'], { revalidate: 60, tags: [PRODUCT_DETAIL_CACHE_TAG] })()
      : load())
  } catch { return null }
})

// React cache() 让 metadata 与页面在同次请求内共享结果，Next 数据缓存负责跨请求复用。
// 必须过滤 is_active：少了这个条件，后台下架的商品只要还知道链接就照样能打开，
// 还会带着完整的价格和结构化数据给搜索引擎收录。结账时服务端会拦住不让真的买到，
// 但客户已经点进来选好规格了才被拒，体验很差。
const getProduct = cache(unstable_cache(async (productSlug) => {
  const { data, error } = await supabaseServer
    .from('products').select('*')
    .eq('slug', productSlug)
    .eq('is_active', true)
    .maybeSingle()
  if (error) throw new Error('Unable to load product. Please try again.')
  return storefrontProduct(data)
}, ['product-detail'], productCacheOptions))

const getCachedProductSkus = unstable_cache(async (productId) => {
  const { data, error } = await supabaseServer.from('product_skus').select('*')
    .eq('product_id', productId)
    .eq('is_active', true)
    .order('price_gbp', { ascending: true })
  if (error) throw new Error('Unable to load product options. Please try again.')
  return data
}, ['product-detail-skus'], productCacheOptions)

const getProductSkus = cache(async (product) => {
  const skus = validSkus(await getCachedProductSkus(product.id)).map(normalizeProductMedia)
  return product.collection === FABRIC_COLLECTION ? orderFabricSkus(product, skus) : orderProductSkus(product, skus)
})

async function readRelatedSkuRows(productIds) {
  const byProduct = new Map()
  const batchSize = 200
  const pageSize = 500
  for (let start = 0; start < productIds.length; start += batchSize) {
    const batch = productIds.slice(start, start + batchSize)
    let cursor
    for (;;) {
      let query = supabaseServer
        .from('product_skus')
        .select('id, product_id, price_gbp, is_active')
        .in('product_id', batch).eq('is_active', true)
        .order('id').limit(pageSize)
      if (cursor) query = query.gt('id', cursor)
      const { data, error } = await query
      if (error) throw error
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

const getCollectionSellableCards = unstable_cache(async (collection) => {
  const rows = []
  const pageSize = 500
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabaseServer
      .from('products')
      .select('id, name, slug, images, collection, specifications, attribute_config')
      .eq('collection', collection)
      .eq('is_active', true)
      .order('sort_order', { ascending: true, nullsFirst: false })
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(offset, offset + pageSize - 1)
    if (error) throw error
    rows.push(...(data || []))
    if ((data || []).length < pageSize) break
  }
  const skusByProduct = await readRelatedSkuRows(rows.map(product => product.id).filter(Boolean))
  return sellablePublicProducts(rows, skusByProduct).map(product => {
    const clean = storefrontProduct(product)
    const firstImg = Array.isArray(clean.images) ? clean.images.find(src => typeof src === 'string' && src.trim()) : null
    return {
      id: clean.id,
      name: clean.name,
      slug: clean.slug,
      collection: clean.collection,
      images: firstImg ? [firstImg] : [],
      specifications: clean.specifications,
    }
  })
}, ['product-detail-collection-sellable-cards'], productCacheOptions)

const getRelatedProductPrices = unstable_cache(async (productIds) => {
  const { data, error } = await supabaseServer
    .from('product_skus')
    .select('product_id, price_gbp')
    .in('product_id', productIds)
    .eq('is_active', true)
    .order('price_gbp', { ascending: true })
  if (error) throw error
  const prices = {}
  for (const sku of data || []) {
    const price = Number(sku.price_gbp)
    if (!Number.isFinite(price) || price <= 0) continue
    if (!Object.hasOwn(prices, sku.product_id)) prices[sku.product_id] = sku.price_gbp
  }
  return prices
}, ['product-detail-related-prices'], productCacheOptions)

const getCachedFineSilkFamily = unstable_cache(() => readFineSilkFamily(supabaseServer), ['product-detail-fine-silk-family'], productCacheOptions)
const getCachedWoodSpoolFamily = unstable_cache(() => readWoodSpoolFamily(supabaseServer), ['product-detail-wood-spool-family'], productCacheOptions)
const getCachedFineSilkChoices = unstable_cache(family => fineSilkColourChoices(supabaseServer, family), ['product-detail-fine-silk-choices'], productCacheOptions)
const getCachedHandFrayedChoices = unstable_cache(() => handFrayedColourChoices(supabaseServer), ['product-detail-hand-frayed-choices'], productCacheOptions)
const getCachedVintageCrinkleFamily = unstable_cache(() => readVintageCrinkleFamily(supabaseServer), ['product-detail-vintage-crinkle-family'], productCacheOptions)
const getCachedVintageCrinkleChoices = unstable_cache(family => vintageCrinkleColourChoices(supabaseServer, family), ['product-detail-vintage-crinkle-choices'], productCacheOptions)
const getCachedWoodSpoolChoices = unstable_cache(family => woodSpoolSizeChoices(supabaseServer, family), ['product-detail-wood-spool-choices'], productCacheOptions)
const getCachedProductReviews = unstable_cache(productId => readApprovedProductReviews(productId, supabaseServer), ['product-detail-reviews'], productCacheOptions)

async function getSameWeaveFabricSiblings(product) {
  if (product?.collection !== FABRIC_COLLECTION) return []
  const targetType = fabricTypeSlug(fabricTypeSpecification(product))
  if (!targetType) return []
  const cards = await getCollectionSellableCards(FABRIC_COLLECTION).catch(() => [])
  const siblings = cards
    .filter(card => fabricTypeSlug(fabricTypeSpecification(card)) === targetType)
    .map(card => {
      const momme = fabricMomme(card)
      const width = fabricWidth(card)
      const parts = [momme ? `${momme} Momme` : '', width].filter(Boolean)
      return {
        id: card.id,
        slug: card.slug,
        path: `/collections/${FABRIC_COLLECTION}/${card.slug}`,
        momme: momme || 0,
        widthNum: parseFloat(width) || 0,
        label: parts.length ? parts.join(' · ') : card.name,
      }
    })
    .sort((a, b) => a.momme - b.momme || a.widthNum - b.widthNum || a.slug.localeCompare(b.slug))
  return siblings.length > 1 ? siblings.map(({ id, slug, path, label }) => ({ id, slug, path, label })) : []
}

async function getRelatedProducts(product) {
  const collectionCards = await getCollectionSellableCards(product.collection).catch(() => [])
  const cards = selectRelatedProducts(product, collectionCards, 4)
  if (!cards.length) return []

  const prices = await getRelatedProductPrices(cards.map(card => card.id).sort()).catch(() => ({}))
  return cards.map(card => ({
    id: card.id,
    name: card.name,
    slug: card.slug,
    collection: card.collection,
    images: card.images,
    price: prices[card.id] || 0,
  }))
}

// ── 动态 Metadata ─────────────────────────────────────────────────────────────
export async function generateMetadata({ params }) {
  const { productSlug } = await params
  const product = await getProduct(productSlug)

  if (!product) return { title: 'Product Not Found', robots: { index: false, follow: false } }

  const canonicalPath = `/collections/${product.collection}/${productSlug}`

  // 根布局的 title.template 会自动在 <title> 后面拼上 "| One Silk Ribbon"，
  // 这里给 <title> 用的是不带品牌后缀的短标题；openGraph/twitter 不走 template，
  // 单独给一个带完整品牌的版本，社交平台分享卡片上才不会显得没头没尾。
  // 真丝面料商品名如 "Crepe Satin · 15 Momme · 114 cm" 不含 "Silk"/"Fabric"，
  // 在 <title> 里补上品类词以匹配高意图搜索，同时保留 H1 与数据库原名不变。
  const title = product.collection === 'silk-fabric' && !/\bfabric\b/i.test(product.name || '')
    ? (product.name.includes('·')
      ? product.name.replace(/^([^·]+?)\s*·/, (_, weave) =>
        (/\bsilk\b/i.test(weave) ? `${weave} Fabric ·` : `Silk ${weave} Fabric ·`))
      : (/\bsilk\b/i.test(product.name) ? `${product.name} Fabric` : `Silk ${product.name} Fabric`))
    : product.name
  const socialTitle = `${title} — One Silk Ribbon`
  // 不要再用 slice(0, 160) 直接切正文：线上实测会断在半个单词上（"Crafted fr"），
  // 而且商品描述第一行往往是「色号 | 品类名」，跟 <title> 完全重复，
  // 白白吃掉 40 多个字符的摘要空间。buildMetaDescription 会跳过标题回声、
  // 归一化换行，并在句子或词边界收尾。
  const colourNote = fineSilkColourNote(product.collection, product.slug) || handFrayedColourNote(product.collection, product.slug) || vintageCrinkleColourNote(product.collection, product.slug)
  const fabricTypes = product.collection === 'silk-fabric' ? await getPublicFabricTypes() : []
  let description = buildMetaDescription(colourNote || fabricProductMetaDescription(product, fabricTypes) || product.description, {
    productName: product.name,
    fallback: `Explore ${product.name} from One Silk Ribbon. Check available options, prices and delivery information on the product page.`,
  })
  if (description.length < 120 && (product.collection === 'silk-fabric' ||
      (product.collection === 'studio-tools' && product.slug?.startsWith('artisan-wooden-spool')))) {
    const prices = (await getProductSkus(product)).map(sku => Number(sku.price_gbp)).filter(price => price > 0 && Number.isFinite(price))
    if (prices.length) {
      const price = formatGBP(Math.min(...prices))
      const detail = product.collection === 'silk-fabric'
        ? `Cut to order in 0.1 m steps (1 m ≈ 1.09 yd), from ${price} per metre.`
        : `Prices for this spool size start at ${price}.`
      description = buildMetaDescription(`${description} ${detail}`, { max: 160 })
    }
  } else if (description.length < 115) {
    const collectionFact = {
      'fine-silk-ribbons': '100% mulberry silk on 10m spools, 2mm–13mm widths. Tracked international delivery.',
      'hand-frayed-silk-ribbons': 'Raw-edge hand-torn mulberry silk on wooden spools for wedding bouquets & gifts. Tracked delivery.',
      'vintage-inspired-ribbons': '10mm crinkle mulberry silk on wooden spools. Tracked international delivery & 14-day returns.',
      'handcrafted-adornments': 'Handmade with mulberry silk. Tracked international delivery & 14-day returns.',
      'studio-tools': 'Tracked international delivery with 14-day returns.',
    }[product.collection]
    if (collectionFact) {
      description = buildMetaDescription(`${description} ${collectionFact}`, { max: 160 })
    }
  }
  const cover = Array.isArray(product.images) ? product.images.find(src => typeof src === 'string' && src.trim()) : null
  const image = cover || '/og-image.jpg'

  return {
    title,
    description,
    // URL 里的系列 slug 和商品实际所属系列不一致时（比如后台改了商品的系列），
    // canonical 始终指向按商品真实 collection 算出来的那条 URL，
    // 而不是当前请求里可能过时的 slug 参数——避免同一个商品在两条 URL 下被重复收录。
    alternates: { canonical: canonicalPath },
    openGraph: {
      title: socialTitle,
      description,
      url: `https://onesilkribbon.com${canonicalPath}`,
      siteName: 'One Silk Ribbon',
      locale: 'en_GB',
      images: [{ url: image, alt: product.name }],
      // 注意：Next.js 的 openGraph.type 只接受一个固定枚举（website/article/book/profile/...），
      // 'product' 不在其中，写进这里会在请求时直接抛异常（Invalid OpenGraph type）。
      // og:type=product 和 product:price:* 这几个标签改在下面页面组件里用 <meta property=.../> 手写，
      // 因为 Metadata API 的 other 字段只会渲染成 <meta name=...>，Facebook 官方爬虫按 og 规范只认 property。
    },
    twitter: {
      card: 'summary_large_image',
      title: socialTitle,
      description,
      images: [image],
    },
  }
}

// ── 服务端渲染：预取产品数据 ───────────────────────────────────────────────────
// Read ?sku= server-side (while keeping all catalogue/SKU reads in unstable_cache)
// so Google Merchant Center & Shopping crawlers always see the exact requested
// variant price and availability in SSR HTML and product:price:amount meta tags.
export default async function ProductPage({ params, searchParams }) {
  const { slug, productSlug } = await params
  const query = await searchParams
  const requestedSkuId = typeof query?.sku === 'string' ? query.sku : ''
  const requestedMarket = typeof query?.market === 'string' ? query.market.trim().toUpperCase() : ''
  const product = await getProduct(productSlug)

  // 商品不存在——之前这里不管 product 是不是 null 都照样往下渲染，只是 ProductClient
  // 里显示一个"Product not found"的样子，HTTP 状态码还是 200，不是真的 404
  if (!product) {
    if (slug === FINE_SILK_COLLECTION && productSlug === FINE_SILK_SOURCE_SLUG) {
      const target = await fineSilkLegacyTarget(supabaseServer, requestedSkuId)
      if (target) permanentRedirect(target)
    }
    if (slug === WOOD_SPOOL_SPLIT.collection && productSlug === WOOD_SPOOL_SPLIT.sourceSlug) {
      const target = await splitLegacyTarget(supabaseServer, WOOD_SPOOL_SPLIT, requestedSkuId)
      if (target) permanentRedirect(target)
    }
    if (slug === VINTAGE_CRINKLE_COLLECTION && productSlug === VINTAGE_CRINKLE_SOURCE_SLUG) {
      const target = await vintageCrinkleLegacyTarget(supabaseServer, requestedSkuId)
      if (target) permanentRedirect(target)
    }
    // 商品在后台改过网址：旧链接 301 到现在的网址，而不是 404
    const moved = await findRenamedProduct(supabaseServer, productSlug)
    if (moved) permanentRedirect(await productRedirectPath(supabaseServer, moved, requestedSkuId))
    notFound()
  }

  // URL 里的系列 slug 和商品实际所属系列对不上（后台改了商品分类、或者有人手改了 URL），
  // 301 到按商品真实 collection 算出来的正确 URL，而不是直接 404 或者忍受重复内容
  if (product.collection !== slug) {
    permanentRedirect(await productRedirectPath(supabaseServer, product, requestedSkuId))
  }

  // 同样要过滤 is_active，否则已停用的规格会出现在规格选择器和页面的结构化数据里，
  // 客户能选中、能加进购物车，一路到结账才被服务端拒绝
  // Optional family navigation must never take the whole product page down;
  // redirect targets above keep throwing so database errors stay visible there.
  const handFrayedRequest = slug === HAND_FRAYED_COLLECTION ? getCachedHandFrayedChoices().catch(() => []) : Promise.resolve([])
  const vintageFamilyRequest = slug === VINTAGE_CRINKLE_COLLECTION ? getCachedVintageCrinkleFamily().catch(() => null) : Promise.resolve(null)
  const vintageColoursRequest = vintageFamilyRequest.then(vf => vf?.colours?.[product.id] ? getCachedVintageCrinkleChoices(vf).catch(() => []) : [])
  const familyRequest = slug === FINE_SILK_COLLECTION ? getCachedFineSilkFamily().catch(() => null) : Promise.resolve(null)
  const spoolFamilyRequest = slug === WOOD_SPOOL_SPLIT.collection ? getCachedWoodSpoolFamily().catch(() => null) : Promise.resolve(null)
  const [orderedSkus, settings, related, family, colours, spoolFamily, spoolSizes, fabricTypes] = await Promise.all([
    getProductSkus(product),
    getSettings(),
    getRelatedProducts(product),
    familyRequest,
    familyRequest.then(family => family?.colours?.[product.id] ? getCachedFineSilkChoices(family).catch(() => []) : []),
    spoolFamilyRequest,
    spoolFamilyRequest.then(family => family?.sizes?.[product.id] ? getCachedWoodSpoolChoices(family).catch(() => []) : []),
    product.collection === FABRIC_COLLECTION ? getPublicFabricTypes() : [],
  ])
  const fabricProduct = product.collection === FABRIC_COLLECTION ? fabricView(product, orderedSkus, fabricTypes) : null
  const [handFrayedColours, vintageFamily, vintageColours, fabricWeaveSiblings, reviewSummary, marketSnapshot] = await Promise.all([
    handFrayedRequest,
    vintageFamilyRequest,
    vintageColoursRequest,
    product.collection === FABRIC_COLLECTION ? getSameWeaveFabricSiblings(product).catch(() => []) : [],
    getCachedProductReviews(product.id).catch(() => ({ reviews: [], reviewCount: 0, averageRating: 0 })),
    getMarketSnapshot(),
  ])
  const fabricColours = fabricProduct?.fabric.colours || []
  const initialSku = fabricProduct
    ? initialFabricSku(fabricProduct, orderedSkus, requestedSkuId)
    : selectInitialSku(orderedSkus, requestedSkuId)
  const catalogueOnly = fabricProduct?.fabric.catalogueOnly
  const colourNote = fineSilkColourNote(product.collection, product.slug) || handFrayedColourNote(product.collection, product.slug) || vintageCrinkleColourNote(product.collection, product.slug)
  const spoolSize = spoolFamily?.sizes?.[product.id]
  const group = family?.colours?.[product.id] && colours.length ? {
    id: family.id,
    name: family.name,
    colour: family.colours[product.id],
    siblingUrls: siblingVariantUrls(colours, product.id),
  } : vintageFamily?.colours?.[product.id] && vintageColours.length ? {
    id: vintageFamily.id,
    name: vintageFamily.name,
    colour: vintageFamily.colours[product.id],
    siblingUrls: siblingVariantUrls(vintageColours, product.id),
  } : null
  const spoolGroup = spoolSizes.length ? {
    id: spoolFamily?.id,
    name: spoolFamily?.name,
    size: spoolSize,
    siblingUrls: siblingVariantUrls(spoolSizes, product.id),
  } : null

  // Product Structured Data (JSON-LD)
  const selectedPrice = initialSku ? Number(initialSku.price_gbp) : 0
  const hasPrice = selectedPrice > 0
  const initialInStock = initialSku
    ? merchantSkuInStock(product, initialSku)
    : orderedSkus.some(sku => merchantSkuInStock(product, sku))
  const ogAvailability = initialInStock ? 'instock' : 'oos'

  const productUrl = `https://onesilkribbon.com/collections/${slug}/${productSlug}`
  const fabricColourNameById = new Map(fabricColours.filter(colour => colour.skuId).map(colour => [colour.skuId, colour.name]))
  const schemaSkus = fabricProduct
    ? orderedSkus.filter(sku => fabricColourNameById.has(sku.id)).map(sku => ({
      ...sku,
      colour: fabricColourNameById.get(sku.id) || sku.colour,
      ...(sku.attributes && typeof sku.attributes === 'object' ? { attributes: { ...sku.attributes } } : {}),
    }))
    : orderedSkus

  // Identifier markup uses existing SKU records; do not fabricate GTINs or
  // derive new manufacturer identifiers from the page URL.
  // ── 配送与退货的结构化数据 ────────────────────────────────────────────────
  // 运费取后台 settings 的真实值（和结账时算的是同一份数据），不是写死的。
  // 满额免邮时，一件商品是否免邮取决于整车金额，单品页面无法确定，
  // 所以这里申报的是「不满额时的标准运费」——宁可报高不报低，免得客户看到
  // 搜索结果写免邮、到结账却要付钱。
  const marketRules = marketSnapshot?.model?.rules || marketSnapshot?.rules || {}
  const shippingCountryCodes = CHECKOUT_COUNTRIES
    .filter(country => marketRules[country.code]?.mode !== 'closed')
    .map(country => country.code)
  const shippingDetails = settings ? {
    '@type': 'OfferShippingDetails',
    shippingRate: {
      '@type': 'MonetaryAmount',
      value: settings.freeShippingEnabled && Number(settings.freeShippingThreshold) === 0 ? '0.00' : settings.shippingRate,
      currency: 'GBP',
    },
    shippingDestination: { '@type': 'DefinedRegion', addressCountry: shippingCountryCodes },
    deliveryTime: {
      '@type': 'ShippingDeliveryTime',
      // /shipping-returns：付款后 2 个工作日内发出
      handlingTime: { '@type': 'QuantitativeValue', minValue: 0, maxValue: 2, unitCode: 'DAY' },
      // /shipping-returns：空运，发出后通常 7–15 天送达
      transitTime: { '@type': 'QuantitativeValue', minValue: 7, maxValue: 15, unitCode: 'DAY' },
    },
    ...(settings.freeShippingEnabled && Number(settings.freeShippingThreshold) > 0 ? {
      // 满 £49 免邮，写成"订单满额免运费"这条单独的规则
      shippingSettingsLink: `${SITE_ORIGIN}/shipping-returns`,
    } : {}),
  } : undefined

  // Do not invent exclusions or a price-expiry date. Standard fixed catalogue
  // options use the 14-day return window; cut-to-order silk fabric uses
  // MerchantReturnNotPermitted (faulty/incorrect always covered).
  const returnPolicy = productReturnPolicy(product, shippingCountryCodes)
  const resolvedMarket = marketSnapshot ? resolveOfferMarket(requestedMarket, marketSnapshot) : null
  const requestedLang = typeof query?.lang === 'string' ? query.lang : ''
  const marketLang = resolvedMarket ? feedLanguageForCountry(resolvedMarket.country, requestedLang) : 'en'
  const marketDict = marketLang !== 'en'
    ? await readTranslationDictionary(marketLang).catch(() => null)
    : null
  const marketEntries = marketDict?.entries || null
  const localizedMarketName = marketEntries ? localizeProductName(marketEntries, product, product.name) : product.name
  const localizedMarketDesc = marketEntries
    ? localizeFeedDescription({
      lang: marketLang,
      entries: marketEntries,
      product,
      localizedTitle: localizedMarketName,
    })
    : ''
  const offerMarket = resolvedMarket
    ? {
      country: resolvedMarket.country,
      currency: resolvedMarket.currency,
      formatPrice: amount => convertGbpAmountString(amount, resolvedMarket.currency, resolvedMarket.rate),
      ...(marketEntries ? {
        localizeName: name => localizeProductName(marketEntries, product, name),
        localizedDescription: localizedMarketDesc,
        localizeColor: color => localizeFeedColour(marketEntries, color),
        localizeSize: size => localizeFeedSize(marketEntries, size),
      } : {}),
    }
    : null
  const offerShippingDetails = resolvedMarket && resolvedMarket.delivery ? {
    '@type': 'OfferShippingDetails',
    shippingRate: {
      '@type': 'MonetaryAmount',
      value: resolvedMarket.delivery.freeShippingEnabled && Number(resolvedMarket.delivery.freeShippingThreshold) === 0
        ? minorToDecimalString(0, resolvedMarket.currency)
        : minorToDecimalString(
          convertShippingRateMinor(resolvedMarket.delivery.shippingRate, resolvedMarket.currency, resolvedMarket.rate),
          resolvedMarket.currency
        ),
      currency: resolvedMarket.currency,
    },
    shippingDestination: { '@type': 'DefinedRegion', addressCountry: resolvedMarket.country },
    deliveryTime: {
      '@type': 'ShippingDeliveryTime',
      handlingTime: { '@type': 'QuantitativeValue', minValue: 0, maxValue: 2, unitCode: 'DAY' },
      transitTime: { '@type': 'QuantitativeValue', minValue: 7, maxValue: 15, unitCode: 'DAY' },
    },
    ...(resolvedMarket.delivery.freeShippingEnabled && Number(resolvedMarket.delivery.freeShippingThreshold) > 0 ? {
      shippingSettingsLink: `${SITE_ORIGIN}/shipping-returns`,
    } : {}),
  } : shippingDetails
  const offerReturnPolicy = resolvedMarket ? productReturnPolicy(product, resolvedMarket.country) : returnPolicy
  const displayCurrency = offerMarket ? offerMarket.currency : 'GBP'
  const displaySelectedPrice = hasPrice
    ? (offerMarket ? offerMarket.formatPrice(selectedPrice) : selectedPrice.toFixed(2))
    : ''
  const typePage = fabricProduct && fabricTypePages.find(page => matchesFabricType(product, page.id))
  const isRibbonHouse = RIBBON_HOUSE_SLUGS.includes(product.collection)
  const breadcrumb = breadcrumbList([
    { title: 'One Silk Ribbon', path: '/' },
    ...(isRibbonHouse
      ? [{ title: 'Silk Ribbons', path: RIBBON_HUB_PATH }]
      : fabricProduct
        ? []
        : [{ title: 'Collections', path: '/collections' }]),
    { title: COLLECTION_META[product.collection]?.name || 'Products', path: '/collections/' + product.collection },
    ...(typePage ? [typePage] : []),
    { title: product.name, path: productUrl },
  ], SITE_ORIGIN)

  // Resolve every client-facing image through the server manifest once and keep
  // a mapped -> original lookup so the client can link to the full-resolution
  // file without bundling the manifest. Raw product/sku objects are untouched
  // for JSON-LD above.
  const originalImages = {}
  const mapDisplayImage = source => {
    if (typeof source !== 'string' || !source) return source
    const mapped = displayImageUrl(source)
    if (typeof mapped === 'string' && mapped && mapped !== source && !Object.hasOwn(originalImages, mapped)) {
      originalImages[mapped] = source
    }
    return mapped
  }
  const mapImageList = images => Array.isArray(images) ? images.map(image => mapDisplayImage(image)) : images
  const mapMediaOption = option => {
    if (!option || typeof option !== 'object' || typeof option.image !== 'string' || !option.image) return option
    return { ...option, image: mapDisplayImage(option.image) }
  }
  const mapAttributeConfig = config => Array.isArray(config)
    ? config.map(attribute => Array.isArray(attribute?.options)
      ? { ...attribute, options: attribute.options.map(mapMediaOption) }
      : attribute)
    : config
  const mapProductMedia = item => {
    if (!item || typeof item !== 'object') return item
    return {
      ...item,
      ...(Array.isArray(item.images) ? { images: mapImageList(item.images) } : {}),
      ...(Array.isArray(item.attribute_config) ? { attribute_config: mapAttributeConfig(item.attribute_config) } : {}),
    }
  }
  const mapChoiceMedia = choice => {
    if (!choice || typeof choice !== 'object') return choice
    return {
      ...choice,
      ...(Object.hasOwn(choice, 'image') ? { image: mapDisplayImage(choice.image) } : {}),
      ...(Object.hasOwn(choice, 'images') ? { images: mapImageList(choice.images) } : {}),
    }
  }
  const mapFabricProductMedia = item => {
    const mapped = mapProductMedia(item)
    if (!mapped?.fabric || typeof mapped.fabric !== 'object') return mapped
    const fabric = mapped.fabric
    return {
      ...mapped,
      fabric: {
        ...fabric,
        image: mapDisplayImage(fabric.image),
        images: mapImageList(fabric.images),
        colours: Array.isArray(fabric.colours)
          ? fabric.colours.map(colour => colour && typeof colour === 'object'
            ? { ...colour, image: mapDisplayImage(colour.image) }
            : colour)
          : fabric.colours,
      },
    }
  }

  const clientProduct = mapProductMedia(product)
  let clientSkus = Array.isArray(orderedSkus) ? orderedSkus.map(mapProductMedia) : orderedSkus
  const clientInitialSku = initialSku ? mapProductMedia(initialSku) : initialSku
  const clientRelated = Array.isArray(related) ? related.map(mapProductMedia) : related
  const clientColours = Array.isArray(colours) ? colours.map(mapChoiceMedia) : colours
  const clientSpoolSizes = Array.isArray(spoolSizes) ? spoolSizes.map(mapChoiceMedia) : spoolSizes
  const clientFabricProduct = fabricProduct ? mapFabricProductMedia(fabricProduct) : null
  const clientHandFrayedColours = Array.isArray(handFrayedColours) ? handFrayedColours.map(mapChoiceMedia) : []
  const clientVintageColours = Array.isArray(vintageColours) ? vintageColours.map(mapChoiceMedia) : []
  const slimFabricProduct = clientFabricProduct ? {
    id: clientFabricProduct.id,
    name: clientFabricProduct.name,
    slug: clientFabricProduct.slug,
    collection: clientFabricProduct.collection,
    images: clientFabricProduct.images,
    specifications: clientFabricProduct.specifications,
    description: clientFabricProduct.description,
    descriptionHtml: safeProductHtml(product.description),
    careInstructions: typeof product.care_instructions === 'string' ? product.care_instructions.trim() : '',
    careInstructionsHtml: safeProductHtml(product.care_instructions),
    fabric: clientFabricProduct.fabric,
  } : null
  if (fabricProduct && Array.isArray(clientSkus)) {
    clientSkus = clientSkus.map(sku => ({
      id: sku.id,
      sku_code: sku.sku_code,
      price_gbp: sku.price_gbp,
      colour: sku.colour,
      width_mm: sku.width_mm,
      length_m: sku.length_m,
      is_active: sku.is_active,
      attributes: sku.attributes,
    }))
  } else if (Array.isArray(clientSkus)) {
    clientSkus = clientSkus.map(sku => ({
      id: sku.id,
      sku_code: sku.sku_code,
      price_gbp: sku.price_gbp,
      stock_qty: sku.stock_qty,
      colour: sku.colour,
      ...(sku.colour_hex ? { colour_hex: sku.colour_hex } : {}),
      ...(sku.width_mm != null ? { width_mm: sku.width_mm } : {}),
      ...(sku.length_m != null ? { length_m: sku.length_m } : {}),
      is_active: sku.is_active,
      ...(sku.attributes ? { attributes: sku.attributes } : {}),
      ...(Array.isArray(sku.images) && sku.images.length ? { images: sku.images } : {}),
    }))
  }

  const productJsonLd = !catalogueOnly && schemaSkus.length
    ? productGroupSchema(product, schemaSkus, productUrl, offerShippingDetails, offerReturnPolicy, group || spoolGroup, displayImageUrl, offerMarket)
    : null
  if (productJsonLd && reviewSummary?.reviewCount > 0 && reviewSummary?.averageRating > 0) {
    productJsonLd.aggregateRating = {
      '@type': 'AggregateRating',
      ratingValue: Number(reviewSummary.averageRating).toFixed(1),
      reviewCount: reviewSummary.reviewCount,
      bestRating: 5,
      worstRating: 1,
    }
  }

  return (
    <>
      {!catalogueOnly && (
        <>
          {/* generateMetadata 里的 openGraph.type 不能设成 'product'（Next.js 会校验报错），
              这几个标签只能在这里手写 property=，Facebook/Pinterest 的商品富预览靠它们触发 */}
          <meta property="og:type" content="product" />
          <meta property="product:brand" content="One Silk Ribbon" />
          {hasPrice && <>
            <meta property="product:price:amount" content={displaySelectedPrice} />
            <meta property="product:price:currency" content={displayCurrency} />
            <meta property="og:price:amount" content={displaySelectedPrice} />
            <meta property="og:price:currency" content={displayCurrency} />
            <meta property="product:availability" content={ogAvailability} />
            <meta property="og:availability" content={ogAvailability} />
          </>}
        </>
      )}
      {product && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: safeJsonLd([
            ...(productJsonLd ? [productJsonLd] : []),
            { '@context': 'https://schema.org', ...breadcrumb },
          ]) }}
        />
      )}
      {slimFabricProduct ? (
        <FabricProductClient
          key={product.id}
          product={slimFabricProduct}
          typePage={typePage ? { title: typePage.title, path: typePage.path } : undefined}
          initialSkuId={initialSku?.id || ''}
          initialShippingSettings={settings}
          related={clientRelated}
          weaveSiblings={fabricWeaveSiblings}
          initialReviews={reviewSummary}
          skus={clientSkus}
          originalImages={originalImages}
        />
      ) : (
        <ProductClient key={product.id} initialProduct={{ ...clientProduct, descriptionHtml: safeProductHtml(product.description), careInstructionsHtml: safeProductHtml(product.care_instructions) }} initialSkus={clientSkus} initialSku={clientInitialSku} initialShippingSettings={settings} slug={productSlug} related={clientRelated} colours={slug === HAND_FRAYED_COLLECTION ? clientHandFrayedColours : slug === VINTAGE_CRINKLE_COLLECTION ? clientVintageColours : clientColours} colourNote={colourNote} spoolSizes={clientSpoolSizes} initialReviews={reviewSummary} originalImages={originalImages} />
      )}
    </>
  )
}
