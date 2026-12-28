import { T } from '@/components/Language'
import { pageMetadata } from '@/lib/page-metadata'
import { breadcrumbList, safeJsonLd } from '@/lib/safe-json-ld'
import Link from 'next/link'
import Image from 'next/image'
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { COLLECTION_META } from '@/lib/collections'
import { sellablePublicProducts } from '@/lib/fabric'
import { fabricTypePages, matchesFabricType } from '@/lib/fabric-seo'
import { displayImageUrl } from '@/lib/display-image'
import { RIBBON_HOUSES, RIBBON_HOUSE_SLUGS, RIBBON_HUB_PATH } from '@/lib/storefront-nav'
import Reveal from '@/components/home/Reveal'
import RibbonHouseCards from '@/components/RibbonHouseCards'

export const revalidate = 60

export const metadata = pageMetadata({
  title: 'Silk Ribbons, Silk Fabric & Studio Tools',
  description: 'Shop mulberry silk ribbons for wedding bouquets & embroidery, silk fabric by the metre & yard, handmade bows, brooches and studio tools. Tracked delivery.',
  path: '/collections',
})

const COLLECTIONS = Object.entries(COLLECTION_META).map(([slug, meta]) => ({ slug, ...meta }))

const PRODUCT_FIELDS = 'id, collection, images, specifications, attribute_config'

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
      if (error) throw new Error('Unable to load collections')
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

