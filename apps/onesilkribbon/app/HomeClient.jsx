import { localPath } from '@/lib/locale-paths'
import { T, ProductName } from '@/components/Language'
import { MarketPrice } from '@/components/Market'
import Link from 'next/link'
import Image from 'next/image'
import { FREE_SHIPPING_THRESHOLD } from '@/lib/pricing'
import { NewsletterSection, WelcomeInvite } from '@/components/home/HomeInteractions'
import { COLLECTIONS } from '@/lib/collections'
import { formatJournalDate } from '@/lib/journal-text'
import { RIBBON_HUB_PATH } from '@/lib/storefront-nav'
import GalleryHero from '@/components/home/GalleryHero'
import Reveal from '@/components/home/Reveal'

const COLLECTION_LABEL = Object.fromEntries(
  COLLECTIONS.map(collection => [collection.slug, collection.shortName || collection.name])
)

const JOURNAL_FALLBACK_BACKGROUNDS = [
  'linear-gradient(135deg, #E8DDD0, #C4A882)',
  'linear-gradient(135deg, #D4C5B0, #9A8878)',
  'linear-gradient(135deg, #E8C9B8, #9A7A66)',
]

function ProductImage({ src, alt, sizes, className = '' }) {
  if (!src) return <div className={className} style={{ position: 'absolute', inset: 0, background: 'linear-gradient(160deg,#E8DDD0,#C4A882)' }} />
  return <Image src={src} alt={alt} fill sizes={sizes} className={className} style={{ objectFit: 'cover' }} />
}

