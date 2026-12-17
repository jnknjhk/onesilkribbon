'use client'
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

  if (isAdmin || isLocalized) return <>{children}</>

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
