import { pageMetadata } from '@/lib/page-metadata'

export const metadata = pageMetadata({
  title: 'Bespoke & Wholesale',
  description: 'Commission a bespoke silk ribbon in your exact colour, width and finish. UK wholesale enquiries welcome for florists, wedding planners and retailers.',
  path: '/bespoke',
})

export default function BespokeLayout({ children }) {
  return children
}
