import Image from 'next/image'
import Link from 'next/link'
import { ProductName, T } from '@/components/Language'
import { MarketPrice } from '@/components/Market'
import { fabricType, fabricWeight, fabricWidth } from '@/lib/fabric'
import { translateSpecValue } from '@/lib/product-i18n'
import { productTitle } from '@/lib/languages'
import { languageTag, localPath } from '@/lib/locale-paths'
import { breadcrumbList, safeJsonLd } from '@/lib/safe-json-ld'
import '../../app/fabric.css'

const SITE_ORIGIN = 'https://onesilkribbon.com'
const FABRIC_LIBRARY = { title: 'Silk Fabric by the Metre', path: '/collections/silk-fabric' }
const CARD_IMAGE_SIZES = '(max-width: 700px) calc(100vw - 40px), (max-width: 1100px) 44vw, (max-width: 1440px) 29vw, 418px'

export default function FabricTypePageView({ page, type, lang = '', t = value => value, words = {} }) {
  const locate = path => lang ? localPath(path, lang) : path
  const productPath = product => FABRIC_LIBRARY.path + '/' + product.slug
  const crumbs = lang
    ? [
        { title: 'One Silk Ribbon', path: localPath('/', lang) },
        { title: FABRIC_LIBRARY.title, path: localPath(FABRIC_LIBRARY.path, lang) },
        { title: page.title, path: localPath(page.path, lang) },
      ]
    : [
        { title: 'One Silk Ribbon', path: '/' },
        { title: FABRIC_LIBRARY.title, path: FABRIC_LIBRARY.path },
        { title: page.title, path: page.path },
      ]
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: t(page.title),
    inLanguage: languageTag(lang || 'en'),
    description: t(page.description),
    url: SITE_ORIGIN + locate(page.path),
    breadcrumb: breadcrumbList(crumbs.map(crumb => ({ title: t(crumb.title), path: crumb.path })), SITE_ORIGIN),
    mainEntity: {
      '@type': 'ItemList',
      numberOfItems: page.products.length,
      itemListElement: page.products.map((product, index) => ({
        '@type': 'ListItem', position: index + 1, name: productTitle(words, product.id, product.name), url: SITE_ORIGIN + productPath(product),
      })),
    },
  }

  return (
    <div className="fabric-page osr-container">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(schema) }} />
      <header className="osr-collections-head">
        <nav className="fabric-crumb" aria-label={t('Breadcrumb')}>
          <Link className="osr-textlink" href={crumbs[0].path}><T>{crumbs[0].title}</T></Link>
          <span aria-hidden="true">—</span>
          <Link className="osr-textlink" href={crumbs[1].path}><T>{crumbs[1].title}</T></Link>
        </nav>
        <h1 className="osr-title" style={{ marginTop: 20 }}><T>{page.title}</T></h1>
        <p><T>{page.description}</T></p>
        {page.siblingTypes?.length > 1 && (
          <nav className="fabric-type-links" aria-label={t('Browse other silk fabric types')} style={{ marginTop: 20 }}>
            {page.siblingTypes.map(item => (
              <Link
                key={item.id}
                href={locate(item.path)}
                className="osr-textlink"
                aria-current={item.id === type ? 'page' : undefined}
                style={item.id === type ? { color: 'var(--ink)', fontWeight: 500 } : undefined}
              >
                <T>{item.title}</T>
              </Link>
            ))}
          </nav>
        )}
      </header>
      <section aria-label={t(page.title)}>
        <div className="fabric-grid">
          {page.products.map(product => {
            const isFeatured = Boolean(page.featured && product.id === page.featured.id)
            const specs = [
              fabricType(product, page.fabricTypes),
              fabricWeight(product),
              fabricWidth(product),
            ]
              .filter(Boolean)
              .map(value => translateSpecValue(t, value))
              .join(' · ')
            return (
            <Link key={product.slug} className="fabric-card" href={locate(productPath(product))}>
              <div className="fabric-card-media">
                {product.first_image && (
                  <Image src={product.first_image} alt={product.name} fill sizes={CARD_IMAGE_SIZES}
                    loading={isFeatured ? 'eager' : 'lazy'}
                    fetchPriority={isFeatured ? 'high' : undefined} />
                )}
              </div>
              <div className="fabric-card-body">
                <h2 className="fabric-type-product-title"><ProductName id={product.id} name={product.name} /></h2>
                <div className="fabric-card-specs">
                  {specs}
                </div>
                {product.minPrice > 0 && (
                  <div className="fabric-card-price">
                    <strong><T>From</T> <MarketPrice amount={product.minPrice} /></strong><span><T>per metre</T></span>
                  </div>
                )}
              </div>
            </Link>
            )
          })}
        </div>
      </section>
      <section className="fabric-ways" aria-labelledby="choosing-cloth">
        <h2 className="osr-title osr-title--sm" id="choosing-cloth"><T>Choosing your cloth</T></h2>
        {page.guidance.map(paragraph => <p key={paragraph}><T>{paragraph}</T></p>)}
        {!lang && (
          <p>
            Sold by the metre in one continuous length from 1 m in 0.1 m increments (1 m ≈ 1.09 yards; 1.8 m ≈ 2 yards; 2.8 m ≈ 3 yards), with tracked international delivery.
          </p>
        )}
        <Link className="osr-textlink" href={locate(FABRIC_LIBRARY.path) + '#fabric-library'}><T>Compare all fabrics</T></Link>
      </section>
    </div>
  )
}
