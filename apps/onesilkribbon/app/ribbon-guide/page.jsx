import { pageMetadata } from '@/lib/page-metadata'
import { breadcrumbList, safeJsonLd } from '@/lib/safe-json-ld'
import RibbonCalculator from '@/components/RibbonCalculator'
import Link from 'next/link'

export const metadata = pageMetadata({
  title: 'Silk Ribbon Guide: Width, Length & Yards',
  description: 'Choose mulberry silk ribbon for wedding bouquets, invitations & embroidery. Compare widths (mm & inches), frayed vs fine edges & calculate yards or metres.',
  path: '/ribbon-guide',
})

const choices = [
  { title: 'Embroidery and miniature clothing', href: '/collections/fine-silk-ribbons', label: 'Browse mulberry silk embroidery ribbon by colour',
    text: 'For a small motif, narrow trim or a bow on miniature clothing, start by measuring the area you want to cover. Our fine mulberry silk ribbon comes in 2mm–13mm widths on 10m spools. Compare the selected width with your project rather than judging scale from a close-up photograph.' },
  { title: 'Bouquets, invitations and wrapping', href: '/collections/hand-frayed-silk-ribbons', label: 'Hand-frayed silk ribbon',
    text: 'A hand-frayed edge gives a softly textured outline. When choosing for a bouquet, consider the width of the handle, the size of the arrangement and how long the ribbon tails should hang. For stationery, make a sample around the complete paper stack, including any envelope or finishing details.' },
  { title: 'Textured bows and decorative details', href: '/collections/vintage-inspired-ribbons', label: 'Vintage-inspired ribbon',
    text: 'If you want a crinkled finish, compare the 10mm crinkle silk ribbon with the flatter styles in the other collections. Look at the product photographs and selected colour together. Texture changes the appearance of a bow, so test the shape before cutting several lengths.' },
]

const ribbonGuideJsonLd = {
  '@context': 'https://schema.org',
  '@type': 'Article',
  headline: 'How to choose silk ribbon',
  description: metadata.description,
  url: 'https://onesilkribbon.com/ribbon-guide',
  image: ['https://onesilkribbon.com/og-image.jpg'],
  datePublished: '2026-10-01',
  dateModified: '2026-12-18',
  inLanguage: 'en-GB',
  author: { '@id': 'https://onesilkribbon.com/#organization', '@type': 'Organization', name: 'One Silk Ribbon', url: 'https://onesilkribbon.com' },
  publisher: {
    '@id': 'https://onesilkribbon.com/#organization',
    '@type': 'Organization',
    name: 'One Silk Ribbon',
    url: 'https://onesilkribbon.com',
    logo: { '@type': 'ImageObject', url: 'https://onesilkribbon.com/images/logo.png' },
  },
  mainEntityOfPage: {
    '@type': 'WebPage',
    '@id': 'https://onesilkribbon.com/ribbon-guide',
    breadcrumb: breadcrumbList([
      { title: 'One Silk Ribbon', path: '/' },
      { title: 'Ribbon Guide', path: '/ribbon-guide' },
    ], 'https://onesilkribbon.com'),
  },
}

export default function RibbonGuide() {
  return (
    <article className="ribbon-guide-page">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(ribbonGuideJsonLd) }} />
      <header>
        <p className="eyebrow" style={{ color: 'var(--osr-gold)' }}>A practical starting point</p>
        <h1>How to choose <em>silk ribbon</em></h1>
        <p>Start with what you are making. Width, edge finish and the length used in one sample are more useful than choosing by colour alone. Use this guide to narrow the options, then check the exact specifications on the product page.</p>
      </header>

      <section aria-labelledby="guide-project">
        <h2 id="guide-project">1. Match the ribbon to the project</h2>
        <div className="ribbon-guide-choices">
          {choices.map(choice => (
            <section key={choice.href}>
              <h3>{choice.title}</h3>
              <p>{choice.text}</p>
              <Link href={choice.href}>{choice.label} →</Link>
            </section>
          ))}
        </div>
      </section>

      <section aria-labelledby="guide-length">
        <h2 id="guide-length">2. Measure a complete sample</h2>
        <p>There is no single ribbon length that suits every bouquet or invitation. Tie one bow or finish one piece in the way you intend to use it, then untie it and measure the ribbon. Include the knot, wrap and tails. For embroidery, measure the length used for one finished motif.</p>
        <p>Multiply that measurement by the number of pieces you are making, then allow extra for test pieces, trimming and mistakes. For example, a sample using 0.4m for each of 25 invitations needs 10m before any allowance. This is a calculation example, not a recommended length for every invitation.</p>
        <p>Check the length listed for the selected product option. Width and length are different measurements: a 10mm-wide ribbon is not necessarily supplied in a 10m length. Note also that our fine silk embroidery ribbons are supplied on 10m spools (approx. 10.9 yards), whereas hand-frayed silk ribbons are hand-torn across the 114 cm (~45 in / 1.25 yd) or 140 cm (~55 in / 1.53 yd) silk width in 16–30 momme weights (with natural selvedges at both ends, so the usable length is approximately 2 cm less — around 112 cm or 138 cm) and wound on a vintage wooden spool.</p>
        <RibbonCalculator />
      </section>

      <section aria-labelledby="guide-colour">
        <h2 id="guide-colour">3. Compare colour with your materials</h2>
        <p>Look at the ribbon alongside your flowers, paper or fabric in the lighting where the finished piece will be used. A colour name is a starting point; screen settings and lighting can change its appearance. If colour matching is important, contact us about your project before placing a larger order.</p>
      </section>

      <section aria-labelledby="guide-check">
        <h2 id="guide-check">4. Check the selected option before ordering</h2>
        <ul>
          <li>Confirm the colour, width, length and quantity shown on the product page.</li>
          <li>Read the description for the material and finish of that specific product.</li>
          <li>For wooden spools, check whether ribbon is included or the spool is sold separately.</li>
          <li>Check delivery information against the date you need the materials.</li>
        </ul>
        <nav className="ribbon-guide-links" aria-label="More ribbon help">
          <Link href="/collections/silk-ribbons">Shop all silk ribbons</Link>
          <Link href="/collections/silk-fabric">Shop silk fabric by the metre &amp; yard</Link>
          <Link href="/collections">Browse collections</Link>
          <Link href="/care-guide">Caring for silk ribbon</Link>
          <Link href="/shipping-returns">Delivery information</Link>
          <Link href="/contact">Ask about your project</Link>
        </nav>
      </section>


    </article>
  )
}
