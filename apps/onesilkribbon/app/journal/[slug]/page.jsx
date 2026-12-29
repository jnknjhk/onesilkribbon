import { normalizeMediaUrl } from '@/lib/media-url.mjs'
import { storefrontCopy } from '@/lib/storefront-copy'
import { cache } from 'react'
import { safeJsonLd } from '@/lib/safe-json-ld'
import { supabaseAdmin as supabaseServer } from '@osr/core/lib/supabase'
import Link from 'next/link'
import Image from 'next/image'
import { displayImageUrl } from '@/lib/display-image'
import { notFound } from 'next/navigation'
import { COLLECTION_META } from '@/lib/collections'
import HalloweenArticle from '@/components/journal/HalloweenArticle'
import { Fragment } from 'react'
import { formatJournalDate, journalInlineParts, journalTextBlocks, usesAutumnLayout } from '@/lib/journal-text'
import { buildMetaDescription } from '@/lib/seo-meta'
import { MarketPrice } from '@/components/Market'
import { FABRIC_COLLECTION, sellablePublicProducts } from '@/lib/fabric'
import { fabricTypePages, matchesFabricType } from '@/lib/fabric-seo'

export const revalidate = 300
export function generateStaticParams() {
  return []
}

const JOURNAL_SHOPPING_BY_SLUG = {
  'choosing-2mm-4mm-7mm-silk-ribbon-for-embroidery': { collection: 'fine-silk-ribbons' },
  'silk-ribbon-for-bridal-bouquets-styling-guide': { collection: 'hand-frayed-silk-ribbons' },
  'how-much-silk-ribbon-for-a-wedding-bouquet': { collection: 'hand-frayed-silk-ribbons' },
  'how-to-tie-style-hand-frayed-silk-ribbon-invitations-flatlays': { collection: 'hand-frayed-silk-ribbons' },
  'vintage-crinkle-silk-ribbon-guide-dolls-journals-weddings': { collection: 'vintage-inspired-ribbons' },
  'how-to-steam-iron-and-store-silk-ribbon': { collection: 'hand-frayed-silk-ribbons' },
  'beechwood-embroidery-hoop-stand-and-wooden-spool-guide': { collection: 'studio-tools' },
  'chiffon-organza-habotai-silk-fabric-guide': {
    collection: FABRIC_COLLECTION,
    fabricTypes: ['chiffon', 'organza', 'habotai', 'crepe-de-chine', 'georgette'],
  },
  '16-vs-19-vs-22-momme-silk-which-weight-to-choose': {
    collection: FABRIC_COLLECTION,
    fabricTypes: ['crepe-satin', 'crepe-de-chine', 'habotai', 'stretch-satin'],
  },
  'silk-crepe-satin-vs-charmeuse-vs-crepe-de-chine': {
    collection: FABRIC_COLLECTION,
    fabricTypes: ['crepe-satin', 'crepe-de-chine', 'stretch-satin'],
  },
  'best-silk-lining-fabric-habotai-guide': {
    collection: FABRIC_COLLECTION,
    fabricTypes: ['habotai', 'crepe-de-chine', 'crepe-satin'],
  },
  'how-to-cut-and-sew-slippery-silk-fabric': {
    collection: FABRIC_COLLECTION,
    fabricTypes: ['chiffon', 'crepe-satin', 'crepe-de-chine', 'georgette'],
  },
}

function resolveJournalShopping(slug, category) {
  if (Object.hasOwn(JOURNAL_SHOPPING_BY_SLUG, slug)) return JOURNAL_SHOPPING_BY_SLUG[slug]
  const fromMeta = Object.entries(COLLECTION_META).find(([, meta]) => meta.journalSlug === slug)
  if (fromMeta) return { collection: fromMeta[0] }
  if (/fabric|sewing/i.test(category || '')) {
    return { collection: FABRIC_COLLECTION, fabricTypes: fabricTypePages.map(page => page.id) }
  }
  if (/wedding|craft|ribbon/i.test(category || '')) {
    return { collection: 'hand-frayed-silk-ribbons' }
  }
  return null
}

const SITE_ORIGIN = 'https://onesilkribbon.com'

