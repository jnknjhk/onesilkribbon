import { T } from '@/components/Language'
import { cache } from 'react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { supabaseAdmin } from '@osr/core/lib/supabase'
import RibbonHouseCards from '@/components/RibbonHouseCards'
import { COLLECTION_META } from '@/lib/collections'
import { pageMetadata } from '@/lib/page-metadata'
import { breadcrumbList, safeJsonLd } from '@/lib/safe-json-ld'
import { RIBBON_HOUSES, RIBBON_HOUSE_SLUGS, RIBBON_HUB_PATH } from '@/lib/storefront-nav'

export const revalidate = 60

const origin = 'https://onesilkribbon.com'
const title = 'Mulberry Silk Ribbons'
const description = 'Shop mulberry silk ribbon for embroidery, bridal bouquets and gift wrapping. Compare fine, hand-frayed and vintage crinkle ribbon with tracked UK delivery.'

const getHouses = cache(async () => {
  const { data, error } = await supabaseAdmin.from('products')
    .select('collection, first_image:images->>0')
    .in('collection', RIBBON_HOUSE_SLUGS)
    .eq('is_active', true)
    .order('sort_order', { ascending: true, nullsFirst: false })
    .order('id')
  if (error) throw new Error('Unable to load silk ribbons.')

  return RIBBON_HOUSES.flatMap(house => {
    const products = (data || []).filter(product => product.collection === house.slug)
    if (products.length === 0) return []
    return [{
      ...house,
      count: products.length,
      image: products.find(product => product.first_image)?.first_image,
      bg: COLLECTION_META[house.slug].bg,
    }]
  })
})

export async function generateMetadata() {
  const houses = await getHouses()
  if (houses.length === 0) notFound()
  const featured = houses.find(house => house.image)
  return pageMetadata({
    title: title + ' UK',
    description,
    path: RIBBON_HUB_PATH,
    image: featured ? { url: featured.image, alt: featured.label } : undefined,
  })
}

export default async function SilkRibbonHub() {
  const houses = await getHouses()
  if (houses.length === 0) notFound()

  const schema = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: title,
    description,
    url: origin + RIBBON_HUB_PATH,
    breadcrumb: breadcrumbList([
      { title: 'Collections', path: '/collections' },
      { title, path: RIBBON_HUB_PATH },
    ], origin),
    mainEntity: {
      '@type': 'ItemList',
      itemListElement: houses.map((house, index) => ({
        '@type': 'ListItem', position: index + 1, name: house.label, url: origin + house.href,
      })),
    },
  }

  return (
    <div className="collections-page">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(schema) }} />
      <header className="osr-collections-head osr-container">
        <nav aria-label="Breadcrumb"><Link className="osr-textlink" href="/collections"><T>All collections</T></Link></nav>
        <h1 className="osr-title"><T>{title}</T></h1>
        <p><T>{description}</T></p>
      </header>

      <section className="osr-houses-section osr-container" aria-labelledby="silk-ribbon-finishes">
        <div className="osr-houses-section-head">
          <h2 id="silk-ribbon-finishes"><T>Choose a ribbon for your project</T></h2>
          <p>Use fine ribbon for small stitches, a hand-frayed edge for bouquet tails, or crinkle ribbon when you want texture in a bow.</p>
        </div>
        <RibbonHouseCards houses={houses} />
        <Link href="/ribbon-guide" className="osr-textlink">Read the ribbon width and length guide</Link>
      </section>
    </div>
  )
}
