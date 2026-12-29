import { pageMetadata } from '@/lib/page-metadata'
import { breadcrumbList, safeJsonLd } from '@/lib/safe-json-ld'
import Link from 'next/link'
import Image from 'next/image'
import { supabaseAdmin as supabaseServer } from '@osr/core/lib/supabase'
import { displayImageUrl } from '@/lib/display-image'

export const revalidate = 3600

export const metadata = pageMetadata({
  title: 'Our Story — Mulberry Silk Ribbon & Fabric Studio',
  description: 'One Silk Ribbon brings together Grade 6A mulberry silk ribbons, cut-to-order silk fabric by the metre, handmade adornments and studio tools crafted with care.',
  path: '/about',
})

const aboutJsonLd = {
  '@context': 'https://schema.org',
  '@type': 'AboutPage',
  name: 'Our Story — One Silk Ribbon',
  description: metadata.description,
  url: 'https://onesilkribbon.com/about',
  inLanguage: 'en-GB',
  mainEntity: { '@id': 'https://onesilkribbon.com/#organization' },
  breadcrumb: breadcrumbList([
    { title: 'One Silk Ribbon', path: '/' },
    { title: 'Our Story', path: '/about' },
  ], 'https://onesilkribbon.com'),
}

const IMAGE_KEYS = ['about_hero', 'about_main', 'about_craft', 'about_colour', 'about_wedding', 'about_gifting', 'about_making']

const MADE_FOR = [
  {
    title: 'Weddings',
    body: 'For bouquets, invitations, table settings and the details that make a celebration feel personal.',
    cta: 'Explore Hand-Frayed Silk Ribbons',
    href: '/collections/hand-frayed-silk-ribbons',
    imgKey: 'about_wedding',
    alt: 'Hand-frayed mulberry silk ribbons styled for wedding bouquets and invitations',
  },
  {
    title: 'Gifting',
    body: 'For the moment before a gift is opened — when the wrapping becomes part of the experience.',
    cta: 'Explore Handcrafted Adornments',
    href: '/collections/handcrafted-adornments',
    imgKey: 'about_gifting',
    alt: 'Handcrafted silk ribbon bows and embroidered brooches for gift wrapping',
  },
  {
    title: 'Making',
    body: 'For dressmakers, embroiderers and artists — from 2mm silk embroidery ribbon to cut-to-order silk fabric by the metre and beechwood studio tools.',
    cta: 'Explore Silk Fabric by the Metre',
    href: '/collections/silk-fabric',
    imgKey: 'about_making',
    alt: 'Mulberry silk fabric, embroidery ribbons and studio tools on a workbench',
  },
]

