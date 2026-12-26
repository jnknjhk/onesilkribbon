import { alternateLinks, localPath, ogAlternateLocales, hubDescription as description } from '@/lib/locale-paths'
import { localizedPage } from '@/lib/localized-seo'
import { T } from '@/components/Language'
import { cache } from 'react'
import { unstable_cache } from 'next/cache'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { supabaseAdmin } from '@osr/core/lib/supabase'
import RibbonHouseCards from '@/components/RibbonHouseCards'
import { COLLECTION_META } from '@/lib/collections'
import { pageMetadata } from '@/lib/page-metadata'
import { breadcrumbList, safeJsonLd } from '@/lib/safe-json-ld'
import { RIBBON_HOUSES, RIBBON_HOUSE_SLUGS, RIBBON_HUB_PATH } from '@/lib/storefront-nav'
import { sellablePublicProducts } from '@/lib/fabric'
import { displayImageUrl } from '@/lib/display-image'
import { STOREFRONT_CATALOG_CACHE_TAG, STOREFRONT_SITE_IMAGES_CACHE_TAG } from '@/lib/cache-tags'

export const revalidate = 60

const origin = 'https://onesilkribbon.com'
const title = 'Mulberry Silk Ribbons'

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
      if (error) throw new Error('Unable to load silk ribbons.')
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

const getHouses = cache(unstable_cache(async () => {
  const rows = []
  const pageSize = 500
  const siteImagesPromise = supabaseAdmin
    .from('site_images')
    .select('key, url')
    .in('key', RIBBON_HOUSE_SLUGS.map(slug => `home_col_${slug}`))
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabaseAdmin.from('products')
      .select('id, collection, first_image:images->>0, specifications, attribute_config')
      .in('collection', RIBBON_HOUSE_SLUGS)
      .eq('is_active', true)
      .order('sort_order', { ascending: true, nullsFirst: false })
      .order('id')
      .range(offset, offset + pageSize - 1)
    if (error) throw new Error('Unable to load silk ribbons.')
    rows.push(...(data || []))
    if ((data || []).length < pageSize) break
  }
  const [skusByProduct, pictures] = await Promise.all([
    readActiveSkuRows(rows.map(product => product.id).filter(Boolean)),
    siteImagesPromise,
  ])
  const products = sellablePublicProducts(rows, skusByProduct)
  const imageMap = Object.fromEntries((pictures?.data || []).map(row => [row.key, displayImageUrl(row.url)]))

  return RIBBON_HOUSES.flatMap(house => {
    const items = products.filter(product => product.collection === house.slug)
    if (items.length === 0) return []
    return [{
      ...house,
      count: items.length,
      image: imageMap[`home_col_${house.slug}`] || displayImageUrl(items.find(product => product.first_image)?.first_image),
      bg: COLLECTION_META[house.slug].bg,
    }]
  })
}, ['silk-ribbon-houses'], { revalidate: 60, tags: [STOREFRONT_CATALOG_CACHE_TAG, STOREFRONT_SITE_IMAGES_CACHE_TAG] }))

export async function generateMetadata() {
  const houses = await getHouses()
  if (houses.length === 0) notFound()
  const featured = houses.find(house => house.image)
  const meta = pageMetadata({
    title: 'Mulberry Silk Ribbons UK & International',
    description: 'Shop 100% mulberry silk ribbons: fine 2–13mm embroidery ribbon, hand-frayed bridal bouquet ribbon & 10mm vintage crinkle on wooden spools. Tracked delivery.',
    path: RIBBON_HUB_PATH,
    image: featured ? { url: featured.image, alt: featured.label } : undefined,
  })
  return {
    ...meta,
    alternates: alternateLinks(RIBBON_HUB_PATH),
    openGraph: {
      ...meta.openGraph,
      alternateLocale: ogAlternateLocales(RIBBON_HUB_PATH, 'en'),
    },
  }
}