function absoluteJournalImage(src) {
  const normalized = normalizeMediaUrl(src)
  if (typeof normalized !== 'string' || !normalized.trim()) return null
  const trimmed = normalized.trim()
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return SITE_ORIGIN + trimmed
  return null
}

function journalWordCount(post, sections) {
  const parts = [
    post.intro,
    ...sections.filter(section => section?.type !== 'image').flatMap(section => [section?.heading, section?.body]),
    post.closing,
  ].filter(Boolean)
  const text = parts
    .map(part => journalInlineParts(String(part)).map(item => item.text).join(''))
    .join(' ')
    .trim()
  if (!text) return undefined
  const words = text.split(/\s+/).filter(Boolean).length
  return words > 0 ? words : undefined
}

// 站点默认分享图（相对路径，Next.js 会用 layout.jsx 里的 metadataBase 自动拼成绝对地址）
const DEFAULT_OG_IMAGE = '/og-image.jpg'

function InlineJournalText({ text }) {
  return journalInlineParts(text).map((part, i) => part.href
    ? <a key={i} href={part.href} style={{ color: 'var(--deep)', textDecoration: 'underline', textUnderlineOffset: 3 }}>{part.text}</a>
    : <Fragment key={i}>{part.text}</Fragment>)
}

function JournalBlocks({ text, paragraphStyle, quoteStyle }) {
  const blocks = journalTextBlocks(text)
  return blocks.map((block, i) => {
    const margin = i === blocks.length - 1 ? '0' : '0 0 16px'
    if (block.type === 'quote') {
      return (
        <blockquote key={i} style={{ margin, paddingLeft: 20, borderLeft: '2px solid var(--osr-gold)', ...quoteStyle }}>
          {block.lines.map((line, j) => <p key={j} style={{ margin: 0 }}><InlineJournalText text={line} /></p>)}
        </blockquote>
      )
    }
    return <p key={i} style={{ margin, ...paragraphStyle }}><InlineJournalText text={block.text} /></p>
  })
}

// generateMetadata 和页面组件共用同一条查询（也顺便让未发布的文章不会在 metadata 里提前泄露标题）
const getPost = cache(async (slug) => {
  const { data, error } = await supabaseServer
    .from('journal_posts').select('*').eq('slug', slug).eq('is_published', true).maybeSingle()
  if (error) throw new Error('Unable to load journal article')
  return data
})

function journalDescription(post) {
  const sections = Array.isArray(post.sections) ? post.sections : []
  const body = sections.find(section => section?.type !== 'image' && section?.body?.trim())?.body
  for (const source of [post.excerpt, post.intro, body]) {
    if (!source?.trim()) continue
    const text = journalInlineParts(source).map(part => part.text).join('')
    const description = buildMetaDescription(text, { max: 155 })
    if (description) return description
  }
  return undefined
}

export async function generateMetadata({ params }) {
  const { slug } = await params
  const post = await getPost(slug)
  if (!post) return { title: 'Journal', robots: { index: false, follow: false } }

  const image = normalizeMediaUrl(post.cover_image) || DEFAULT_OG_IMAGE
  const description = journalDescription(post)
  // Layout template appends " | One Silk Ribbon" (18 chars), so titles > 42 chars use absolute to stay <= 60 chars.
  const longTitle = post.title.length > 42
  const socialTitle = longTitle ? post.title : `${post.title} | One Silk Ribbon`

  return {
    // 根布局的 title.template 会自动拼上 "| One Silk Ribbon"，长标题用 absolute 避免搜索结果被过度截断
    title: longTitle ? { absolute: post.title } : post.title,
    description,
    alternates: { canonical: `/journal/${slug}` },
    openGraph: {
      title: socialTitle,
      description,
      url: `https://onesilkribbon.com/journal/${slug}`,
      siteName: 'One Silk Ribbon',
      locale: 'en_GB',
      type: 'article',
      ...(post.published_at ? { publishedTime: post.published_at } : {}),
      ...(post.updated_at || post.published_at ? { modifiedTime: post.updated_at || post.published_at } : {}),
      ...(post.category ? { section: post.category } : {}),
      images: [{ url: image, alt: post.title }],
    },
    twitter: {
      card: 'summary_large_image',
      title: socialTitle,
      description,
      images: [image],
    },
  }
}

