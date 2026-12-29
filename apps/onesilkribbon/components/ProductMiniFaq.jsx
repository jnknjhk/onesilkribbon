'use client'
import Link from 'next/link'
import { T } from '@/components/Language'

const FAQ_BY_COLLECTION = {
  'hand-frayed-silk-ribbons': [
    {
      q: 'Why is each hand-frayed ribbon 114 cm or 140 cm instead of continuous yards?',
      a: 'Each ribbon is hand-torn across the full loom width of our mulberry silk crepe satin (114 cm ≈ 1.25 yd or 140 cm ≈ 1.53 yd). Both ends keep their natural woven selvedges, so the usable net length is around 2 cm less.',
    },
    {
      q: 'How many ribbons do I need for a wedding bouquet or invitations?',
      a: 'Most brides choose 1–2 ribbons per bouquet for long trailing tails, or 2–3 when layering widths or tones. For invitations, plan roughly 45–60 cm per suite.',
      link: { href: '/ribbon-guide', label: 'Open ribbon length guide →' },
    },
    {
      q: 'What is the difference between 16, 19, 22 and 30 momme?',
      a: 'Momme measures silk weight. 16 momme feels feather-light and airy, 19 momme gives classic satin drape, and 22–30 momme offers richer lustre and fuller, more structured bows.',
    },
    {
      q: 'Can I return hand-frayed silk ribbons?',
      a: 'Yes. Standard fixed ribbon options can be returned within 14 days of delivery in unused condition. Faulty or incorrect items are always refunded or replaced.',
      link: { href: '/shipping-returns', label: 'View delivery & returns →' },
    },
  ],
  'fine-silk-ribbons': [
    {
      q: 'How do I choose between 2mm, 4mm, 7mm, 10mm and 13mm?',
      a: '2mm is ideal for fine stems and miniature details, 4mm is the studio favourite for silk ribbon embroidery petals and BJD doll trims, while 7mm, 10mm and 13mm suit fuller flowers, small bows and gift wrapping.',
      link: { href: '/ribbon-guide', label: 'Compare ribbon widths →' },
    },
    {
      q: 'How much ribbon comes on each spool?',
      a: 'Every spool holds 10 continuous metres (approx. 10.9 yards) of 100% Grade 6A mulberry silk ribbon.',
    },
    {
      q: 'Will colours match what I see on screen?',
      a: 'Natural mulberry silk reflects light differently in daylight versus warm indoor bulbs, so slight tonal variation between screens and in-person viewing is normal.',
    },
  ],
  'vintage-inspired-ribbons': [
    {
      q: 'What makes vintage crinkle silk ribbon different from flat silk ribbon?',
      a: 'Our 10mm Grade 6A mulberry silk ribbon is hand-distressed and crinkled for an heirloom, matte-sheen finish, supplied on a rustic wooden spool (approx. 5 yards).',
    },
    {
      q: 'How do I care for crinkle silk without losing its texture?',
      a: 'Avoid ironing flat. If cleaning is needed, rinse gently in cool water with mild silk detergent, lightly twist, and air-dry away from direct sun to preserve the natural crinkles.',
      link: { href: '/care-guide', label: 'Read silk care guide →' },
    },
    {
      q: 'What projects suit 10mm vintage crinkle ribbon best?',
      a: 'It is especially popular for BJD and heirloom doll garments, junk journals, vintage bows, invitation ties and delicate floral accents.',
    },
  ],
  'silk-fabric': [
    {
      q: 'If I order multiple metres, will my fabric arrive in one continuous piece?',
      a: 'Yes. Multiple metres of the same fabric and colour are always cut as one continuous length, up to the maximum continuous cut shown on this page.',
    },
    {
      q: 'How do metres convert to yards, and should I allow for shrinkage?',
      a: '1 metre is approximately 1.09 yards (39.4 inches). For washable pure silk garments, we recommend ordering 5–8% extra to allow for natural shrinkage; for dry-clean-only cloths and blends, follow the specific care instruction listed above.',
    },
    {
      q: 'Can cut-to-order silk fabric be returned?',
      a: 'Because each length is cut specifically for your order, silk fabric by the metre is non-returnable for change of mind. Faulty or incorrect cuts are always refunded or replaced, and we are happy to help with a shade check before you order.',
      link: { href: '/shipping-returns', label: 'Read delivery & returns →' },
    },
  ],
  'studio-tools': [
    {
      q: 'When will my order be dispatched and how is it packed?',
      a: 'Orders ship from our studio within 2 business days of payment, wrapped carefully in protective packaging with tracked international delivery (typically 7–15 days after dispatch).',
      link: { href: '/shipping-returns', label: 'View delivery details →' },
    },
    {
      q: 'Can I return studio tools if they are not the right size?',
      a: 'Yes. Unused studio tools and wooden spools can be returned within 14 days of delivery. Faulty or damaged items are always refunded or replaced.',
    },
  ],
  'handcrafted-adornments': [
    {
      q: 'How should I store and care for handcrafted silk brooches and bows?',
      a: 'Store flat in a dry box away from moisture, perfume and direct sunlight to preserve the shaped silk petals and natural sheen. Do not machine wash.',
      link: { href: '/care-guide', label: 'Read silk care guide →' },
    },
    {
      q: 'When will my piece ship and can it be returned?',
      a: 'Each piece is carefully packed and dispatched within 2 business days with tracked delivery. Unused items can be returned within 14 days of delivery.',
      link: { href: '/shipping-returns', label: 'View delivery & returns →' },
    },
  ],
}

export default function ProductMiniFaq({ collection }) {
  const items = FAQ_BY_COLLECTION[collection]
  if (!items || !items.length) return null

  return (
    <section className="product-mini-faq" aria-labelledby="product-mini-faq-heading">
      <div className="product-mini-faq-inner">
        <h2 id="product-mini-faq-heading"><T>Common Questions</T></h2>
        <div className="product-mini-faq-list">
          {items.map(item => (
            <details key={item.q} className="product-mini-faq-item">
              <summary><T>{item.q}</T></summary>
              <p>
                <T>{item.a}</T>
                {item.link && (
                  <>
                    {' '}
                    <Link href={item.link.href}><T>{item.link.label}</T></Link>
                  </>
                )}
              </p>
            </details>
          ))}
        </div>
      </div>
    </section>
  )
}