export default function HomeClient({ lang, heroImages, doors = [], ribbonHouses = [], ribbonCabinet = [], studioTools = [], storyImage, journalPosts = [], freeThreshold = FREE_SHIPPING_THRESHOLD, freeEnabled = true }) {
  const fourDoors = doors.length > 3
  const doorImageSizes = fourDoors
    ? '(max-width: 700px) 100vw, (max-width: 1100px) 50vw, 25vw'
    : '(max-width: 700px) 100vw, (max-width: 1100px) 50vw, 33vw'

  return (
    <div className="osr-home">
      <GalleryHero heroImages={heroImages} freeThreshold={freeThreshold} freeEnabled={freeEnabled} />

      <section aria-label="Studio standards" style={{ borderBottom: '1px solid var(--sand)', background: 'var(--cream)' }}>
        <div className="osr-container" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 16, padding: '22px 24px', textAlign: 'center' }}>
          <div style={{ fontSize: 11, letterSpacing: '.14em', textTransform: 'uppercase', color: 'var(--osr-muted)' }}><T>100% Grade 6A Mulberry Silk</T></div>
          <div style={{ fontSize: 11, letterSpacing: '.14em', textTransform: 'uppercase', color: 'var(--osr-muted)' }}><T>Hand-Finished in Small Batches</T></div>
          <div style={{ fontSize: 11, letterSpacing: '.14em', textTransform: 'uppercase', color: 'var(--osr-muted)' }}><T>Tracked International Delivery</T></div>
          <div style={{ fontSize: 11, letterSpacing: '.14em', textTransform: 'uppercase' }}>
            <Link href="/bespoke" style={{ color: 'var(--osr-gold)', textDecoration: 'underline', textUnderlineOffset: 4 }}>
              <T>Bespoke &amp; Trade Enquiries →</T>
            </Link>
          </div>
        </div>
      </section>

      <WelcomeInvite />

      <section className="osr-doors" id="rooms">
        <div className="osr-container">
          <Reveal className="osr-doors-head">
            <span className="osr-eyebrow"><T>The gallery rooms</T></span>
            <h2 className="osr-title osr-doors-title"><T>Shop by Collection</T></h2>
            <p className="osr-doors-intro"><T>Explore silk ribbons, fabrics, handmade adornments and studio tools.</T></p>
          </Reveal>

          <div className={`osr-doors-grid ${fourDoors ? 'osr-doors-grid--four' : ''}`}>
            {doors.map((door, index) => (
              <Reveal key={door.href} className="osr-door" delay={index * 90}>
                <Link href={localPath(door.href,lang)} className="osr-door-link">
                  <div className="osr-door-media">
                    <ProductImage src={door.image} alt={door.alt} sizes={doorImageSizes} />
                  </div>
                  <div className="osr-door-body">
                    <h3><T>{door.title}</T></h3>
                    <p><T>{door.copy}</T></p>
                    <span className="osr-door-cta"><T>{door.cta}</T></span>
                  </div>
                </Link>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {ribbonHouses.length > 0 && (
        <section className="osr-houses" id="ribbons">
          <div className="osr-container">
            <Reveal className="osr-houses-head">
              <div>
                <span className="osr-eyebrow"><T>Silk Ribbons</T></span>
                <h2 className="osr-title osr-title--sm" style={{ marginTop: 14 }}><T fallback={<>Three ribbon <em>houses.</em></>}>Three ribbon houses.</T></h2>
              </div>
              <p><T>Ultra-fine embroidery ribbon, hand-torn crepe satin and a vintage crinkle. Different hands, different edges, the same mulberry silk.</T></p>
            </Reveal>

            <div className="osr-houses-grid">
              {ribbonHouses.map((house, index) => (
                <Reveal key={house.slug} delay={index * 80}>
                  <Link href={localPath(house.href,lang)} className="osr-house-card" aria-labelledby={`house-title-${house.slug}`}>
                    <div className="osr-house-media">
                      <ProductImage src={house.image} alt="" sizes="(max-width: 960px) 100vw, 33vw" />
                    </div>
                    <div className="osr-house-body">
                      <h3 id={`house-title-${house.slug}`}><T>{house.label}</T></h3>
                      <p><T>{house.blurb}</T></p>
                      <div className="osr-house-meta">
                        {house.slug === 'vintage-inspired-ribbons' && house.count === 1 ? (
                          <>
                            <span>{house.count} <T>{house.count === 1 ? 'ribbon' : 'ribbons'}</T></span>
                            <span>{house.skuCount} <T>{house.skuCount === 1 ? 'colourway' : 'colourways'}</T></span>
                          </>
                        ) : (
                          <>
                            <span>{house.count} <T>{house.count === 1 ? 'colourway' : 'colourways'}</T></span>
                            <span><T>{house.note}</T></span>
                          </>
                        )}
                        {house.minPrice > 0 && <span><T>From</T> <MarketPrice amount={house.minPrice} /></span>}
                      </div>
                    </div>
                  </Link>
                </Reveal>
              ))}
            </div>
          </div>
        </section>
      )}

      {ribbonCabinet.length > 0 && (
        <section className="osr-cabinet">
          <div className="osr-container">
            <Reveal className="osr-cabinet-head">
              <div>
                <span className="osr-eyebrow"><T>From the ribbon cabinet</T></span>
                <h2 className="osr-title osr-title--sm" style={{ marginTop: 14 }}><T>A few ends to begin with.</T></h2>
              </div>
              <Link className="osr-textlink" href={localPath(RIBBON_HUB_PATH,lang)}><T>See all ribbons</T></Link>
            </Reveal>

            <div className="osr-strip">
              {ribbonCabinet.map((product, index) => (
                <Reveal key={product.slug} delay={index * 70}>
                  <Link className="osr-mini-card" href={`/collections/${product.collection}/${product.slug}`}>
                    <div className="osr-mini-card-media">
                      <ProductImage src={product.image} alt={product.name} sizes="(max-width: 960px) 50vw, 25vw" />
                    </div>
                    <h3><ProductName id={product.id} name={product.name} /></h3>
                    <p>
                      <T>{ribbonHouses.find(h => h.slug === product.collection)?.label || COLLECTION_LABEL[product.collection] || 'Silk ribbon'}</T>
                      {product.minPrice > 0 ? <> · <T>From</T> <MarketPrice amount={product.minPrice} /></> : ''}
                    </p>
                    {product.hexes.length > 0 && (
                      <div className="osr-swatch-dots" aria-hidden="true">
                        {product.hexes.map(hex => <span key={hex} className="osr-swatch-dot" style={{ background: hex }} />)}
                      </div>
                    )}
                  </Link>
                </Reveal>
              ))}
            </div>
          </div>
        </section>
      )}

      {studioTools.length > 0 && (
        <section className="osr-tools-feature">
          <div className="osr-container">
            <Reveal className="osr-tools-feature-grid">
              <div className="osr-tools-feature-media">
                <ProductImage
                  src={(studioTools.find(tool => tool.slug === 'adjustable-beechwood-embroidery-stand') || studioTools[0]).image}
                  alt="Adjustable beechwood tabletop embroidery stand holding a hoop of silk ribbon flowers"
                  sizes="(max-width: 960px) 100vw, 45vw"
                />
              </div>
              <div className="osr-tools-feature-body">
                <span className="osr-eyebrow"><T>Studio Tools</T></span>
                <h2><T fallback={<>The workbench, kept in the <em>exhibition.</em></>}>The workbench, kept in the exhibition.</T></h2>
                <p className="osr-lede">
                  <T>Wooden spools, beechwood hoops and a tabletop stand with a butterfly clamp. These are the pieces that hold the ribbon steady while it becomes something else.</T>
                </p>
                <div className="osr-tools-links">
                  {studioTools.map(tool => (
                    <Link key={tool.slug} href={`/collections/${tool.collection}/${tool.slug}`}>
                      <ProductName id={tool.id} name={tool.name} />
                      <span>{tool.minPrice > 0 ? <><T>From</T> <MarketPrice amount={tool.minPrice} /></> : ''}</span>
                    </Link>
                  ))}
                </div>
                <Link className="osr-textlink" href={localPath('/collections/studio-tools', lang)}><T>See the studio tools</T></Link>
                <Link className="osr-tools-cross" href={localPath('/collections/fine-silk-ribbons', lang)}><T>Also used with the fine embroidery ribbon →</T></Link>
              </div>
            </Reveal>
          </div>
        </section>
      )}

      <section className="osr-story">
        <div className="osr-story-grid">
          <div className="osr-story-media">
            <ProductImage src={storyImage} alt="One Silk Ribbon studio still life with hand-frayed silk ribbon" sizes="(max-width: 960px) 100vw, 50vw" />
          </div>
          <Reveal className="osr-story-body">
            <span className="osr-eyebrow"><T>Our story</T></span>
            <h2><T fallback={<>Made by hand. <em>Made with intention.</em></>}>Made by hand. Made with intention.</T></h2>
            <p>
              <T>One Silk Ribbon began with a simple frustration: the impossibility of finding a ribbon that felt truly beautiful. We started with a single bolt of Grade 6A mulberry silk and a pair of hands.</T>
            </p>
            <p>
              <T>Today our collections bring together silk ribbons and handcrafted details, with colour, texture and care at the heart of each piece.</T>
            </p>
            <Link className="osr-textlink osr-textlink--light" href={localPath('/about', lang)}><T>Read our story</T></Link>
          </Reveal>
        </div>
      </section>

      <SilkNotes lang={lang} />

      <JournalSection posts={journalPosts} />

      <NewsletterSection />


    </div>
  )
}

function SilkNotes({ lang }) {
  return (
    <section className="osr-notes">
      <div className="osr-container">
        <Reveal className="osr-notes-inner">
          <span className="osr-eyebrow"><T>About our silk</T></span>
          <h2 className="osr-title osr-title--sm" style={{ marginTop: 16 }}>
            <T fallback={<>How to choose <em>mulberry silk ribbon</em></>}>How to choose mulberry silk ribbon</T>
          </h2>

          <div className="osr-notes-cols">
            <div>
              <p>
                <T>Choose by width and finish. Our fine mulberry silk ribbon comes on 10-metre spools in widths from 2mm to 13mm. Try the narrowest width for small bows, miniature clothing or stitched details, and a wider ribbon where you want the colour to stand out.</T>
              </p>
              <p>
                <T>Compare colours alongside the paper, flowers or fabric in your project. Product photographs are a useful starting point, but lighting and screen settings can change the way a shade appears. Check the selected option before ordering.</T>
              </p>
            </div>
            <div>
              <p>
                <T>Choose hand-frayed silk ribbon for a soft edge and loose tails on a bouquet. For textured bows on invitations or gifts, try the 10mm crinkle silk ribbon on a wooden spool. Check the product page for available colours and lengths.</T>
              </p>
              <p>
                <T fallback={<>Unsure which to choose? Our <Link href="/ribbon-guide">ribbon selection guide</Link> explains how to compare widths and measure a sample for your project. For washing, handling and storage, see the <Link href="/care-guide">silk care guide</Link>.</>}>Unsure which to choose? Our ribbon selection guide explains how to compare widths and measure a sample for your project. For washing, handling and storage, see the silk care guide.</T>
              </p>
            </div>
          </div>

          <ul className="osr-notes-links">
            <li><Link href={localPath('/collections/fine-silk-ribbons', lang)}><T>Fine silk ribbon, 2mm–13mm</T></Link></li>
            <li><Link href={localPath('/collections/hand-frayed-silk-ribbons', lang)}><T>Hand-frayed silk ribbon</T></Link></li>
            <li><Link href={localPath('/collections/vintage-inspired-ribbons', lang)}><T>Vintage-inspired ribbon</T></Link></li>
            <li><Link href={localPath('/collections/silk-fabric', lang)}><T>Silk Fabric by the Metre</T></Link></li>
            <li><Link href={localPath('/collections/handcrafted-adornments', lang)}><T>Handcrafted adornments</T></Link></li>
            <li><Link href={localPath('/collections/studio-tools', lang)}><T>Studio tools</T></Link></li>
            <li><Link href="/bespoke"><T>Bespoke &amp; wholesale</T></Link></li>
          </ul>
        </Reveal>
      </div>
    </section>
  )
}

function JournalSection({ posts }) {
  if (!posts || posts.length === 0) return null

  return (
    <section className="osr-journal">
      <div className="osr-container">
        <Reveal className="osr-journal-head">
          <span className="osr-eyebrow"><T>The Journal</T></span>
          <h2 className="osr-title osr-title--sm" style={{ marginTop: 16 }}><T fallback={<>Stories from the <em>studio.</em></>}>Stories from the studio.</T></h2>
        </Reveal>

        <div className="osr-journal-grid">
          {posts.map(post => (
            <Reveal key={post.slug}>
              <Link href={`/journal/${post.slug}`} className="osr-journal-card">
                <div className="osr-journal-media">
                  {post.cover_image ? (
                    <Image src={post.cover_image} alt={post.title} fill sizes="(max-width: 700px) 100vw, (max-width: 1440px) 29vw, 411px" style={{ objectFit: 'cover' }} />
                  ) : (
                    <div style={{ position: 'absolute', inset: 0, background: JOURNAL_FALLBACK_BACKGROUNDS[posts.indexOf(post) % JOURNAL_FALLBACK_BACKGROUNDS.length] }} />
                  )}
                </div>
                <div className="osr-journal-body">
                  <div className="osr-journal-meta">
                    <span>{post.category}</span>
                    <span>{formatJournalDate(post.published_at)}</span>
                  </div>
                  <h3>{post.title}</h3>
                  <p>{post.excerpt}</p>
                  <span className="osr-journal-link"><T>Read more →</T></span>
                </div>
              </Link>
            </Reveal>
          ))}
        </div>

        <div className="osr-journal-more">
          <Link href="/journal" className="osr-textlink"><T>View all articles</T></Link>
        </div>
      </div>
    </section>
  )
}
