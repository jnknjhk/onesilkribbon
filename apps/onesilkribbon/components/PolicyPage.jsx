import Link from 'next/link'
import { breadcrumbList, safeJsonLd } from '@/lib/safe-json-ld'

const POLICY_LINKS = [
  { href: '/privacy', label: 'Privacy Policy' },
  { href: '/terms', label: 'Terms & Conditions' },
  { href: '/shipping-returns', label: 'Shipping & Returns' },
  { href: '/cookies', label: 'Cookie Policy' },
  { href: '/faq', label: 'FAQ' },
]

export default function PolicyPage({ children, title, path }) {
  const schema = title && path ? {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: title,
    url: `https://onesilkribbon.com${path}`,
    breadcrumb: breadcrumbList([
      { title: 'One Silk Ribbon', path: '/' },
      { title, path },
    ], 'https://onesilkribbon.com'),
  } : null

  return (
    <div style={{ paddingTop: 68, background: 'var(--cream)', minHeight: '100vh' }}>
      {schema && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: safeJsonLd(schema) }}
        />
      )}
      <article className="policy-wrap policy-article">
        {title && (
          <nav className="policy-breadcrumb" aria-label="Breadcrumb">
            <Link href="/">Home</Link>
            <span aria-hidden="true">›</span>
            <span aria-current="page">{title}</span>
          </nav>
        )}
        {children}
        <nav className="policy-cross" aria-label="Related policies">
          <p className="policy-cross-title">Related Policies &amp; Help</p>
          <div className="policy-cross-links">
            {POLICY_LINKS.map(item => (
              item.href === path
                ? <span key={item.href} className="is-current" aria-current="page">{item.label}</span>
                : <Link key={item.href} href={item.href}>{item.label}</Link>
            ))}
          </div>
        </nav>
      </article>
    </div>
  )
}
