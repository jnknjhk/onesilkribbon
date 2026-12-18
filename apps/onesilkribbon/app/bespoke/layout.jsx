import { pageMetadata } from '@/lib/page-metadata'
import { breadcrumbList, safeJsonLd } from '@/lib/safe-json-ld'

export const metadata = pageMetadata({
  title: 'Bespoke Silk Ribbons & UK Wholesale',
  description: 'Commission a bespoke silk ribbon in your exact colour, width and finish. UK wholesale enquiries welcome for florists, wedding planners and retailers.',
  path: '/bespoke',
})

const bespokeJsonLd = {
  '@context': 'https://schema.org',
  '@type': 'Service',
  name: 'Bespoke Silk Ribbons & Wholesale Supply',
  description: metadata.description,
  url: 'https://onesilkribbon.com/bespoke',
  provider: { '@id': 'https://onesilkribbon.com/#organization' },
  serviceType: 'Custom silk ribbon commissions and wholesale trade supply',
}

const bespokeBreadcrumb = {
  '@context': 'https://schema.org',
  ...breadcrumbList([
    { title: 'One Silk Ribbon', path: '/' },
    { title: 'Bespoke & Wholesale', path: '/bespoke' },
  ], 'https://onesilkribbon.com'),
}

export default function BespokeLayout({ children }) {
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd([bespokeJsonLd, bespokeBreadcrumb]) }} />
      {children}
    </>
  )
}
