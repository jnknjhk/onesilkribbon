import { pageMetadata } from '@/lib/page-metadata'
import { breadcrumbList, safeJsonLd } from '@/lib/safe-json-ld'
import { aboutDescription, aboutTitle, languageTag, localPath, origin } from '@/lib/locale-paths'
import Link from 'next/link'
import Image from 'next/image'
import { supabaseAdmin as supabaseServer } from '@osr/core/lib/supabase'
import { displayImageUrl } from '@/lib/display-image'
import { T } from '@/components/Language'
import Reveal from '@/components/home/Reveal'

export const revalidate = 3600

export const metadata = pageMetadata({
  title: 'About the Studio — Independent Silk Studio',
  description: 'An independent one-person studio offering Grade 6A mulberry silk ribbons, hand-torn edges, cut-to-order silk fabric by the metre, adornments and tools.',
  path: '/about',
})

function buildAboutJsonLd(lang = 'en', t = value => value) {
  const aboutPath = localPath('/about', lang)
  const homePath = localPath('/', lang)
  const name = lang === 'en' ? 'About the Studio — One Silk Ribbon' : `${aboutTitle[lang] || t('About the studio')} — One Silk Ribbon`
  const description = lang === 'en' ? metadata.description : (aboutDescription[lang] || metadata.description)
  return {
    '@context': 'https://schema.org',
    '@type': 'AboutPage',
    name,
    description,
    url: origin + aboutPath,
    inLanguage: lang === 'en' ? 'en-GB' : languageTag(lang),
    mainEntity: { '@id': `${origin}/#organization` },
    breadcrumb: breadcrumbList([
      { title: 'One Silk Ribbon', path: homePath },
      { title: lang === 'en' ? 'Our Story' : t('Our story'), path: aboutPath },
    ], origin),
  }
}

const IMAGE_KEYS = ['about_hero', 'about_main', 'about_craft', 'about_colour', 'about_wedding', 'about_gifting', 'about_making']

const STUDIO_LEDGER = [
  { label: 'The studio', value: 'Independent, run by one person' },
  { label: 'The material', value: '100% Grade 6A mulberry silk' },
  { label: 'The range', value: 'Ribbons, silk by the metre & tools' },
  { label: 'Every parcel', value: 'Checked, cut & packed by hand' },
]

const HOW_IT_WORKS = [
  {
    num: '01',
    title: 'Sourced from trusted silk mills',
    body: 'I partner with specialist weavers and dyers for 100% Grade 6A mulberry silk across different weights — from sheer 8–12 momme chiffon and organza to 16–30 momme crepe satin and twill.',
  },
  {
    num: '02',
    title: 'Hand-torn & finished in the studio',
    body: 'Our hand-frayed silk ribbons are torn by hand along the grain right here in the studio for a soft, organic edge, then wound neatly onto wooden spools ready to use.',
  },
  {
    num: '03',
    title: 'Cut, checked & packed by me',
    body: 'Silk fabric is cut to order by the metre, every length and shade is checked before dispatch, and when you send a question about width or matching colours, you’re writing directly to the person packing your parcel.',
  },
]

const STUDIO_SHELVES = [
  {
    title: 'Silk Ribbons',
    href: '/collections/silk-ribbons',
    body: 'Three distinct finishes: 2–13mm ultra-fine embroidery silk, hand-frayed crepe satin, and 10mm vintage crinkle on wooden spools.',
  },
  {
    title: 'Silk Fabric by the Metre',
    href: '/collections/silk-fabric',
    body: 'Cut-to-order Grade 6A mulberry silk across chiffon, crepe satin, crepe de chine, habotai, georgette, organza and twill.',
  },
  {
    title: 'Handcrafted Adornments',
    href: '/collections/handcrafted-adornments',
    body: 'Finished silk mini bows and ribbon-embroidered brooches made for clothing, heirlooms and keepsakes.',
  },
  {
    title: 'Studio Tools',
    href: '/collections/studio-tools',
    body: 'Turned wooden ribbon spools, adjustable beechwood embroidery hoops and tabletop stands.',
  },
]

