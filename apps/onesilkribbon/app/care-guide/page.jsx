import Link from 'next/link'
import { pageMetadata } from '@/lib/page-metadata'
import { breadcrumbList, safeJsonLd } from '@/lib/safe-json-ld'

export const metadata = pageMetadata({
  title: 'Silk Ribbon & Silk Fabric Care Guide',
  description: 'How to wash, dry, iron and store mulberry silk ribbons and silk fabric by the metre — including dry-clean-only blends, crinkle silk and hand-frayed edges.',
  path: '/care-guide',
})

const sections = [
  {
    title: 'Washing',
    steps: [
      { heading: 'Hand wash only', body: 'Fill a clean basin with cool water (under 30°C) and a small amount of gentle detergent — ideally one formulated for delicates or silk. Never use biological detergents or bleach.' },
      { heading: 'Submerge gently', body: 'Place the ribbon in the water and swirl softly. Do not scrub, wring, or twist. Allow to soak for no more than 5 minutes.' },
      { heading: 'Rinse carefully', body: 'Rinse under cool running water until the water runs clear. Support the full length of the ribbon — do not let it hang under its own weight while wet.' },
    ],
  },
  {
    title: 'Drying',
    steps: [
      { heading: 'Do not wring', body: 'Gently press the ribbon between two clean towels to remove excess water. Never wring or twist.' },
      { heading: 'Lay flat to dry', body: 'Lay the ribbon flat on a clean dry towel, away from direct sunlight and heat sources. Sunlight can fade natural dyes over time.' },
      { heading: 'Reshape while damp', body: 'While still slightly damp, gently smooth the ribbon flat with your fingers to maintain its shape.' },
    ],
  },
  {
    title: 'Ironing',
    steps: [
      { heading: 'Use a low silk setting', body: 'Set your iron to the lowest temperature (silk or delicate setting). High heat will damage the fibres and flatten the natural sheen.' },
      { heading: 'Always use a pressing cloth', body: 'Place a clean cotton cloth between the iron and the ribbon. Never iron silk directly — it can cause irreversible shine marks or scorching.' },
      { heading: 'Iron on the reverse', body: 'Where possible, iron on the matte reverse side of the ribbon to protect the lustrous front surface.' },
      { heading: 'Do not iron vintage crinkle silk', body: 'Skip ironing for our 10mm vintage crinkle silk ribbons — pressing will flatten the intentional crinkled texture. Smooth gently by hand while damp instead.' },
      { heading: 'Trimming hand-frayed edges', body: 'Hand-frayed ribbons naturally shed occasional loose threads along the torn edge, especially after washing. Trim any stray threads cleanly with sharp fabric scissors rather than pulling them.' },
    ],
  },
  {
    title: 'Storage',
    steps: [
      { heading: 'Roll, don\'t fold', body: 'Store ribbons rolled around a spool or tube rather than folded, to prevent permanent crease lines in the silk.' },
      { heading: 'Keep away from light and moisture', body: 'Store in a cool, dry place away from direct sunlight and humidity. A linen bag or acid-free tissue works well for long-term storage.' },
      { heading: 'Avoid contact with chemicals', body: 'Keep ribbons away from perfume, hairspray, and household chemicals, which can permanently stain or degrade silk fibres.' },
    ],
  },
  {
    title: 'Silk Fabric by the Metre',
    steps: [
      { heading: 'Check each cloth’s care note first', body: 'Many of our cut-to-order cloths — including heavier crepe satin, jacquard, stretch silk-elastane and silk-wool blends — are marked for professional dry cleaning to preserve drape, finish and colour depth.' },
      { heading: 'Pre-shrinking washable pure silk', body: 'If you plan to hand-wash a finished garment made from 100% mulberry silk (such as habotai or crepe de Chine), test a small swatch first and allow 5–8% extra yardage for natural shrinkage before cutting your pattern.' },
      { heading: 'Pressing before and during sewing', body: 'Always press silk fabric on the matte reverse side at a low silk setting using a clean cotton pressing cloth. Avoid steam bursts that can leave water spots on unwashed silk.' },
    ],
  },
]

const careGuideJsonLd = {
  '@context': 'https://schema.org',
  '@type': 'HowTo',
  name: 'How to care for silk ribbon',
  description: metadata.description,
  url: 'https://onesilkribbon.com/care-guide',
  inLanguage: 'en-GB',
  step: sections.map(({ title, steps }) => ({
    '@type': 'HowToSection',
    name: title,
    itemListElement: steps.map(({ heading, body }) => ({
      '@type': 'HowToStep',
      name: heading,
      text: body,
    })),
  })),
}

const careGuideBreadcrumb = {
  '@context': 'https://schema.org',
  ...breadcrumbList([
    { title: 'One Silk Ribbon', path: '/' },
    { title: 'Silk Care Guide', path: '/care-guide' },
  ], 'https://onesilkribbon.com'),
}

