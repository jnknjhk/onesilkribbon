import { storefrontProduct } from '@/lib/storefront-copy'
import { cache } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { FABRIC_COLLECTION, fabricType, fabricWeight, fabricWidth } from '@/lib/fabric'
import { getPublicFabricTypes } from '@/lib/fabric-types-server'
import { fabricTypePages, matchesFabricType } from '@/lib/fabric-seo'
import { pageMetadata } from '@/lib/page-metadata'
import { breadcrumbList, safeJsonLd } from '@/lib/safe-json-ld'
import '../../../../fabric.css'

export const revalidate = 60

const SITE_ORIGIN = 'https://onesilkribbon.com'
const COLLECTIONS = { title: 'Collections', path: '/collections' }
const FABRIC_LIBRARY = { title: 'Silk Fabric by the Metre', path: '/collections/silk-fabric' }
const CARD_IMAGE_SIZES = '(max-width: 700px) calc(100vw - 40px), (max-width: 1100px) 44vw, (max-width: 1440px) 29vw, 418px'

const getTypePage = cache(async (type) => {
  const page = fabricTypePages.find(item => item.id === type)
  if (!page) return null

  const { data, error } = await supabaseAdmin.from('products')
    .select('name, slug, collection, first_image:images->>0, specifications')
    .eq('collection', FABRIC_COLLECTION)
    .eq('is_active', true)
    .order('sort_order', { ascending: true, nullsFirst: false })
    .order('id')
  if (error) throw new Error('Unable to load silk fabrics by type.')

  const fabricTypes = await getPublicFabricTypes()
  const products = (data || []).map(storefrontProduct).filter(product => matchesFabricType(product, type))
  if (products.length === 0) return null
  const featured = products.find(product => product.first_image)
  return { ...page, products, featured, fabricTypes }
})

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
