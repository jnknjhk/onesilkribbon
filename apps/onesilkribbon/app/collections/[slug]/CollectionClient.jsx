'use client'

import { localPath, ribbonGuides } from '@/lib/locale-paths'
import { T, ProductName, useLanguage } from '@/components/Language'
import { useState } from 'react'
import Link from 'next/link'
import Image from 'next/image'
import dynamic from 'next/dynamic'
import { COLLECTION_META } from '@/lib/collections'
import { RIBBON_HOUSES, RIBBON_HOUSE_SLUGS } from '@/lib/storefront-nav'
import { useMarket } from '@/components/Market'
const FabricCollectionClient = dynamic(() => import('@/components/fabric/FabricCollectionClient'))

function safe(value) {
  if (value === null || value === undefined) return ''
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

function safeNum(value) {
  const number = parseFloat(value)
  return Number.isNaN(number) ? 0 : number
}

export default function CollectionClient({
  locale, initialProducts, slug: initialSlug, initialHeroImage = null, relatedArticle = null,
  fabricFilterOptions, initialFabricFilters,
}) {
  const { t } = useLanguage()
  const { money: formatGBP } = useMarket()
  const slug = initialSlug || ''
  const products = initialProducts || []
  const [sort, setSort] = useState('default')
  const [inStockOnly, setInStockOnly] = useState(false)
  const heroImg = initialHeroImage

  const meta = COLLECTION_META[slug] || { name: slug, desc: '', bg: 'var(--osr-paper-2)' }
  const hasSoldOut = products.some(product => product.inStock === false)
  const visible = inStockOnly ? products.filter(product => product.inStock !== false) : products

  const sorted = sort === 'default' ? visible : [...visible].sort((a, b) => {
    if (sort === 'price-asc') return a.lowestPrice - b.lowestPrice
    if (sort === 'price-desc') return b.lowestPrice - a.lowestPrice
    return safe(a.name).localeCompare(safe(b.name))
  })

  return (
    <div className="coll-page">
      <header className="coll-hero">
        {heroImg ? (
          <Image
            src={heroImg}
            alt={meta.name}
            fill
            loading="eager"
            fetchPriority="high"
            sizes="100vw"
            style={{ objectFit: 'cover' }}
          />
        ) : (
          <div className="coll-hero-fallback" style={{ background: meta.bg }} />
        )}
        <div className="coll-hero-overlay" />
        <div className="coll-hero-inner">
          <p className="coll-crumb">
            <Link href={localPath('/', locale)}>One Silk Ribbon</Link>
            <span style={{ margin: '0 10px', opacity: 0.5 }}>—</span>
            {RIBBON_HOUSE_SLUGS.includes(slug) ? (
              <>
                <Link href={localPath('/collections/silk-ribbons', locale)}><T>Mulberry Silk Ribbons</T></Link>
                <span style={{ margin: '0 10px', opacity: 0.5 }}>—</span>
              </>
            ) : slug !== 'silk-fabric' ? (
              <>
                <Link href={localPath('/collections', locale)}><T>Collections</T></Link>
                <span style={{ margin: '0 10px', opacity: 0.5 }}>—</span>
              </>
            ) : null}
            <T>{meta.name}</T>
          </p>
          <h1><T>{meta.name}</T></h1>
          <div className="coll-hero-rule" />
          <p className="coll-hero-desc"><T>{meta.desc}</T></p>
        </div>
      </header>

      <div className="coll-body">
        {slug === 'silk-fabric' ? (
          <>
            <FabricCollectionClient key={JSON.stringify(initialFabricFilters)} products={products} locale={locale}
              initialOptions={fabricFilterOptions} initialFilters={initialFabricFilters} />
            {products.length > 0 && <CollectionGuide meta={meta} relatedArticle={relatedArticle} slug={slug} />}
          </>
        ) : (
          <>
        {RIBBON_HOUSE_SLUGS.includes(slug) && (
          <nav className="coll-house-nav" aria-label="Ribbon houses">
            {RIBBON_HOUSES.map(house => (
              <Link
                key={house.slug}
                href={localPath(house.href,locale)}
                aria-current={house.slug === slug ? 'page' : undefined}
              >
                <T>{house.label}</T>
              </Link>
            ))}
          </nav>
        )}

        <div className="coll-toolbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
            <span>{sorted.length} {t(sorted.length === 1 ? 'product' : 'products')}</span>
            {hasSoldOut && (
              <button
                type="button"
                aria-pressed={inStockOnly}
                onClick={() => setInStockOnly(v => !v)}
                style={{
                  minHeight: 36, padding: '6px 12px', cursor: 'pointer',
                  border: `1px solid ${inStockOnly ? 'var(--ink)' : 'var(--warm)'}`,
                  background: inStockOnly ? 'var(--ink)' : 'transparent',
                  color: inStockOnly ? '#fff' : 'var(--ink)',
                  fontFamily: 'var(--font-body)', fontSize: 10, letterSpacing: '.14em', textTransform: 'uppercase',
                }}
              >
                <T>In stock only</T>
              </button>
            )}
          </div>
          <div className="coll-sort">
            <label htmlFor="collection-sort"><T>Sort</T></label>
            <select id="collection-sort" aria-label="Sort products" value={sort} onChange={event => setSort(event.target.value)}>
              <option value="default">{t("Featured")}</option>
              <option value="price-asc">{t("Price: Low to High")}</option>
              <option value="price-desc">{t("Price: High to Low")}</option>
              <option value="name">{t("Name A–Z")}</option>
            </select>
          </div>
        </div>

        {sorted.length === 0 ? (
          <p className="coll-empty"><T>No products found</T></p>
        ) : (
          <div className="coll-grid">
            {sorted.map(product => {
              const image = product.image
              const price = safeNum(product.lowestPrice)
              const name = safe(product.name)
              const productSlug = safe(product.slug)
              const hexes = Array.isArray(product.hexes) ? product.hexes : []
              const soldOut = product.inStock === false
              return (
                <Link key={safe(product.id)} href={`/collections/${slug}/${productSlug}`} className="coll-card">
                  <div className="coll-card-media">
                    {image ? (
                      <Image
                        src={image}
                        alt={name}
                        fill
                        sizes="(max-width: 700px) 47vw, (max-width: 960px) 45vw, (max-width: 1100px) 29vw, (max-width: 1440px) 22vw, 307px"
                        style={{ objectFit: 'cover' }}
                      />
                    ) : (
                      <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(170deg,#E8DDD0,#C4A882)' }} />
                    )}
                    {soldOut && (
                      <span style={{ position: 'absolute', top: 10, left: 10, background: 'rgba(28,23,20,.82)', color: '#fff', padding: '4px 9px', fontSize: 9, letterSpacing: '.14em', textTransform: 'uppercase' }}>
                        <T>Sold out</T>
                      </span>
                    )}
                  </div>
                  <div className="coll-card-body">
                    <h3><ProductName id={product.id} name={name} /></h3>
                    {price > 0 && <p><T>From</T> {formatGBP(price)}</p>}
                    {hexes.length > 0 && (
                      <div className="osr-swatch-dots" aria-hidden="true" style={{ marginTop: 6 }}>
                        {hexes.map(hex => <span key={hex} className="osr-swatch-dot" style={{ background: hex }} />)}
                      </div>
                    )}
                  </div>
                </Link>
              )
            })}
          </div>
        )}

        {!locale && slug === 'fine-silk-ribbons' && (
          <aside className="coll-cross" aria-labelledby="coll-cross-title">
            <div>
              <span className="osr-eyebrow">The workbench</span>
              <h2 id="coll-cross-title">Tools for ribbon embroidery.</h2>
              <p>
                Beechwood hoops, ribbon spools and a tabletop embroidery stand. The studio tools are part of the same collection and can be reached from the fine ribbon you are already using.
              </p>
            </div>
            <Link className="osr-btn osr-btn--outline" href="/collections/studio-tools">Enter Studio Tools</Link>
          </aside>
        )}

        {locale ? (ribbonGuides[slug] ? <section className="coll-guide">
          <h2><T>How to choose silk ribbon</T></h2>
          <p><T>{ribbonGuides[slug]}</T></p>
          <Link className="osr-textlink" href={localPath('/collections/silk-ribbons',locale)}><T>See all ribbons</T></Link>
        </section> : null) : products.length > 0 && <CollectionGuide meta={meta} relatedArticle={relatedArticle} slug={slug} />}
          </>
        )}
      </div>
    </div>
  )
}

function CollectionGuide({ meta, relatedArticle, slug }) {
  if (!meta?.guidance?.length) return null
  return (
    <section className="coll-guide" aria-labelledby="collection-guide-title">
      <h2 id="collection-guide-title"><T>{meta.guideTitle}</T></h2>
      <div className="coll-guide-cols">
        {meta.guidance.map(paragraph => <p key={paragraph}><T>{paragraph}</T></p>)}
      </div>
      <p className="coll-guide-links">
        {slug !== 'silk-fabric' && <Link href="/ribbon-guide"><T>Help choosing ribbon</T></Link>}
        {relatedArticle && <Link href={`/journal/${relatedArticle.slug}`}>{relatedArticle.title}</Link>}
        <Link href="/care-guide"><T>Silk care guide</T></Link>
        <Link href="/shipping-returns"><T>Delivery &amp; returns</T></Link>
      </p>
    </section>
  )
}