export default function CareGuide() {
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd([careGuideJsonLd, careGuideBreadcrumb]) }} />
      <div style={{ paddingTop: 68, background: 'var(--cream)', minHeight: '100vh' }}>

        {/* Header */}
        <div style={{ borderBottom: '1px solid var(--sand)', padding: '80px 60px 72px', maxWidth: 1360, margin: '0 auto' }} className="care-header-pad">
          <p style={{ fontSize: 10, letterSpacing: '.38em', textTransform: 'uppercase', color: 'var(--osr-gold)', marginBottom: 16 }}>Care</p>
          <h1 className="care-h1" style={{ fontFamily: 'var(--font-display)', fontSize: 56, fontWeight: 300, lineHeight: 1.08, color: 'var(--ink)', maxWidth: 620 }}>
            How to care for{' '}<br /><em>your silk ribbon &amp; fabric.</em>
          </h1>
        </div>

        {/* Intro */}
        <div style={{ maxWidth: 780, margin: '0 auto', padding: '56px 60px 0' }} className="care-pad">
          <p style={{ fontSize: 15, fontWeight: 400, lineHeight: 2.2, color: 'var(--osr-muted)', marginBottom: 16 }}>
            Mulberry silk is a natural protein fibre — lustrous, strong, and responsive to how it is handled. With a little care, your silk will keep its sheen and softness for years. The core washing, drying and storage steps below apply to our silk ribbons, followed by dedicated guidance for cut-to-order silk fabric by the metre.
          </p>
          <p style={{ fontSize: 15, fontWeight: 400, lineHeight: 2.2, color: 'var(--osr-muted)' }}>
            For our wooden spools and handcrafted brooches (as well as beechwood embroidery frames), store dry away from sunlight, wipe gently with a soft cloth and avoid soaking or ironing.
          </p>
        </div>

        {/* Sections */}
        <div style={{ maxWidth: 780, margin: '0 auto', padding: '64px 60px 120px' }} className="care-pad">
          {sections.map(({ title, steps }) => (
            <div key={title} style={{ marginBottom: 64 }}>
              <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 28, fontWeight: 300, color: 'var(--ink)', marginBottom: 32, paddingBottom: 20, borderBottom: '1px solid var(--sand)' }}>{title}</h2>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 28 }}>
                {steps.map(({ heading, body }, i) => (
                  <div key={i} style={{ display: 'grid', gridTemplateColumns: '28px 1fr', gap: 20, alignItems: 'start' }}>
                    <span style={{ fontFamily: 'var(--font-display)', fontSize: 16, color: 'var(--osr-gold)', paddingTop: 2 }}>{i + 1}</span>
                    <div>
                      <h3 style={{ fontFamily: 'var(--font-body)', fontSize: 14, fontWeight: 500, color: 'var(--ink)', margin: '0 0 6px', letterSpacing: '.03em' }}>{heading}</h3>
                      <p style={{ fontSize: 15, fontWeight: 400, lineHeight: 2.1, color: 'var(--osr-muted)' }}>{body}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}

          {/* Quick reference box */}
          <div style={{ background: 'var(--sand)', padding: '36px 40px', borderTop: '2px solid var(--warm)' }} className="care-quick">
            <p style={{ fontSize: 10, letterSpacing: '.28em', textTransform: 'uppercase', color: 'var(--osr-gold)', marginBottom: 20 }}>Quick Reference</p>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px 32px' }} className="care-quick-grid">
              {[
                ['Wash', 'Cool hand wash only'],
                ['Detergent', 'Gentle / silk-specific'],
                ['Dry', 'Flat, away from sunlight'],
                ['Iron', 'Low heat, pressing cloth'],
                ['Store', 'Rolled, cool and dry'],
                ['Avoid', 'Bleach, heat, perfume'],
              ].map(([k, v]) => (
                <div key={k} style={{ display: 'flex', gap: 12, padding: '10px 0', borderBottom: '1px solid var(--warm)', fontSize: 12 }} className="care-quick-row">
                  <span style={{ color: 'var(--osr-muted)', minWidth: 60, fontSize: 10, letterSpacing: '.1em', textTransform: 'uppercase', paddingTop: 2 }} className="care-quick-label">{k}</span>
                  <span style={{ color: 'var(--ink)' }} className="care-quick-value">{v}</span>
                </div>
              ))}
            </div>
          </div>

          <nav className="ribbon-guide-links" aria-label="Related guides and collections" style={{ marginTop: 48 }}>
            <Link href="/collections/silk-ribbons">Shop mulberry silk ribbons</Link>
            <Link href="/collections/silk-fabric">Shop silk fabric by the metre</Link>
            <Link href="/ribbon-guide">Ribbon width &amp; length guide</Link>
            <Link href="/collections/handcrafted-adornments">Handcrafted bows &amp; brooches</Link>
            <Link href="/collections/studio-tools">Wooden spools &amp; embroidery frames</Link>
            <Link href="/faq">Ordering &amp; care FAQ</Link>
            <Link href="/shipping-returns">Delivery &amp; returns</Link>
          </nav>
        </div>

      </div>


    </>
  )
}