export default async function About() {
  const { data: images } = await supabaseServer.from('site_images').select('key, url').in('key', IMAGE_KEYS)
  const imgMap = Object.fromEntries((images || []).map(i => [i.key, displayImageUrl(i.url)]))

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(aboutJsonLd) }} />
      <div style={{ background: 'var(--cream)' }}>

        {/* HERO */}
        <div style={{ position: 'relative', paddingTop: 68, height: '72vh', minHeight: 440, overflow: 'hidden' }}>
          {imgMap.about_hero ? (
            <Image src={imgMap.about_hero} alt="Handmade Grade 6A mulberry silk ribbons rolled on wooden spools" fill loading="eager" fetchPriority="high" sizes="100vw" style={{ objectFit: 'cover' }} />
          ) : (
            <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(160deg, #E8DDD0 0%, #C4A882 100%)' }} />
          )}
          <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(180deg, rgba(28,23,20,0.15) 0%, rgba(28,23,20,0.55) 100%)' }} />
          <div style={{ position: 'relative', height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', padding: '0 24px' }}>
            <h1 className="about-h1" style={{ fontFamily: 'var(--font-display)', fontSize: 52, fontWeight: 300, lineHeight: 1.15, color: '#fff', maxWidth: 680, marginBottom: 20 }}>
              Made for the beautiful details.
            </h1>
            <p style={{ fontSize: 15, lineHeight: 1.8, color: 'rgba(255,255,255,0.85)', maxWidth: 520, marginBottom: 36 }}>
              Grade 6A mulberry silk ribbons, cut-to-order silk fabric by the metre, handmade adornments and studio tools for the moments worth making special.
            </p>
            <Link href="/collections" className="about-cta" style={{
              display: 'inline-block', padding: '16px 40px', background: 'var(--osr-gold)', color: '#fff',
              fontSize: 10, letterSpacing: '.28em', textTransform: 'uppercase', textDecoration: 'none',
            }}>Explore the Collection</Link>
          </div>
        </div>

        {/* WHERE IT BEGAN */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', maxWidth: 1360, margin: '0 auto', padding: '0 60px' }} className="about-grid">
          <div style={{ padding: '96px 80px 96px 0', borderRight: '1px solid var(--sand)' }}>
            <h2 style={{ fontFamily: 'var(--font-body)', fontSize: 9, fontWeight: 400, letterSpacing: '.32em', textTransform: 'uppercase', color: 'var(--osr-gold)', marginBottom: 16 }}>Where it began</h2>
            <p style={{ fontSize: 15, fontWeight: 400, lineHeight: 2.2, color: 'var(--osr-muted)', marginBottom: 18 }}>
              One Silk Ribbon began with a simple frustration: I couldn&rsquo;t find a ribbon that felt truly beautiful.
            </p>
            <p style={{ fontSize: 15, fontWeight: 400, lineHeight: 2.2, color: 'var(--osr-muted)', marginBottom: 18 }}>
              I wanted something with softness, texture and character — something that felt as considered as the gift, bouquet or handmade piece it was meant to become part of. So I began with a simple idea: start with beautiful materials, and pay attention to the details.
            </p>
            <p style={{ fontSize: 15, fontWeight: 400, lineHeight: 2.2, color: 'var(--osr-muted)' }}>
              Today, One Silk Ribbon brings together three silk ribbon houses — ultra-fine 2–13mm embroidery silk, hand-frayed crepe satin and 10mm vintage crinkle — alongside a curated library of silk fabric cut to order by the metre, handcrafted adornments and studio tools. From a wedding bouquet to a bias-cut dress or miniature embroidery, every piece is chosen to be touched, worked and remembered.
            </p>
          </div>
          <div style={{ padding: '96px 0 96px 80px' }}>
            <div style={{ aspectRatio: '4/5', overflow: 'hidden', background: 'var(--sand)', position: 'relative' }}>
              {imgMap.about_main
                ? <Image src={imgMap.about_main} alt="Soft mulberry silk ribbon draped beside studio tools" fill loading="lazy" sizes="(max-width: 900px) 100vw, 50vw" style={{ objectFit: 'cover' }} />
                : <div style={{ width: '100%', height: '100%', background: 'linear-gradient(160deg, #E8DDD0 0%, #C4A882 100%)' }} />}
            </div>
          </div>
        </div>

        {/* BRAND STATEMENT */}
        <div className="about-section" style={{ background: 'var(--sand)', borderTop: '1px solid var(--warm)', borderBottom: '1px solid var(--warm)', padding: '72px 60px', textAlign: 'center' }}>
          <p style={{ fontFamily: 'var(--font-display)', fontSize: 28, fontWeight: 300, fontStyle: 'italic', color: 'var(--ink)', maxWidth: 700, margin: '0 auto', lineHeight: 1.5 }}>
            &ldquo;The ribbon is never just an afterthought. It is the first thing you feel.&rdquo;
          </p>
        </div>

        {/* FROM MATERIAL TO DETAIL */}
        <div className="about-section" style={{ maxWidth: 1360, margin: '0 auto', padding: '96px 60px 0' }}>
          <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 32, fontWeight: 300, color: 'var(--ink)', marginBottom: 56, textAlign: 'center' }}>From material to detail</h2>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 48, marginBottom: imgMap.about_craft ? 72 : 0 }} className="values-grid">
            {[
              { title: 'The Material', head: 'Beautiful materials come first.', body: 'We work with carefully selected materials, including 100% Grade 6A mulberry silk, chosen for its softness, natural lustre and distinctive feel.' },
              { title: 'The Making',   head: 'Made with care.', body: 'Our hand-frayed silk ribbons are torn along the grain of the fabric, creating a naturally textured edge with the subtle irregularity that comes from being made by hand.' },
              { title: 'The Detail',   head: 'Small details matter.', body: 'Every piece is prepared with attention to the details that are easy to overlook — the texture, the edge, the colour and the way it feels in your hands.' },
            ].map(({ title, head, body }) => (
              <div key={title} style={{ paddingTop: 32, borderTop: '1px solid var(--sand)' }}>
                <h3 style={{ fontFamily: 'var(--font-body)', fontSize: 9, fontWeight: 400, letterSpacing: '.32em', textTransform: 'uppercase', color: 'var(--osr-gold)', marginBottom: 16 }}>{title}</h3>
                <p style={{ fontFamily: 'var(--font-display)', fontSize: 18, fontWeight: 300, color: 'var(--ink)', marginBottom: 12, lineHeight: 1.4 }}>{head}</p>
                <p style={{ fontSize: 15, fontWeight: 400, lineHeight: 2.1, color: 'var(--osr-muted)' }}>{body}</p>
              </div>
            ))}
          </div>
          {imgMap.about_craft && (
            <div style={{ aspectRatio: '21/9', overflow: 'hidden', borderRadius: 2, position: 'relative' }}>
              <Image src={imgMap.about_craft} alt="Hand-torn mulberry silk ribbon edge detail showing natural frayed texture" fill loading="lazy" sizes="(max-width: 1360px) 100vw, 1360px" style={{ objectFit: 'cover' }} />
            </div>
          )}
        </div>

        {/* A WORLD OF COLOUR */}
        <div style={{ maxWidth: 1360, margin: '0 auto', padding: '96px 60px', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 80, alignItems: 'center' }} className="colour-grid">
          <div style={{ order: imgMap.about_colour ? 0 : 1 }}>
            <h2 style={{ fontFamily: 'var(--font-body)', fontSize: 9, fontWeight: 400, letterSpacing: '.32em', textTransform: 'uppercase', color: 'var(--osr-gold)', marginBottom: 16 }}>A World of Colour</h2>
            <h3 style={{ fontFamily: 'var(--font-display)', fontSize: 26, fontWeight: 300, color: 'var(--ink)', marginBottom: 20, lineHeight: 1.35 }}>
              Colour is one of the ways we tell stories.
            </h3>
            <p style={{ fontSize: 15, fontWeight: 400, lineHeight: 2.2, color: 'var(--osr-muted)', marginBottom: 28 }}>
              From quiet neutrals and soft, faded tones to deeper, more expressive shades, our collections offer colour for many kinds of making. Explore the available shades on each product page and choose the combination that suits your project.
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '14px 28px' }}>
              <Link href="/collections/silk-ribbons" style={{ fontSize: 10, letterSpacing: '.2em', textTransform: 'uppercase', color: 'var(--osr-gold)', textDecoration: 'none' }}>
                Explore All Ribbons →
              </Link>
              <Link href="/collections/silk-fabric" style={{ fontSize: 10, letterSpacing: '.2em', textTransform: 'uppercase', color: 'var(--ink)', textDecoration: 'none' }}>
                Browse Silk Fabric →
              </Link>
            </div>
          </div>
          <div style={{ aspectRatio: '5/4', overflow: 'hidden', background: 'var(--sand)', position: 'relative' }}>
            {imgMap.about_colour
              ? <Image src={imgMap.about_colour} alt="Curated palette of dyed mulberry silk ribbons in soft neutrals and deep tones" fill loading="lazy" sizes="(max-width: 900px) 100vw, 50vw" style={{ objectFit: 'cover' }} />
              : <div style={{ width: '100%', height: '100%', background: 'linear-gradient(135deg, #E8B4B8 0%, #C4A882 25%, #8B9A7A 50%, #A89BC4 75%, #D4C4A8 100%)' }} />}
          </div>
        </div>

        {/* MADE FOR THE MOMENTS */}
        <div className="about-section" style={{ background: 'var(--sand)', borderTop: '1px solid var(--warm)', borderBottom: '1px solid var(--warm)', padding: '96px 60px' }}>
          <div style={{ maxWidth: 1360, margin: '0 auto' }}>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 32, fontWeight: 300, color: 'var(--ink)', marginBottom: 56, textAlign: 'center' }}>Made for the moments in between</h2>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 32 }} className="made-for-grid">
              {MADE_FOR.map(({ title, body, cta, href, imgKey, alt }) => (
                <Link key={title} href={href} style={{ display: 'block', textDecoration: 'none', background: 'var(--cream)' }}>
                  <div style={{ aspectRatio: '4/3', overflow: 'hidden', background: 'var(--sand)', position: 'relative' }}>
                    {imgMap[imgKey]
                      ? <Image src={imgMap[imgKey]} alt={alt} fill loading="lazy" sizes="(max-width: 900px) 100vw, 33vw" style={{ objectFit: 'cover' }} />
                      : <div style={{ width: '100%', height: '100%', background: 'linear-gradient(160deg, #E8DDD0 0%, #C4A882 100%)' }} />}
                  </div>
                  <div style={{ padding: '28px 28px 32px' }}>
                    <h3 style={{ fontFamily: 'var(--font-display)', fontSize: 20, fontWeight: 300, color: 'var(--ink)', marginBottom: 12 }}>{title}</h3>
                    <p style={{ fontSize: 15, fontWeight: 400, lineHeight: 2, color: 'var(--osr-muted)', marginBottom: 18 }}>{body}</p>
                    <span style={{ fontSize: 10, letterSpacing: '.2em', textTransform: 'uppercase', color: 'var(--osr-gold)' }}>{cta} →</span>
                  </div>
                </Link>
              ))}
            </div>
          </div>
        </div>

        {/* WHAT WE BELIEVE */}
        <div className="about-section" style={{ maxWidth: 1360, margin: '0 auto', padding: '96px 60px' }}>
          <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 32, fontWeight: 300, color: 'var(--ink)', marginBottom: 56, textAlign: 'center' }}>What we believe</h2>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 48 }} className="values-grid">
            {[
              { title: 'Made slowly',      body: 'Some things are better when they are not rushed. We believe in taking the time to notice the details — the texture of silk, the edge of a ribbon, the way a colour changes in different light.' },
              { title: 'Chosen carefully', body: 'We choose materials for how they feel as much as how they look. From silk ribbons to the objects and tools we bring into the studio, everything has a reason for being here.' },
              { title: 'Meant to be used', body: 'Beautiful things should not simply sit on a shelf. Our ribbons are made to be tied, wrapped, gathered, sewn, worn and made part of something else.' },
            ].map(({ title, body }) => (
              <div key={title} style={{ paddingTop: 32, borderTop: '1px solid var(--sand)' }}>
                <h3 style={{ fontFamily: 'var(--font-display)', fontSize: 18, fontWeight: 300, color: 'var(--ink)', marginBottom: 16, lineHeight: 1.4 }}>{title}.</h3>
                <p style={{ fontSize: 15, fontWeight: 400, lineHeight: 2.1, color: 'var(--osr-muted)' }}>{body}</p>
              </div>
            ))}
          </div>
        </div>

        {/* CLOSING CTA */}
        <div className="about-section" style={{ borderTop: '1px solid var(--sand)', padding: '100px 60px', textAlign: 'center' }}>
          <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 32, fontWeight: 300, color: 'var(--ink)', maxWidth: 560, margin: '0 auto 32px', lineHeight: 1.3 }}>
            Find something beautiful to make with.
          </h2>
          <p style={{ fontSize: 15, fontWeight: 400, lineHeight: 2.1, color: 'var(--osr-muted)', maxWidth: 480, margin: '0 auto 36px' }}>
            Whether you&rsquo;re wrapping a gift, styling a bouquet or beginning something entirely your own, we hope you&rsquo;ll find a material that feels right.
          </p>
          <Link href="/collections" className="about-cta" style={{
            display: 'inline-block', padding: '16px 40px', background: 'var(--osr-gold)', color: '#fff',
            fontSize: 10, letterSpacing: '.28em', textTransform: 'uppercase', textDecoration: 'none',
          }}>Explore the Collection</Link>
        </div>
      </div>


    </>
  )
}