const MADE_FOR = [
  {
    title: 'Weddings & floristry',
    body: 'Soft, hand-frayed silk tails for bridal bouquets, flat-lays, invitation suites and table settings.',
    cta: 'Explore hand-frayed ribbons',
    href: '/collections/hand-frayed-silk-ribbons',
    imgKey: 'about_wedding',
    alt: 'Hand-frayed mulberry silk ribbons styled for wedding bouquets and invitations',
  },
  {
    title: 'Gifting & keepsakes',
    body: 'Quiet finishing touches — silk bows, ribbons and small embroidered brooches that turn wrapping into part of the gift.',
    cta: 'Explore adornments',
    href: '/collections/handcrafted-adornments',
    imgKey: 'about_gifting',
    alt: 'Handcrafted silk ribbon bows and embroidered brooches for gift wrapping',
  },
  {
    title: 'Sewing, embroidery & dollmaking',
    body: '2mm–13mm embroidery silk, cut-to-order silk yardage and beechwood frames for makers working at every scale.',
    cta: 'Explore silk fabric',
    href: '/collections/silk-fabric',
    imgKey: 'about_making',
    alt: 'Mulberry silk fabric, embroidery ribbons and studio tools on a workbench',
  },
]

function PhotoFrame({ src, alt, sizes, priority = false, gradient = 'linear-gradient(160deg, #E8DDD0 0%, #C4A882 100%)' }) {
  if (!src) return <div className="osr-about-fallback" style={{ background: gradient }} />
  return (
    <Image
      src={src}
      alt={alt}
      fill
      loading={priority ? 'eager' : 'lazy'}
      fetchPriority={priority ? 'high' : undefined}
      sizes={sizes}
      className="osr-about-img"
    />
  )
}

