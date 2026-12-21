import { normalizeMediaUrl } from '@/lib/media-url.mjs'
import { alternateLinks, ogAlternateLocales } from '@/lib/locale-paths'
import { storefrontCopy } from '@/lib/storefront-copy'
import { supabaseAdmin as supabaseServer } from '@osr/core/lib/supabase'
import { COLLECTION_SLUGS } from '@/lib/collections'
import { sellablePublicProducts } from '@/lib/fabric'
import { FREE_SHIPPING_THRESHOLD } from '@/lib/pricing'
import { readShippingSettings } from '@/lib/read-shipping-settings'
import { RIBBON_HOUSES, RIBBON_HUB_PATH } from '@/lib/storefront-nav'
import { displayImageUrl } from '@/lib/display-image'
import { unstable_cache } from 'next/cache'
import { STOREFRONT_CATALOG_CACHE_TAG, STOREFRONT_JOURNAL_CACHE_TAG, STOREFRONT_SITE_IMAGES_CACHE_TAG } from '@/lib/cache-tags'
import HomeClient from './HomeClient'

export const revalidate = 60
export const metadata = {
  alternates: alternateLinks('/'),
  openGraph: {
    title: '100% Mulberry Silk Ribbons & Fabric UK | One Silk Ribbon',
    description: 'Shop 100% Grade 6A mulberry silk ribbons for bridal bouquets, embroidery & gifts, plus silk fabric by the metre. Tracked UK & international delivery.',
    url: 'https://onesilkribbon.com',
    siteName: 'One Silk Ribbon',
    locale: 'en_GB',
    alternateLocale: ogAlternateLocales('/', 'en'),
    type: 'website',
    images: [{ url: '/og-image.jpg', width: 1200, height: 630, alt: '100% Mulberry Silk Ribbons & Fabric UK | One Silk Ribbon' }],
  },
}

const firstImage = product => {
  const images = Array.isArray(product?.images) ? product.images : []
  const image = normalizeMediaUrl(images.find(image => typeof image === 'string' && image.trim())) || null
  return image ? displayImageUrl(image) : null
}

async function readActiveHomepageProducts() {
  const columns = 'id, name, slug, images, collection, sort_order, is_featured, created_at, specifications, attribute_config'
  const pageSize = 500
  const rows = []
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabaseServer
      .from('products')
      .select(columns)
      .eq('is_active', true)
      .order('sort_order', { ascending: true, nullsFirst: false })
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(offset, offset + pageSize - 1)
    if (error) throw new Error('Unable to load the studio catalogue. Please try again.')
    rows.push(...(data || []))
    if ((data || []).length < pageSize) return rows
  }
}

async function readActivePriceSkus(productIds) {
  const rows = []
  const pageSize = 500
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabaseServer
      .from('product_skus')
      .select('product_id, price_gbp, colour_hex')
      .in('product_id', productIds)
      .eq('is_active', true)
      .order('price_gbp', { ascending: true })
      .order('id')
      .range(offset, offset + pageSize - 1)
    if (error) throw new Error('Unable to load studio prices. Please try again.')
    rows.push(...(data || []))
    if ((data || []).length < pageSize) return rows
  }
}

const getCachedHomepageProducts = unstable_cache(readActiveHomepageProducts, ['homepage-active-products'], {
  revalidate: 60,
  tags: [STOREFRONT_CATALOG_CACHE_TAG],
})
const getCachedHomepagePriceSkus = unstable_cache(readActivePriceSkus, ['homepage-price-skus'], {
  revalidate: 60,
  tags: [STOREFRONT_CATALOG_CACHE_TAG],
})
const getCachedHomepageSiteImages = unstable_cache(async () => {
  const { data } = await supabaseServer.from('site_images').select('key, url')
  return data || []
}, ['homepage-site-images'], {
  revalidate: 60,
  tags: [STOREFRONT_SITE_IMAGES_CACHE_TAG],
})
const getCachedHomepageJournal = unstable_cache(async () => {
  const { data } = await supabaseServer
    .from('journal_posts')
    .select('slug, title, category, excerpt, cover_image, published_at')
    .eq('is_published', true)
    .order('published_at', { ascending: false })
    .limit(3)
  return data || []
}, ['homepage-journal'], {
  revalidate: 60,
  tags: [STOREFRONT_JOURNAL_CACHE_TAG],
})