export default async function SilkRibbonHub({ params }) {
  const { lang } = await params
  const { t, tag } = lang ? await localizedPage(lang,RIBBON_HUB_PATH) : { t:value => value, tag:"en" }
  const houses = await getHouses()
  if (houses.length === 0) notFound()

  const schema = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: t(title),
    description:t(description),
    inLanguage:tag,
    url: origin + localPath(RIBBON_HUB_PATH,lang),
    breadcrumb: breadcrumbList([
      { title: 'One Silk Ribbon', path:localPath('/',lang) },
      { title:t(title), path:localPath(RIBBON_HUB_PATH,lang) },
    ], origin),
    mainEntity: {
      '@type': 'ItemList',
      itemListElement: houses.map((house, index) => ({
        '@type': 'ListItem', position: index + 1, name:t(house.label), url:origin + localPath(house.href,lang),
      })),
    },
  }

  return (
    <div className="collections-page">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(schema) }} />
      <header className="osr-collections-head osr-container">
        <nav aria-label="Breadcrumb"><Link className="osr-textlink" href={lang ? localPath("/",lang) : "/collections"}>{lang ? "One Silk Ribbon" : <T>All collections</T>}</Link></nav>
        <h1 className="osr-title"><T>{title}</T></h1>
        <p><T>{description}</T></p>
      </header>

      <section className="osr-houses-section osr-container" aria-labelledby="silk-ribbon-finishes">
        <div className="osr-houses-section-head">
          <h2 id="silk-ribbon-finishes"><T>Choose a ribbon for your project</T></h2>
          <p><T>Use fine ribbon for small stitches, a hand-frayed edge for bouquet tails, or crinkle ribbon when you want texture in a bow.</T></p>
        </div>
        <RibbonHouseCards lang={lang} houses={houses} />
        <div style={{ marginTop: 48, marginBottom: 28, overflowX: 'auto' }}>
          <h3 style={{ fontFamily: 'var(--font-display)', fontSize: 22, fontWeight: 300, color: 'var(--ink)', marginBottom: 16 }}>
            <T>Compare our three silk ribbon finishes</T>
          </h3>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, minWidth: 540 }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--warm)', textAlign: 'left' }}>
                <th style={{ padding: '12px 12px 12px 0', fontSize: 10, letterSpacing: '.16em', textTransform: 'uppercase', color: 'var(--osr-muted)' }}><T>Finish</T></th>
                <th style={{ padding: '12px', fontSize: 10, letterSpacing: '.16em', textTransform: 'uppercase', color: 'var(--osr-muted)' }}><T>Widths &amp; Supply</T></th>
                <th style={{ padding: '12px', fontSize: 10, letterSpacing: '.16em', textTransform: 'uppercase', color: 'var(--osr-muted)' }}><T>Edge &amp; Texture</T></th>
                <th style={{ padding: '12px 0 12px 12px', fontSize: 10, letterSpacing: '.16em', textTransform: 'uppercase', color: 'var(--osr-muted)' }}><T>Best For</T></th>
              </tr>
            </thead>
            <tbody>
              {[
                { name: 'Fine Silk Ribbon', href: '/collections/fine-silk-ribbons', spec: '2mm–13mm · 10m spools', edge: 'Woven selvedge · smooth & flat', best: 'Silk ribbon embroidery, miniature trim & delicate bows' },
                { name: 'Hand-Frayed Silk Ribbon', href: '/collections/hand-frayed-silk-ribbons', spec: '0.5"–2.5" · 16–30 momme · 114/140 cm', edge: 'Hand-torn · soft feathered edge', best: 'Bridal bouquets, wedding invitations & gift wrap' },
                { name: 'Vintage Crinkle Ribbon', href: '/collections/vintage-inspired-ribbons', spec: '10mm · wooden spools', edge: 'Heat-set crinkle · organic drape (do not iron)', best: 'Textured bows, stationery suites & heirloom keepsakes' },
              ].map(row => (
                <tr key={row.href} style={{ borderBottom: '1px solid var(--sand)' }}>
                  <td style={{ padding: '14px 12px 14px 0', fontWeight: 500 }}>
                    <Link href={localPath(row.href, lang)} style={{ color: 'var(--ink)', textDecoration: 'underline', textUnderlineOffset: 3 }}><T>{row.name}</T></Link>
                  </td>
                  <td style={{ padding: '14px 12px', color: 'var(--osr-muted)' }}><T>{row.spec}</T></td>
                  <td style={{ padding: '14px 12px', color: 'var(--osr-muted)' }}><T>{row.edge}</T></td>
                  <td style={{ padding: '14px 0 14px 12px', color: 'var(--osr-muted)' }}><T>{row.best}</T></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Link href="/ribbon-guide" className="osr-textlink"><T>Read the ribbon width and length guide</T></Link>
      </section>
    </div>
  )
}