export default async function CollectionsPage() {
  const [catalog, pictures] = await Promise.all([
    supabaseAdmin.from('products').select(PRODUCT_FIELDS).eq('is_active', true),
    supabaseAdmin.from('site_images').select('key, url').in('key', COLLECTIONS.map(collection => `home_col_${collection.slug}`)),
  ])
  if (catalog.error) throw new Error('Unable to load collections')
  let products = catalog.data || []
  if (products.length >= 500) {
    products = []
    const pageSize = 500
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await supabaseAdmin.from('products')
        .select(PRODUCT_FIELDS).eq('is_active', true)
        .order('id').range(offset, offset + pageSize - 1)
      if (error) throw new Error('Unable to load collections')
      products.push(...(data || []))
      if ((data || []).length < pageSize) break
    }
  }
  const skusByProduct = await readActiveSkuRows(products.map(product => product.id).filter(Boolean))
  products = sellablePublicProducts(products, skusByProduct)
  const imageMap = Object.fromEntries((pictures.data || []).map(row => [row.key, displayImageUrl(row.url)]))
  const available = COLLECTIONS.map(collection => {
    const items = products.filter(product => product.collection === collection.slug)
    return {
      ...collection,
      count: items.length,
      image: imageMap[`home_col_${collection.slug}`] || displayImageUrl(items.find(product => Array.isArray(product.images) && product.images[0])?.images[0] || null) || null,
    }
  }).filter(collection => collection.count > 0)

  const ribbonHouseItems = () => RIBBON_HOUSES.map(config => {
    const item = available.find(collection => collection.slug === config.slug)
    if (!item) return null
    return { ...config, count: item.count, image: item.image, desc: item.desc }
  }).filter(Boolean)

  const otherCollectionItems = () => available.filter(collection =>
    !RIBBON_HOUSE_SLUGS.includes(collection.slug) && collection.slug !== 'silk-fabric'
  )
  const fabricItem = available.find(collection => collection.slug === 'silk-fabric') || null
  const fabricProducts = products.filter(product => product.collection === 'silk-fabric')
  const activeFabricTypes = typeof fabricTypePages !== 'undefined' && typeof matchesFabricType === 'function'
    ? fabricTypePages.filter(page => fabricProducts.some(product => matchesFabricType(product, page.id)))
    : []

  return (
    <div className="collections-page">
      <CollectionsIndexSchema available={available} hasRibbons={ribbonHouseItems().length > 0} />
      <header className="osr-collections-head osr-container">
        <span className="osr-eyebrow">One Silk Ribbon</span>
        <h1 className="osr-title"><T fallback={<>All <em>Collections</em></>}>All collections</T></h1>
        <div style={{ width: 40, height: 1, background: 'var(--osr-gold)', margin: '24px auto 0' }} />
        <p>
          Compare ribbon finishes, find a colour for your next project, or explore handcrafted details and the wooden tools of the studio.
        </p>
        <Link href="/ribbon-guide" className="osr-textlink">Not sure which ribbon to choose? Read the guide</Link>
      </header>

      {ribbonHouseItems().length > 0 && (
        <section className="osr-houses-section osr-container" id="ribbons">
          <div className="osr-houses-section-head">
            <div>
              <span className="osr-eyebrow"><T>Silk Ribbons</T></span>
              <h2><T>Three ribbon houses.</T></h2>
            </div>
            <p>Ultra-fine embroidery ribbon, hand-torn crepe satin and a vintage crinkle — each house has its own hand and its own use.</p>
          </div>

          <RibbonHouseCards houses={ribbonHouseItems()} />
          <Link href={RIBBON_HUB_PATH} className="osr-textlink"><T>Shop all silk ribbons</T></Link>
        </section>
      )}

      {fabricItem && (
        <section className="osr-fabric-entry osr-container" id="fabric">
          <div className="osr-fabric-entry-grid">
            <Link href="/collections/silk-fabric" className="osr-fabric-entry-media" aria-label={fabricItem.name}>
              {fabricItem.image ? (
                <Image src={fabricItem.image} alt={fabricItem.name} fill sizes="(max-width: 1100px) 100vw, 50vw" style={{ objectFit: 'cover' }} />
              ) : (
                <div style={{ position: 'absolute', inset: 0, background: fabricItem.bg }} />
              )}
              <span className="osr-badge osr-badge--ink">Live collection · {fabricItem.count} {fabricItem.count === 1 ? 'cloth' : 'cloths'}</span>
            </Link>
            <div className="osr-fabric-entry-body">
              <span className="osr-eyebrow"><T>Silk Fabric by the Metre</T></span>
              <h2>Cloth, cut to order.</h2>
              <p><T>{fabricItem.desc}</T></p>
              <div className="osr-fabric-entry-links">
                {activeFabricTypes.length > 0 ? activeFabricTypes.map(typePage => (
                  <Link key={typePage.id} href={typePage.path}><T>{typePage.title.replace(/ by the Metre$/i, '')}</T></Link>
                )) : (
                  <>
                    <Link href="/collections/silk-fabric#by-type"><T>By fabric type</T></Link>
                    <Link href="/collections/silk-fabric#by-use"><T>By use</T></Link>
                    <Link href="/collections/silk-fabric#by-weight"><T>By weight</T></Link>
                  </>
                )}
              </div>
              <Link className="osr-textlink" href="/collections/silk-fabric">Browse the fabric library</Link>
            </div>
          </div>
        </section>
      )}

      {otherCollectionItems().length > 0 && (
        <section className="osr-collections-other osr-container">
          <div className="osr-collections-other-head">
            <span className="osr-eyebrow">More from the studio</span>
            <h2 style={{ marginTop: 12 }}>Adornments &amp; tools.</h2>
          </div>

          <div className="osr-collection-grid">
            {otherCollectionItems().map((collection, index) => (
              <Reveal key={collection.slug} className="osr-collection-card" delay={index * 80}>
                <Link href={`/collections/${collection.slug}`} className="osr-collection-media" aria-label={collection.name}>
                  {collection.image ? (
                    <Image src={collection.image} alt={collection.name} fill sizes="(max-width: 960px) 100vw, 50vw" style={{ objectFit: 'cover' }} />
                  ) : (
                    <div style={{ position: 'absolute', inset: 0, background: collection.bg }} />
                  )}
                </Link>
                <div className="osr-collection-card-body">
                  <div className="osr-collection-card-head">
                    <h3><Link href={`/collections/${collection.slug}`}><T>{collection.name}</T></Link></h3>
                    <span>{collection.count} <T>{collection.count === 1 ? 'product' : 'products'}</T></span>
                  </div>
                  <p><T>{collection.desc}</T></p>
                  <Link className="osr-textlink" href={`/collections/${collection.slug}`}><T>Shop the collection</T></Link>
                </div>
              </Reveal>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}

function CollectionsIndexSchema({ available, hasRibbons }) {
  const origin = 'https://onesilkribbon.com'
  const listEntries = [
    ...(hasRibbons ? [{ name: 'Mulberry Silk Ribbons', path: RIBBON_HUB_PATH }] : []),
    ...available.map(collection => ({ name: collection.name, path: `/collections/${collection.slug}` })),
  ]
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: 'All Collections',
    description: metadata.description,
    url: `${origin}/collections`,
    inLanguage: 'en-GB',
    breadcrumb: breadcrumbList([
      { title: 'One Silk Ribbon', path: '/' },
      { title: 'Collections', path: '/collections' },
    ], origin),
    ...(listEntries.length > 0 ? {
      mainEntity: {
        '@type': 'ItemList',
        numberOfItems: listEntries.length,
        itemListElement: listEntries.map((entry, index) => ({
          '@type': 'ListItem',
          position: index + 1,
          name: entry.name,
          url: `${origin}${entry.path}`,
        })),
      },
    } : {}),
  }
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(schema) }} />
}
