import { pageMetadata } from '@/lib/page-metadata'

export const metadata = pageMetadata({
  title: 'Contact Us',
  description: 'Get in touch with One Silk Ribbon. Questions about an order, a bespoke request, or anything else — we\'d love to hear from you.',
  path: '/contact',
})

export default function ContactLayout({ children }) {
  return children
}
