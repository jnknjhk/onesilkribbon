import { cache } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { FABRIC_COLLECTION, fabricType, fabricWeight, fabricWidth } from '@/lib/fabric'
import { fabricTypePages, matchesFabricType } from '@/lib/fabric-seo'
import { pageMetadata } from '@/lib/page-metadata'
import '../../../../fabric.css'

export const revalidate = 60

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

  const products = (data || []).filter(product => matchesFabricType(product, type))
  return products.length > 0 ? { ...page, products } : null
})

export async function generateMetadata({ params }) {
  const { type } = await params
  const page = await getTypePage(type)
  if (!page) notFound()
  return pageMetadata({ title: page.title, description: page.description, path: page.path })
}

export default async function SilkFabricTypePage({ params }) {
  const { type } = await params
  const page = await getTypePage(type)
  if (!page) notFound()

  return (
    <div className="fabric-page osr-container">
      <header className="osr-collections-head">
        <Link className="osr-textlink" href="/collections/silk-fabric">All silk fabric by the metre</Link>
        <h1 className="osr-title" style={{ marginTop: 20 }}>{page.title}</h1>
        <p>{page.description}</p>
      </header>
      <section aria-label={page.title}>
        <div className="fabric-grid">
          {page.products.map(product => (
            <Link key={product.slug} className="fabric-card" href={'/collections/silk-fabric/' + product.slug}>
              <div className="fabric-card-media">
                {product.first_image && (
                  <Image src={product.first_image} alt={product.name} fill sizes="(max-width: 700px) 100vw, (max-width: 1050px) 50vw, 25vw" />
                )}
              </div>
              <div className="fabric-card-body">
                <h2 className="fabric-type-product-title">{product.name}</h2>
                <div className="fabric-card-specs">
                  {[fabricType(product), fabricWeight(product), fabricWidth(product)].filter(Boolean).join(' · ')}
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
