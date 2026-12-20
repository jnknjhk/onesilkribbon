import { storefrontProduct } from '@/lib/storefront-copy'
import { cache } from 'react'
import { unstable_cache } from 'next/cache'
import Image from 'next/image'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { FABRIC_COLLECTION, fabricType, fabricWeight, fabricWidth, sellablePublicProducts } from '@/lib/fabric'
import { getPublicFabricTypes } from '@/lib/fabric-types-server'
import { fabricTypePages, matchesFabricType } from '@/lib/fabric-seo'
import { pageMetadata } from '@/lib/page-metadata'
import { MarketPrice } from '@/components/Market'
import { formatGBP } from '@/lib/pricing'
import { displayImageUrl } from '@/lib/display-image'
import { breadcrumbList, safeJsonLd } from '@/lib/safe-json-ld'
import { STOREFRONT_CATALOG_CACHE_TAG } from '@/lib/cache-tags'
import '../../../../fabric.css'

export const revalidate = 60

export function generateStaticParams() {
  return []
}

const SITE_ORIGIN = 'https://onesilkribbon.com'
const COLLECTIONS = { title: 'Collections', path: '/collections' }
const FABRIC_LIBRARY = { title: 'Silk Fabric by the Metre', path: '/collections/silk-fabric' }
const CARD_IMAGE_SIZES = '(max-width: 700px) calc(100vw - 40px), (max-width: 1100px) 44vw, (max-width: 1440px) 29vw, 418px'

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
      if (error) throw new Error('Unable to load silk fabrics by type.')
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

const getTypePage = cache(unstable_cache(async (type) => {
  const page = fabricTypePages.find(item => item.id === type)
  if (!page) return null

  const rows = []
  const pageSize = 500
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabaseAdmin.from('products')
      .select('id, name, slug, collection, first_image:images->>0, specifications, attribute_config')
      .eq('collection', FABRIC_COLLECTION)
      .eq('is_active', true)
      .order('sort_order', { ascending: true, nullsFirst: false })
      .order('id')
      .range(offset, offset + pageSize - 1)
    if (error) throw new Error('Unable to load silk fabrics by type.')
    rows.push(...(data || []))
    if ((data || []).length < pageSize) break
  }
  const skusByProduct = await readActiveSkuRows(rows.map(product => product.id).filter(Boolean))
  const fabricTypes = await getPublicFabricTypes()
  const allSellable = sellablePublicProducts(rows, skusByProduct).map(storefrontProduct)
  const siblingTypes = fabricTypePages.filter(item => allSellable.some(product => matchesFabricType(product, item.id)))
  const products = allSellable
    .filter(product => matchesFabricType(product, type))
    .map(product => {
      const prices = (skusByProduct.get(product.id) || [])
        .map(s => Number(s.price_gbp))
        .filter(p => Number.isFinite(p) && p > 0)
      return {
        ...product,
        first_image: displayImageUrl(product.first_image),
        minPrice: prices.length ? Math.min(...prices) : 0,
      }
    })
  if (products.length === 0) return null
  const featured = products.find(product => product.first_image)
  return { ...page, products, featured, fabricTypes, siblingTypes }
}, ['fabric-type-page'], { revalidate: 60, tags: [STOREFRONT_CATALOG_CACHE_TAG] }))

export async function generateMetadata({ params }) {
  const { type } = await params
  const page = await getTypePage(type)
  if (!page) notFound()
  const image = page.featured ? { url: page.featured.first_image, alt: page.featured.name } : undefined
  return pageMetadata({ title: page.title, description: page.description, path: page.path, image })
}

export default async function SilkFabricTypePage({ params }) {
  const { type } = await params
  const page = await getTypePage(type)
  if (!page) notFound()

  const productPath = product => FABRIC_LIBRARY.path + '/' + product.slug
  const breadcrumbs = [COLLECTIONS, FABRIC_LIBRARY, page]
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: page.title,
    description: page.description,
    url: SITE_ORIGIN + page.path,
    breadcrumb: breadcrumbList(breadcrumbs, SITE_ORIGIN),
    mainEntity: {
      '@type': 'ItemList',
      itemListElement: page.products.map((product, index) => ({
        '@type': 'ListItem', position: index + 1, name: product.name, url: SITE_ORIGIN + productPath(product),
      })),
    },
  }

  return (
    <div className="fabric-page osr-container">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(schema) }} />
      <header className="osr-collections-head">
        <nav className="fabric-crumb" aria-label="Breadcrumb">
          <Link className="osr-textlink" href={COLLECTIONS.path}>{COLLECTIONS.title}</Link>
          <span aria-hidden="true">—</span>
          <Link className="osr-textlink" href={FABRIC_LIBRARY.path}>{FABRIC_LIBRARY.title}</Link>
        </nav>
        <h1 className="osr-title" style={{ marginTop: 20 }}>{page.title}</h1>
        <p>{page.description}</p>
        {page.siblingTypes?.length > 1 && (
          <nav className="fabric-type-links" aria-label="Browse other silk fabric types" style={{ marginTop: 20 }}>
            {page.siblingTypes.map(item => (
              <Link
                key={item.id}
                href={item.path}
                className="osr-textlink"
                aria-current={item.id === type ? 'page' : undefined}
                style={item.id === type ? { color: 'var(--ink)', fontWeight: 500 } : undefined}
              >
                {item.title}
              </Link>
            ))}
          </nav>
        )}
      </header>
      <section aria-label={page.title}>
        <div className="fabric-grid">
          {page.products.map(product => (
            <Link key={product.slug} className="fabric-card" href={productPath(product)}>
              <div className="fabric-card-media">
                {product.first_image && (
                  <Image src={product.first_image} alt={product.name} fill sizes={CARD_IMAGE_SIZES}
                    loading={product === page.featured ? 'eager' : 'lazy'}
                    fetchPriority={product === page.featured ? 'high' : undefined} />
                )}
              </div>
              <div className="fabric-card-body">
                <h2 className="fabric-type-product-title">{product.name}</h2>
                <div className="fabric-card-specs">
                  {[fabricType(product, page.fabricTypes), fabricWeight(product), fabricWidth(product)].filter(Boolean).join(' · ')}
                </div>
                {product.minPrice > 0 && (
                  <div className="fabric-card-price">
                    <strong>From <MarketPrice amount={product.minPrice} /></strong><span>per metre</span>
                  </div>
                )}
              </div>
            </Link>
          ))}
        </div>
      </section>
      <section className="fabric-ways" aria-labelledby="choosing-cloth">
        <h2 className="osr-title osr-title--sm" id="choosing-cloth">Choosing your cloth</h2>
        {page.guidance.map(paragraph => <p key={paragraph}>{paragraph}</p>)}
        <Link className="osr-textlink" href="/collections/silk-fabric#fabric-library">Compare all fabrics</Link>
      </section>
    </div>
  )
}