export default async function About({ lang = 'en', t = value => value } = {}) {
  const { data: images } = await supabaseServer.from('site_images').select('key, url').in('key', IMAGE_KEYS)
  const imgMap = Object.fromEntries((images || []).map(i => [i.key, displayImageUrl(i.url)]))
  const hrefFor = path => localPath(path, lang)

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(buildAboutJsonLd(lang, t)) }} />
      <article className="osr-about">
        {/* EDITORIAL OPENING */}
        <section className="osr-about-hero">
          <div className="osr-container">
            <div className="osr-about-hero-grid">
              <div className="osr-about-hero-copy">
                <span className="osr-eyebrow"><T>About the studio</T></span>
                <h1 className="osr-about-h1">
                  <T>A small studio, and a growing library of pure silk.</T>
                </h1>
                <p className="osr-about-lead">
                  <T>One Silk Ribbon isn’t a large brand or a warehouse. It’s an independent studio run by one fellow maker — built around Grade 6A mulberry silk ribbons, cut-to-order silk fabric, and the quiet tools that sit beside them on a worktable.</T>
                </p>
                <div className="osr-about-actions">
                  <Link href={hrefFor('/collections')} className="osr-about-btn">
                    <T>Explore the collection</T>
                  </Link>
                  <Link href="/bespoke" className="osr-about-link">
                    <T>Bespoke &amp; trade enquiries</T> <span aria-hidden="true">→</span>
                  </Link>
                </div>
              </div>

              <figure className="osr-about-hero-figure">
                <div className="osr-about-media osr-about-media--portrait">
                  <PhotoFrame
                    src={imgMap.about_hero}
                    alt="Handmade Grade 6A mulberry silk ribbons rolled on wooden spools"
                    sizes="(max-width: 900px) 100vw, 46vw"
                    priority
                  />
                </div>
                <figcaption className="osr-about-caption">
                  <T>Mulberry silk ribbons wound on wooden spools — prepared and packed in small batches.</T>
                </figcaption>
              </figure>
            </div>

            <dl className="osr-about-ledger">
              {STUDIO_LEDGER.map(({ label, value }) => (
                <div key={label} className="osr-about-ledger-item">
                  <dt><T>{label}</T></dt>
                  <dd><T>{value}</T></dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        {/* WHERE IT BEGAN */}
        <section className="osr-about-band">
          <div className="osr-container">
            <Reveal className="osr-about-story">
              <div className="osr-about-media osr-about-media--portrait">
                <PhotoFrame
                  src={imgMap.about_main}
                  alt="Soft mulberry silk ribbon draped beside studio tools"
                  sizes="(max-width: 900px) 100vw, 44vw"
                />
              </div>

              <div className="osr-about-story-copy">
                <h2 className="osr-eyebrow"><T>Where it began</T></h2>
                <h3 className="osr-title osr-title--sm osr-about-subheading">
                  <T>It started on my own craft table — and kept growing from there.</T>
                </h3>
                <p>
                  <T>As a maker myself, One Silk Ribbon began with a very ordinary frustration: I couldn’t find pure silk ribbon with the softness, drape and muted shades I wanted for my own projects — everything felt too stiff, too synthetic, or overly glossy.</T>
                </p>
                <p>
                  <T>Once I began sourcing Grade 6A mulberry silk directly from specialist weavers and dyers I trust, the worktable grew naturally. When you actually make things — whether you’re tying a wedding bouquet, stitching silk embroidery, dressing a miniature doll or sewing a bias-cut garment — you rarely need just one ribbon. You need narrow 2mm silk alongside wider hand-torn edges, matching silk fabric by the metre, wooden spools to wind it on, and a proper hoop to work with.</T>
                </p>
                <p>
                  <T>Instead of staying a single-product shop, I gathered all of it under one roof so other makers wouldn’t have to hunt across five different stores. Everything listed here is something I’ve handled, tested and would happily use at my own table.</T>
                </p>
                <p className="osr-about-signoff">— One Silk Ribbon Studio</p>
              </div>
            </Reveal>
          </div>
        </section>

        {/* HOW THE STUDIO WORKS */}
        <section className="osr-about-band osr-about-band--tinted">
          <div className="osr-container">
            <Reveal className="osr-about-section-head">
              <h2 className="osr-title osr-title--sm"><T>How the studio works</T></h2>
              <p><T>No factory hype — just careful sourcing, hand finishing and honest preparation.</T></p>
            </Reveal>

            <div className="osr-about-craft-grid">
              {HOW_IT_WORKS.map(({ num, title, body }, index) => (
                <Reveal key={num} className="osr-about-craft-item" delay={index * 70}>
                  <span className="osr-about-num" aria-hidden="true">{num}</span>
                  <h3><T>{title}</T></h3>
                  <p><T>{body}</T></p>
                </Reveal>
              ))}
            </div>

            {imgMap.about_craft && (
              <Reveal className="osr-about-wide-wrap">
                <div className="osr-about-media osr-about-media--wide">
                  <PhotoFrame
                    src={imgMap.about_craft}
                    alt="Hand-torn mulberry silk ribbon edge detail showing natural frayed texture"
                    sizes="(max-width: 1440px) 100vw, 1304px"
                  />
                </div>
              </Reveal>
            )}
          </div>
        </section>

        {/* A WORLD OF COLOUR */}
        <section className="osr-about-band">
          <div className="osr-container">
            <Reveal className="osr-about-colour">
              <div className="osr-about-colour-copy">
                <h2 className="osr-eyebrow"><T>A World of Colour</T></h2>
                <h3 className="osr-title osr-title--sm osr-about-subheading">
                  <T>Real light, honest shades, and room to compare.</T>
                </h3>
                <p>
                  <T>Silk shifts subtly from morning daylight to warm evening light. Rather than offering only a handful of safe neutrals, I stock a wide palette — from quiet ivory, sage and antique rose to deep burgundy and espresso — and write practical shade notes on product pages to help you judge undertones before you order.</T>
                </p>
                <div className="osr-about-inline-links">
                  <Link href={hrefFor('/collections/silk-ribbons')} className="osr-about-link osr-about-link--accent">
                    <T>Explore all ribbons</T> <span aria-hidden="true">→</span>
                  </Link>
                  <Link href={hrefFor('/collections/silk-fabric')} className="osr-about-link">
                    <T>Browse silk fabric</T> <span aria-hidden="true">→</span>
                  </Link>
                </div>
              </div>

              <div className="osr-about-media osr-about-media--landscape">
                <PhotoFrame
                  src={imgMap.about_colour}
                  alt="Curated palette of dyed mulberry silk ribbons in soft neutrals and deep tones"
                  sizes="(max-width: 900px) 100vw, 48vw"
                  gradient="linear-gradient(135deg, #E8B4B8 0%, #C4A882 25%, #8B9A7A 50%, #A89BC4 75%, #D4C4A8 100%)"
                />
              </div>
            </Reveal>
          </div>
        </section>

        {/* WHAT LIVES IN THE STUDIO */}
        <section className="osr-about-band osr-about-band--tinted">
          <div className="osr-container">
            <Reveal className="osr-about-section-head">
              <h2 className="osr-title osr-title--sm"><T>What lives in the studio</T></h2>
              <p><T>Four connected shelves, all built around the same mulberry silk.</T></p>
            </Reveal>

            <div className="osr-about-shelves">
              {STUDIO_SHELVES.map(({ title, href, body }, index) => (
                <Reveal key={href} delay={index * 60}>
                  <Link href={hrefFor(href)} className="osr-about-shelf">
                    <div className="osr-about-shelf-top">
                      <h3><T>{title}</T></h3>
                      <span className="osr-about-arrow" aria-hidden="true">→</span>
                    </div>
                    <p><T>{body}</T></p>
                  </Link>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        {/* WHERE THESE MATERIALS END UP */}
        <section className="osr-about-band">
          <div className="osr-container">
            <Reveal className="osr-about-section-head osr-about-section-head--center">
              <h2 className="osr-title osr-title--sm"><T>Where these materials end up</T></h2>
            </Reveal>

            <div className="osr-about-uses-grid">
              {MADE_FOR.map(({ title, body, cta, href, imgKey, alt }, index) => (
                <Reveal key={title} delay={index * 70}>
                  <Link href={hrefFor(href)} className="osr-about-use-card">
                    <div className="osr-about-media osr-about-media--card">
                      <PhotoFrame
                        src={imgMap[imgKey]}
                        alt={alt}
                        sizes="(max-width: 900px) 100vw, 31vw"
                      />
                    </div>
                    <div className="osr-about-use-body">
                      <h3><T>{title}</T></h3>
                      <p><T>{body}</T></p>
                      <span className="osr-about-use-cta">
                        <T>{cta}</T> <span className="osr-about-arrow" aria-hidden="true">→</span>
                      </span>
                    </div>
                  </Link>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        {/* CLOSING INVITATION */}
        <section className="osr-about-closing-wrap">
          <div className="osr-container">
            <Reveal className="osr-about-closing">
              <h2 className="osr-title osr-title--sm">
                <T>Need a second opinion on a shade, width or larger order?</T>
              </h2>
              <p className="osr-about-closing-copy">
                <T>Because it’s just me running the studio, you’re always welcome to write with a photo of your flowers, fabric or paper — whether you need one spool or custom quantities for a wedding or studio project.</T>
              </p>
              <div className="osr-about-actions osr-about-actions--center">
                <Link href={hrefFor('/collections')} className="osr-about-btn">
                  <T>Explore the collection</T>
                </Link>
                <Link href="/bespoke" className="osr-about-btn osr-about-btn--outline">
                  <T>Bespoke &amp; trade enquiries</T>
                </Link>
              </div>
              <nav className="osr-about-guides" aria-label="Studio guides">
                <Link href="/ribbon-guide"><T>Ribbon width &amp; length guide</T></Link>
                <Link href="/care-guide"><T>Silk care guide</T></Link>
                <Link href="/contact"><T>Contact the studio</T></Link>
              </nav>
            </Reveal>
          </div>
        </section>
      </article>
    </>
  )
}