export default async function HomePage({ params }) {
  const { lang } = await params
  const [siteImages, products, journalPosts, { settings: settingsMap }] = await Promise.all([
    getCachedHomepageSiteImages(),
    getCachedHomepageProducts(),
    getCachedHomepageJournal(),
    readShippingSettings(supabaseServer, ['free_shipping_threshold', 'free_shipping_enabled']),
  ])

  const imgMap = {}
  const rawImgMap = {}
  for (const row of siteImages) {
    rawImgMap[row.key] = normalizeMediaUrl(row.url)
    imgMap[row.key] = displayImageUrl(normalizeMediaUrl(row.url))
  }

  const productIds = products.map(product => product.id)
  const skuRows = []
  for (let start = 0; start < productIds.length; start += 80) {
    skuRows.push(...await getCachedHomepagePriceSkus(productIds.slice(start, start + 80)))
  }

  const skusByProduct = new Map()
  for (const sku of skuRows) {
    if (!skusByProduct.has(sku.product_id)) skusByProduct.set(sku.product_id, [])
    skusByProduct.get(sku.product_id).push(sku)
  }
  const sellableProducts = sellablePublicProducts(products, skusByProduct)

  const productSummary = product => {
    const skus = skusByProduct.get(product.id) || []
    const prices = skus.map(sku => Number(sku.price_gbp)).filter(price => Number.isFinite(price) && price > 0)
    const hexes = [...new Set(skus.map(sku => sku.colour_hex).filter(hex => typeof hex === 'string' && hex.trim()))].slice(0, 4)
    return {
      id: product.id,
      name: storefrontCopy(product.name),
      slug: product.slug,
      collection: product.collection,
      image: firstImage(product),
      minPrice: prices.length ? Math.min(...prices) : 0,
      skuCount: skus.length,
      hexes,
    }
  }

  const summaryById = new Map(sellableProducts.map(product => [product.id, productSummary(product)]))
  const bySlug = new Map(sellableProducts.map(product => [product.slug, product]))

  const collectionStats = {}
  for (const slug of COLLECTION_SLUGS) {
    const items = sellableProducts.filter(product => product.collection === slug)
    const prices = items
      .map(product => summaryById.get(product.id).minPrice)
      .filter(price => price > 0)
    const configuredImage = imgMap[`home_col_${slug}`]
    collectionStats[slug] = {
      slug,
      count: items.length,
      image: configuredImage || firstImage(items[0]) || null,
      alt: configuredImage ? '' : summaryById.get(items[0]?.id)?.name || '',
      minPrice: prices.length ? Math.min(...prices) : 0,
      skuCount: items.reduce((total, product) => total + summaryById.get(product.id).skuCount, 0),
    }
  }

  const handFrayed = sellableProducts.filter(product => product.collection === 'hand-frayed-silk-ribbons')
  const vintage = sellableProducts.filter(product => product.collection === 'vintage-inspired-ribbons')
  const fine = sellableProducts.filter(product => product.collection === 'fine-silk-ribbons')
  const featuredRibbons = [...handFrayed, ...vintage, ...fine].filter(product => product.is_featured === true)
  const cabinetSlugs = [
    'pearl-white-hand-frayed-silk-ribbon',
    'lotus-pink-hand-frayed-silk-ribbon',
    'burgundy-hand-frayed-silk-ribbon',
    '10mm-vintage-crinkle-silk-ribbon-on-wooden-spool-100-pure-mulberry-silk',
  ]
  const cabinetProducts = []
  for (const product of featuredRibbons) {
    if (cabinetProducts.length >= 4) break
    if (!cabinetProducts.includes(product)) cabinetProducts.push(product)
  }
  for (const slug of cabinetSlugs) {
    if (cabinetProducts.length >= 4) break
    const product = bySlug.get(slug)
    if (product && !cabinetProducts.includes(product)) cabinetProducts.push(product)
  }
  for (const product of [...handFrayed, ...vintage, ...fine]) {
    if (cabinetProducts.length >= 4) break
    if (!cabinetProducts.includes(product)) cabinetProducts.push(product)
  }
  const ribbonCabinet = cabinetProducts.slice(0, 4).map(product => summaryById.get(product.id))

  const ribbonHouses = RIBBON_HOUSES.map(house => {
    const stats = collectionStats[house.slug]
    return { ...house, count: stats?.count || 0, skuCount: stats?.skuCount || 0, minPrice: stats?.minPrice || 0, image: stats?.image || null }
  }).filter(house => house.count > 0)

  const studioToolsCollection = sellableProducts.filter(product => product.collection === 'studio-tools')
  const toolSlugs = [
    'artisan-wooden-spool-2-3-x-3cm',
    'adjustable-beechwood-embroidery-hoop',
    'adjustable-beechwood-embroidery-stand',
  ]
  const studioToolProducts = []
  for (const slug of toolSlugs) {
    const product = bySlug.get(slug)
    if (product) studioToolProducts.push(product)
  }
  for (const product of studioToolsCollection) {
    if (studioToolProducts.length >= 3) break
    if (!studioToolProducts.includes(product)) studioToolProducts.push(product)
  }
  const studioTools = studioToolProducts.slice(0, 3).map(product => summaryById.get(product.id))

  const frayed = collectionStats['hand-frayed-silk-ribbons']
  const ribbonDoor = frayed?.image ? frayed : collectionStats[ribbonHouses[0]?.slug]
  const doors = [
    {
      title: 'Silk Ribbons',
      href: RIBBON_HUB_PATH,
      image: ribbonDoor?.image || null,
      alt: ribbonDoor?.alt || '',
      copy: 'Fine, hand-frayed and vintage crinkle silk ribbons.',
      cta: 'Shop Silk Ribbons',
    },
    {
      title: 'Silk Bows & Brooches',
      href: '/collections/handcrafted-adornments',
      image: collectionStats['handcrafted-adornments']?.image || null,
      alt: collectionStats['handcrafted-adornments']?.alt || '',
      copy: 'Hand-tied mini bows and ribbon-embroidered brooches.',
      cta: 'Shop Bows & Brooches',
    },
    {
      title: 'Studio Tools',
      href: '/collections/studio-tools',
      image: collectionStats['studio-tools']?.image || null,
      alt: collectionStats['studio-tools']?.alt || '',
      copy: 'Wooden spools, embroidery hoops and stands.',
      cta: 'Shop Studio Tools',
    },
  ]

  const fabricStats = collectionStats['silk-fabric']
  if ((fabricStats?.count || 0) > 0 && fabricStats.minPrice > 0) {
    doors.splice(1, 0, {
      title: 'Silk Fabric',
      href: '/collections/silk-fabric',
      image: fabricStats.image || null,
      alt: fabricStats.alt,
      copy: 'Mulberry silk fabric cut to order by the metre.',
      cta: 'Shop Silk Fabric',
    })
  }

  const freeThreshold = settingsMap.free_shipping_threshold || FREE_SHIPPING_THRESHOLD
  const freeEnabled = settingsMap.free_shipping_enabled !== 'false'

  const storyImage = imgMap.home_story || collectionStats['hand-frayed-silk-ribbons']?.image || displayImageUrl('/images/silk-gallery/hero-desktop.jpg')
  // Desktop & tablet hero banners serve the full-resolution original so wide/Retina displays are never downsampled to 1600px.
  const heroImages = {
    desktop: rawImgMap.home_hero_desktop || null,
    tablet: rawImgMap.home_hero_tablet || null,
    mobile: imgMap.home_hero_mobile || null,
  }

  return (
    <HomeClient
      lang={lang}
      heroImages={heroImages}
      doors={doors}
      ribbonHouses={ribbonHouses}
      ribbonCabinet={ribbonCabinet}
      studioTools={studioTools}
      storyImage={storyImage}
      journalPosts={journalPosts.map(post => ({
        ...post,
        cover_image: post.cover_image ? displayImageUrl(normalizeMediaUrl(post.cover_image)) : normalizeMediaUrl(post.cover_image),
      }))}
      freeThreshold={freeThreshold}
      freeEnabled={freeEnabled}
    />
  )
}
