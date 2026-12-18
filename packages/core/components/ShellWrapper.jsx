'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'

export default function ShellWrapper({
  children,
  navbar,
  cartDrawer,
  footer,
  cookieBanner,
  welcomePopup,
  localizedPrefixes = [],
}) {
  const pathname = usePathname() || ''
  const isAdmin = pathname.startsWith('/admin')
  const firstSegment = pathname.split('/')[1] || ''
  const isLocalized = localizedPrefixes.includes(firstSegment)
  const isCheckout = pathname === '/checkout' || pathname.startsWith('/checkout/')

  if (isAdmin || isLocalized) return <>{children}</>

  if (isCheckout) {
    return (
      <>
        {navbar}
        {cartDrawer}
        <main>{children}</main>
        <footer style={{ borderTop: '1px solid var(--sand)', background: 'var(--cream)', padding: '24px 20px', textAlign: 'center', fontSize: 11, color: 'var(--osr-muted)' }}>
          <div style={{ display: 'flex', justifyContent: 'center', gap: 20, flexWrap: 'wrap', marginBottom: 8 }}>
            <Link href="/privacy" style={{ color: 'inherit', textDecoration: 'underline', textUnderlineOffset: 3 }}>Privacy Policy</Link>
            <Link href="/terms" style={{ color: 'inherit', textDecoration: 'underline', textUnderlineOffset: 3 }}>Terms</Link>
            <Link href="/shipping-returns" style={{ color: 'inherit', textDecoration: 'underline', textUnderlineOffset: 3 }}>Shipping &amp; Returns</Link>
            <Link href="/collections" style={{ color: 'inherit', textDecoration: 'underline', textUnderlineOffset: 3 }}>Continue Shopping</Link>
          </div>
          <p style={{ margin: 0, fontSize: 10, letterSpacing: '.14em', textTransform: 'uppercase' }}>Secure Checkout · One Silk Ribbon</p>
        </footer>
        {cookieBanner}
      </>
    )
  }

  return (
    <>
      {navbar}
      {cartDrawer}
      <main>{children}</main>
      {footer}
      {cookieBanner}
      {welcomePopup}
    </>
  )
}
