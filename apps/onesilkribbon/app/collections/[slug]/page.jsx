import { cache } from 'react'
import { storefrontProduct } from '@/lib/storefront-copy'
import { safeJsonLd } from '@/lib/safe-json-ld'
import { supabaseAdmin as supabaseServer } from '@osr/core/lib/supabase'
import { notFound } from 'next/navigation'
import CollectionClient from './CollectionClient'
import { COLLECTION_META } from '@/lib/collection-content'
import { FABRIC_COLLECTION, fabricCollectionCard } from '@/lib/fabric'

export const revalidate = 60

// seoTitle 只用于 <title>，name 继续给 H1、面包屑、结构化数据用。
// 原来集合页 <title> 直接取 name，拼上品牌模板也只有 36 个字符——
// "Fine Silk Ribbons | One Silk Ribbon"，把 60 字符的标题位浪费了将近一半，
// 而 "2mm silk ribbon"、"hand frayed silk ribbon" 这类规格词恰恰是
// 大词抢不过、又确实有人搜的长尾。这里只做加法：保留原名，补规格和品类。


// generateMetadata 和页面组件都要用同一张 hero 图，用 cache() 包一层避免同一次请求打两次库
const getHeroImage = cache(async (slug) => {
  const { data } = await supabaseServer.from('site_images').select('url').eq('key', `hero_${slug}`).single()
  return data?.url || null
})

// Metadata and the visible catalog must use the same successful snapshot.
const getActiveProducts = cache(async (slug) => {
  const { data, error } = await supabaseServer
    .from('products')
    .select(slug === FABRIC_COLLECTION
      ? 'id, name, slug, first_image:images->>0, collection, specifications, attribute_config'
      : 'id, name, slug, images, collection, description, specifications, is_featured')
    .eq('collection', slug)
    .eq('is_active', true)
    .order('sort_order', { ascending: true, nullsFirst: false })
    .order('created_at', { ascending: true })
  if (error) throw new Error('Unable to load collection products. Please try again.')
  return (data || []).map(storefrontProduct)
})

const firstProductImage = product => product?.first_image || (Array.isArray(product?.images) ? product.images[0] : null)

export async function generateMetadata({ params }) {
  const { slug } = await params
  const meta = COLLECTION_META[slug]
  if (!meta) return { title: 'Collection' }

  // 系列还没上架商品时先别让它进索引（比如 patterned-ribbons 是特意留空等新品的）。
  // follow 保持开启，页面上的导航链接权重照常传递；上架第一个商品后会自动恢复收录，
  // 不需要回来改代码。
  const [products, heroImage] = await Promise.all([getActiveProducts(slug), getHeroImage(slug)])
  const socialImage = heroImage || firstProductImage(products[0])
  // 根布局的 title.template 会自动拼上 "| One Silk Ribbon"，<title> 用短标题；
  // openGraph/twitter 不走 template，单独给带完整品牌的版本
  const title = meta.seoTitle || meta.name
  const socialTitle = `${meta.name} | One Silk Ribbon`

  return {
    title,
    description: meta.desc,
    alternates: { canonical: `/collections/${slug}` },
    ...(products.length === 0 ? { robots: { index: false, follow: true } } : {}),
    openGraph: {
      title: socialTitle,
      description: meta.desc,
      url: `https://onesilkribbon.com/collections/${slug}`,
      siteName: 'One Silk Ribbon',
      locale: 'en_GB',
      type: 'website',
      images: socialImage ? [{ url: socialImage, alt: meta.name }] : [],
    },
    twitter: {
      card: 'summary_large_image',
      title: socialTitle,
      description: meta.desc,
      images: socialImage ? [socialImage] : [],
    },
  }
}

export default async function CollectionPage({ params }) {
  const { slug } = await params
  const meta = COLLECTION_META[slug]
  // 系列 slug 不在这 6 个已知系列里——之前这里不管 meta 存不存在都照样往下渲染，
  // 只是显示成一个空的、用 slug 当标题的页面，HTTP 状态码还是 200，不是真的 404
  if (!meta) notFound()

  const [heroImage, { data: relatedArticle }, rawProducts] = await Promise.all([
    getHeroImage(slug),
    meta.journalSlug
      ? supabaseServer.from('journal_posts').select('slug, title').eq('slug', meta.journalSlug).eq('is_published', true).maybeSingle()
      : { data: null },
    getActiveProducts(slug),
  ])
  const hero = heroImage || firstProductImage(rawProducts[0])
  const isFabric = slug === FABRIC_COLLECTION

  // Fetch SKU prices server-side to avoid N+1 on client
  // Keep the catalogue order within each group, including older unmarked products.
  let products = isFabric ? rawProducts : rawProducts.toSorted(
    (a, b) => Number(b.is_featured === true) - Number(a.is_featured === true),
  )
  if (products.length > 0) {
    const productIds = products.map(p => p.id)
    const skuQuery = () => supabaseServer
      .from('product_skus')
      .select(isFabric
        ? 'product_id, price_gbp, colour_hex, colour, attributes'
        : 'product_id, price_gbp, colour_hex, colour, attributes, id, stock_qty, images')
      .in('product_id', productIds)
      .eq('is_active', true)
      .order('price_gbp', { ascending: true })
    const allSkus = []
    const pageSize = 500
    for (let offset = 0; ; offset += pageSize) {
      const query = skuQuery()
      const { data, error } = await (isFabric
        ? query.order('id').range(offset, offset + pageSize - 1)
        : query)
      if (error) throw new Error('Unable to load collection prices. Please try again.')
      allSkus.push(...(data || []))
      if (!isFabric || (data || []).length < pageSize) break
    }

    const skuMap = {}
    const skusByProduct = {}
    if (allSkus) {
      allSkus.forEach(s => {
        if (!skuMap[s.product_id]) skuMap[s.product_id] = s
        if (!skusByProduct[s.product_id]) skusByProduct[s.product_id] = []
        skusByProduct[s.product_id].push(s)
      })
    }

    products = isFabric
      ? products.map(product => fabricCollectionCard({
        ...product, images: product.first_image ? [product.first_image] : [],
      }, skusByProduct[product.id] || []))
      : products.map(({ attribute_config, ...p }) => ({
        ...p,
        lowestPrice: parseFloat(skuMap[p.id]?.price_gbp || 0),
        firstSku: skuMap[p.id] || null,
      }))
  }

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: meta?.name || slug,
    description: meta?.desc || '',
    url: `https://onesilkribbon.com/collections/${slug}`,
    breadcrumb: {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Collections', item: 'https://onesilkribbon.com/collections' },
        { '@type': 'ListItem', position: 2, name: meta?.name || slug, item: `https://onesilkribbon.com/collections/${slug}` },
      ],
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
          name: p.name,
        })),
      },
    } : {}),
  }

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonLd(jsonLd) }}
      />
      <CollectionClient initialProducts={products || []} slug={slug} initialHeroImage={hero} relatedArticle={relatedArticle} />
    </>
  )
}
