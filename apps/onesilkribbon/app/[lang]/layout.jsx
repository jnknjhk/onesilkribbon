import { Suspense } from 'react'
import { notFound } from 'next/navigation'
import { LanguageProvider } from '@/components/Language'
import { CartDrawer } from '@/components/CartDrawer'
import WelcomePopup from '@/components/WelcomePopup'
import CookieBanner from '@/components/CookieBanner'
import { StorefrontNavbar, StorefrontFooter } from '@/components/StorefrontChrome'
import { localizedChromeEntries } from '@/lib/localized-seo'
import { targets } from '@/lib/languages'

export const revalidate = 60

export function generateStaticParams() {
  return targets.map(lang => ({ lang }))
}

export default async function LocalizedLayout({ children, params }) {
  const { lang } = await params
  if (!targets.includes(lang)) notFound()
  let entries = {}
  try {
    entries = await localizedChromeEntries(lang)
  } catch {
    entries = {}
  }
  if (!entries || typeof entries !== 'object') entries = {}
  return (
    <LanguageProvider initialLang={lang} initialEntries={entries}>
      <StorefrontNavbar />
      <CartDrawer />
      <main>{children}</main>
      <StorefrontFooter />
      <CookieBanner />
      <Suspense fallback={null}>
        <WelcomePopup />
      </Suspense>
    </LanguageProvider>
  )
}