export default async function JournalPost({ params }) {
  const { slug } = await params
  const post = await getPost(slug)

  if (!post) notFound()

  const sections = Array.isArray(post.sections) ? post.sections : []
  const shopping = resolveJournalShopping(slug, post.category)
  const relatedCollection = shopping && COLLECTION_META[shopping.collection]
    ? [shopping.collection, COLLECTION_META[shopping.collection]]
    : null
  const isFabricGuide = relatedCollection?.[0] === FABRIC_COLLECTION
  const targetFabricTypes = shopping?.fabricTypes || fabricTypePages.map(page => page.id)
  const [{ data: rawRelatedProducts }, { data: rawFabrics }, { data: morePosts }] = await Promise.all([
    relatedCollection && !isFabricGuide
      ? supabaseServer.from('products').select('id, name, slug, collection, images, specifications, attribute_config')
        .eq('collection', relatedCollection[0]).eq('is_active', true)
        .order('sort_order', { ascending: true, nullsFirst: false }).order('created_at', { ascending: true }).limit(8)
      : { data: [] },
    isFabricGuide
      ? supabaseServer.from('products').select('id, name, slug, collection, images, specifications, attribute_config')
        .eq('collection', FABRIC_COLLECTION).eq('is_active', true)
        .order('sort_order', { ascending: true, nullsFirst: false }).order('created_at', { ascending: true })
      : { data: [] },
    supabaseServer.from('journal_posts').select('slug, title, category, published_at, cover_image')
      .eq('is_published', true).neq('slug', slug).order('published_at', { ascending: false }).limit(3),
  ])
  const skuLookupIds = [...new Set([...(rawRelatedProducts || []), ...(rawFabrics || [])].map(p => p.id).filter(Boolean))]
  const skusByProduct = new Map()
  const relatedPriceById = new Map()
  if (skuLookupIds.length > 0) {
    const batchSize = 200
    for (let start = 0; start < skuLookupIds.length; start += batchSize) {
      const { data: skuRows } = await supabaseServer.from('product_skus')
        .select('product_id, price_gbp, is_active').in('product_id', skuLookupIds.slice(start, start + batchSize)).eq('is_active', true)
      for (const row of skuRows || []) {
        if (!skusByProduct.has(row.product_id)) skusByProduct.set(row.product_id, [])
        skusByProduct.get(row.product_id).push(row)
        const price = Number(row.price_gbp)
        if (!Number.isFinite(price) || price <= 0) continue
        const prev = relatedPriceById.get(row.product_id)
        if (prev == null || price < prev) relatedPriceById.set(row.product_id, price)
      }
    }
  }
  const fabrics = sellablePublicProducts(rawFabrics || [], skusByProduct)
  const matchedFabrics = isFabricGuide
    ? targetFabricTypes.flatMap(typeId => fabrics.filter(product => matchesFabricType(product, typeId)))
    : []
  const uniqueMatchedFabrics = [...new Map([...matchedFabrics, ...fabrics].map(product => [product.id, product])).values()]
  const relatedProducts = isFabricGuide
    ? uniqueMatchedFabrics.slice(0, 3)
    : sellablePublicProducts(rawRelatedProducts || [], skusByProduct).slice(0, 3)
  const typePages = fabricTypePages.filter(page => targetFabricTypes.includes(page.id) &&
    fabrics.some(product => matchesFabricType(product, page.id)))

  // 文章页之前完全没有结构化数据（商品页有，这里一直漏着）。
  // BlogPosting 是 Google 识别"这是一篇文章"的依据，没有它就拿不到搜索结果里的
  // 日期、作者、缩略图这些富摘要，也更难被判定为有价值的内容页。
  const postUrl = `${SITE_ORIGIN}/journal/${slug}`
  const sectionImages = sections.filter(x => x.type === 'image' && x.url).map(x => x.url)
  const schemaImages = [...new Set([post.cover_image, ...sectionImages].filter(Boolean).map(absoluteJournalImage).filter(Boolean))]
  const wordCount = journalWordCount(post, sections)
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: post.title,
    description: journalDescription(post),
    // 正文里的配图也一并给出，Google 挑缩略图时有更多选择
    image: schemaImages.length ? schemaImages : [`${SITE_ORIGIN}${DEFAULT_OG_IMAGE}`],
    url: postUrl,
    mainEntityOfPage: {
      '@type': 'WebPage',
      '@id': postUrl,
      breadcrumb: {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'One Silk Ribbon', item: `${SITE_ORIGIN}/` },
          { '@type': 'ListItem', position: 2, name: 'Journal', item: `${SITE_ORIGIN}/journal` },
          { '@type': 'ListItem', position: 3, name: storefrontCopy(post.title), item: postUrl },
        ],
      },
    },
    datePublished: post.published_at || undefined,
    // 没有改过就用发布时间，省得 Google 以为内容从未维护过
    dateModified: post.updated_at || post.published_at || undefined,
    articleSection: post.category || undefined,
    ...(wordCount ? { wordCount } : {}),
    inLanguage: 'en-GB',
    author:    { '@id': SITE_ORIGIN + '/#organization', '@type': 'Organization', name: 'One Silk Ribbon', url: SITE_ORIGIN },
    publisher: {
      '@id': SITE_ORIGIN + '/#organization',
      '@type': 'Organization',
      name: 'One Silk Ribbon',
      url: SITE_ORIGIN,
      logo: { '@type': 'ImageObject', url: `${SITE_ORIGIN}/images/logo.png` },
    },
  }

  const displayPost = {
    ...post,
    title: storefrontCopy(post.title),
    ...(post.excerpt ? { excerpt: storefrontCopy(post.excerpt) } : {}),
    ...(post.intro ? { intro: storefrontCopy(post.intro) } : {}),
    ...(post.closing ? { closing: storefrontCopy(post.closing) } : {}),
    ...(post.cover_image ? { cover_image: displayImageUrl(post.cover_image) } : {}),
    ...(Array.isArray(post.sections) ? { sections: post.sections.map(section => ({
      ...section,
      ...(section?.heading ? { heading: storefrontCopy(section.heading) } : {}),
      ...(section?.body ? { body: storefrontCopy(section.body) } : {}),
      ...(section?.caption ? { caption: storefrontCopy(section.caption) } : {}),
      ...(section?.type === 'image' && section.url ? { url: displayImageUrl(section.url) } : {}),
    })) } : {}),
  }

  // The CMS owns the content, slug and publication state for this layout too.
  if (usesAutumnLayout(post)) {
    const autumnSlugs = [
      'burgundy-hand-frayed-silk-ribbon',
      'espresso-brown-hand-frayed-silk-ribbon',
      'champagne-gold-hand-frayed-silk-ribbon',
      'handcrafted-gold-silk-pumpkin-brooch-with-ribbon-embroidery-coquette-cottagecore-floral-pin',
    ]
    const { data: activeAutumn } = await supabaseServer
      .from('products')
      .select('slug, collection')
      .in('slug', autumnSlugs)
      .eq('is_active', true)
    const activeBySlug = Object.fromEntries((activeAutumn || []).map(row => [row.slug, row.collection]))
    return <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(jsonLd) }} />
      <HalloweenArticle post={displayPost} activeProducts={activeBySlug} />
    </>
  }

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonLd(jsonLd) }}
      />
      <article style={{ paddingTop: 68, background: 'var(--cream)', minHeight: '100vh' }}>

        {/* Header */}
        <header style={{ borderBottom: '1px solid var(--sand)', padding: '72px 60px 56px', maxWidth: 1360, margin: '0 auto' }} className="post-header-pad">
          <Link href="/journal" style={{ fontSize: 9, letterSpacing: '.22em', textTransform: 'uppercase', color: 'var(--osr-muted)', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 8, marginBottom: 32 }}>
            ← Journal
          </Link>
          <div style={{ display: 'flex', gap: 16, alignItems: 'center', marginBottom: 20, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 9, letterSpacing: '.32em', textTransform: 'uppercase', color: 'var(--osr-gold)' }}>{post.category}</span>
            <span style={{ width: 3, height: 3, borderRadius: '50%', background: 'var(--warm)', display: 'inline-block' }} />
            <time dateTime={post.published_at || undefined} style={{ fontSize: 9, letterSpacing: '.14em', color: 'var(--osr-muted)' }}>{formatJournalDate(post.published_at)}</time>
            {post.read_time && <>
              <span style={{ width: 3, height: 3, borderRadius: '50%', background: 'var(--warm)', display: 'inline-block' }} />
              <span style={{ fontSize: 9, letterSpacing: '.14em', color: 'var(--osr-muted)' }}>{post.read_time}</span>
            </>}
          </div>
          <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 48, fontWeight: 300, lineHeight: 1.1, color: 'var(--ink)', maxWidth: 700 }} className="post-h1">
            {storefrontCopy(post.title)}
          </h1>
        </header>

        {/* Cover image */}
        {post.cover_image && (
          <div style={{ maxWidth: 1360, margin: '0 auto', padding: '0 60px' }} className="post-cover-pad">
            <div style={{ width: '100%', aspectRatio: '16/6', overflow: 'hidden', background: 'var(--sand)', marginTop: 48, position: 'relative' }}>
              <Image src={displayImageUrl(post.cover_image)} alt={post.title} fill loading="eager" fetchPriority="high" sizes="(max-width: 1360px) 100vw, 1360px" style={{ objectFit: 'cover' }} />
            </div>
          </div>
        )}

        {/* Body */}
        <div style={{ maxWidth: 700, margin: '0 auto', padding: '64px 60px 120px' }} className="post-pad">

          {/* Intro */}
          {post.intro && (
            <div style={{ marginBottom: 56, paddingBottom: 48, borderBottom: '1px solid var(--sand)' }}>
              <JournalBlocks text={storefrontCopy(post.intro)}
                paragraphStyle={{ fontFamily: 'var(--font-display)', fontSize: 20, fontStyle: 'italic', fontWeight: 300, lineHeight: 1.7, color: 'var(--osr-muted)' }}
                quoteStyle={{ fontFamily: 'var(--font-display)', fontSize: 20, fontStyle: 'italic', fontWeight: 300, lineHeight: 1.7, color: 'var(--osr-muted)' }} />
            </div>
          )}

          {/* Sections */}
          {sections.map((s, i) => {
            const type = s.type || 'text'
            if (type === 'image') {
              if (!s.url) return null
              return (
                <figure key={i} style={{ margin: '0 0 48px', marginLeft: -60, marginRight: -60 }} className="post-figure">
                  <div style={{ width: '100%', aspectRatio: '16/9', overflow: 'hidden', background: 'var(--sand)', position: 'relative' }}>
                    <Image src={displayImageUrl(s.url)} alt={storefrontCopy(s.caption || post.title)} fill loading="lazy" sizes="(max-width: 820px) 100vw, 820px" style={{ objectFit: 'cover' }} />
                  </div>
                  {s.caption && (
                    <figcaption style={{ fontSize: 11, letterSpacing: '.04em', color: 'var(--osr-muted)', textAlign: 'center', marginTop: 14, padding: '0 60px' }} className="post-figcaption">
                      {storefrontCopy(s.caption)}
                    </figcaption>
                  )}
                </figure>
              )
            }
            return (
              <div key={i} style={{ marginBottom: 48 }}>
                {s.heading && (
                  <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 22, fontWeight: 300, color: 'var(--ink)', marginBottom: 16, lineHeight: 1.3 }}>
                    {storefrontCopy(s.heading)}
                  </h2>
                )}
                {s.body && <JournalBlocks text={storefrontCopy(s.body)}
                  paragraphStyle={{ fontSize: 16, fontWeight: 400, lineHeight: 2.2, color: 'var(--osr-muted)' }}
                  quoteStyle={{ fontSize: 16, fontWeight: 400, lineHeight: 2.2, color: 'var(--osr-muted)' }} />}
              </div>
            )
          })}

          {/* Closing */}
          {post.closing && (
            <div style={{ marginTop: 56, paddingTop: 48, borderTop: '1px solid var(--sand)' }}>
              <JournalBlocks text={storefrontCopy(post.closing)}
                paragraphStyle={{ fontFamily: 'var(--font-display)', fontSize: 17, fontStyle: 'italic', fontWeight: 300, lineHeight: 1.8, color: 'var(--ink)' }}
                quoteStyle={{ fontFamily: 'var(--font-display)', fontSize: 17, fontStyle: 'italic', fontWeight: 300, lineHeight: 1.8, color: 'var(--ink)' }} />
            </div>
          )}

          {relatedCollection && (typePages.length > 0 || relatedProducts?.length > 0) && (
            <section className="post-shopping" aria-labelledby="post-shopping-title">
              <h2 id="post-shopping-title">Find materials for your project</h2>
              <p>Compare colours and specifications in our {relatedCollection[1].name.toLowerCase()} collection. Check the selected option and delivery information before ordering.</p>
              <Link href={`/collections/${relatedCollection[0]}`}>Browse {relatedCollection[1].name.toLowerCase()} →</Link>
              <ul>
                {typePages.map(page => <li key={page.id}><Link href={page.path}>{page.title}</Link></li>)}
                {relatedProducts?.map(product => {
                  const thumb = Array.isArray(product.images) && product.images[0] ? displayImageUrl(product.images[0]) : null
                  const minPrice = relatedPriceById.get(product.id)
                  return (
                    <li key={product.id}>
                      <Link href={`/collections/${product.collection}/${product.slug}`} style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                        {thumb && (
                          <span style={{ position: 'relative', width: 44, height: 44, flexShrink: 0, overflow: 'hidden', background: 'var(--sand)', display: 'inline-block' }}>
                            <Image src={thumb} alt="" fill sizes="44px" style={{ objectFit: 'cover' }} />
                          </span>
                        )}
                        <span>
                          <span style={{ display: 'block' }}>{storefrontCopy(product.name)}</span>
                          {minPrice > 0 && <small style={{ color: 'var(--osr-muted)', fontSize: 12 }}>From <MarketPrice amount={minPrice} /></small>}
                        </span>
                      </Link>
                    </li>
                  )
                })}
              </ul>
              {!isFabricGuide && <Link href="/ribbon-guide">How to choose ribbon width and length →</Link>}
            </section>
          )}

          {morePosts?.length > 0 && (
            <section aria-labelledby="more-journal-title" style={{ marginTop: 56, paddingTop: 40, borderTop: '1px solid var(--sand)' }}>
              <h2 id="more-journal-title" style={{ fontSize: 10, letterSpacing: '.26em', textTransform: 'uppercase', color: 'var(--osr-gold)', marginBottom: 20 }}>
                More from the Journal
              </h2>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 20 }}>
                {morePosts.map(item => (
                  <Link key={item.slug} href={`/journal/${item.slug}`} style={{ textDecoration: 'none', color: 'inherit', display: 'block', padding: 14, border: '1px solid var(--sand)', background: '#fff' }}>
                    {item.category && <span style={{ display: 'block', fontSize: 9, letterSpacing: '.18em', textTransform: 'uppercase', color: 'var(--osr-gold)', marginBottom: 6 }}>{item.category}</span>}
                    <span style={{ display: 'block', fontFamily: 'var(--font-display)', fontSize: 17, fontWeight: 300, color: 'var(--ink)', lineHeight: 1.35, marginBottom: 6 }}>{storefrontCopy(item.title)}</span>
                    <time dateTime={item.published_at || undefined} style={{ fontSize: 10, color: 'var(--osr-muted)' }}>{formatJournalDate(item.published_at)}</time>
                  </Link>
                ))}
              </div>
            </section>
          )}

          {/* Back link */}
          <div style={{ marginTop: 72 }}>
            <Link href="/journal" style={{ fontSize: 9, letterSpacing: '.28em', textTransform: 'uppercase', color: 'var(--osr-muted)', textDecoration: 'none', borderBottom: '1px solid var(--warm)', paddingBottom: 4 }} className="back-link">
              ← Back to Journal
            </Link>
          </div>
        </div>
      </article>


    </>
  )
}
