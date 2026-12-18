import { pageMetadata } from '@/lib/page-metadata'
import { breadcrumbList, safeJsonLd } from '@/lib/safe-json-ld'

export const metadata = pageMetadata({
  title: 'Contact Us — Orders & Bespoke Enquiries',
  description: 'Get in touch with One Silk Ribbon. Questions about an order, a bespoke request, or anything else — we\'d love to hear from you.',
  path: '/contact',
})

const contactJsonLd = {
  '@context': 'https://schema.org',
  '@type': 'ContactPage',
  name: 'Contact One Silk Ribbon',
  description: metadata.description,
  url: 'https://onesilkribbon.com/contact',
  inLanguage: 'en-GB',
  mainEntity: { '@id': 'https://onesilkribbon.com/#organization' },
  breadcrumb: breadcrumbList([
    { title: 'One Silk Ribbon', path: '/' },
    { title: 'Contact Us', path: '/contact' },
  ], 'https://onesilkribbon.com'),
}

export default function ContactLayout({ children }) {
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(contactJsonLd) }} />
      {children}
    </>
  )
}
