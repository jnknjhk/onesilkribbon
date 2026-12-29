import { LanguageProvider, StoreDocument } from '@/components/Language'
import { MarketProvider } from '@/components/Market'
import './globals.css'
import './gallery.css'
import './components.css'
import { Suspense } from 'react'
import { Playfair_Display, Lora, Jost } from 'next/font/google'
import Analytics from '@/components/Analytics'
import AttributionTracker from '@/components/AttributionTracker'
import NavigationProgress from '@/components/NavigationProgress'
import { CartProvider } from '@/components/CartProvider'
import { CartDrawer } from '@/components/CartDrawer'
import ShellWrapper from '@osr/core/components/ShellWrapper'
import WelcomePopup from '@/components/WelcomePopup'
import CookieBanner from '@/components/CookieBanner'
import { AuthProvider } from '@osr/core/lib/auth'
import { StorefrontNavbar, StorefrontFooter } from '@/components/StorefrontChrome'
import { safeJsonLd } from '@/lib/safe-json-ld'
import { targets } from '@/lib/languages'
import { CHECKOUT_COUNTRIES } from '@/lib/checkout-countries'

const playfairDisplay = Playfair_Display({
  subsets: ['latin'],
  weight: 'variable',
  style: ['normal', 'italic'],
  variable: '--font-display',
  fallback: ['Georgia', 'serif'],
  display: 'swap',
})

const lora = Lora({
  subsets: ['latin'],
  weight: 'variable',
  preload: false,
  style: ['normal', 'italic'],
  variable: '--font-serif-alt',
  fallback: ['Georgia', 'serif'],
  display: 'swap',
})

const jost = Jost({
  subsets: ['latin'],
  weight: 'variable',
  variable: '--font-body',
  fallback: ['system-ui', 'sans-serif'],
  display: 'swap',
})


const organizationSchema = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Organization',
      '@id': 'https://onesilkribbon.com/#organization',
      name: 'One Silk Ribbon',
      legalName: 'Jinan Yuanmi Trading Co., Ltd.',
      vatID: 'GB511227635',
      url: 'https://onesilkribbon.com',
      logo: 'https://onesilkribbon.com/images/logo.png',
      description: 'Handmade mulberry silk ribbons for wedding bouquets, embroidery and gifts, plus 100% mulberry silk fabric cut to order by the metre.',
      email: 'song@onesilkribbon.com',
      areaServed: CHECKOUT_COUNTRIES.map(country => country.code),
      // Google's organization-level Option B links the published policy
      // without inventing a universal return window or overriding exclusions.
      hasMerchantReturnPolicy: {
        '@type': 'MerchantReturnPolicy',
        merchantReturnLink: 'https://onesilkribbon.com/shipping-returns',
      },
      contactPoint: {
        '@type': 'ContactPoint',
        email: 'song@onesilkribbon.com',
        contactType: 'customer service',
        availableLanguage: ['en', 'zh', 'de', 'fr', 'es', 'it', 'ja'],
      },
      sameAs: [
        'https://www.instagram.com/onesilkribbon',
        'https://www.pinterest.com/onesilkribbon',
        'https://www.tiktok.com/@miaowsilkribbons',
        'https://www.facebook.com/profile.php?id=61586481380538',
      ],
    },
    {
      '@type': 'WebSite',
      '@id': 'https://onesilkribbon.com/#website',
      url: 'https://onesilkribbon.com',
      name: 'One Silk Ribbon',
      inLanguage: ['en', 'zh-Hans', 'de', 'fr', 'es', 'it', 'ja'],
      publisher: { '@id': 'https://onesilkribbon.com/#organization' },
      // 这里原来声明了 SearchAction，指向 /collections?q={search_term_string}，
      // 但 /collections 根本不读 q 参数（站内搜索实际走 /api/search），
      // 等于向 Google 申报了一个不存在的能力。而且 Google 已在 2023 年底
      // 下线 sitelinks searchbox，这个声明既无效又拉低结构化数据的可信度，
      // 而商品页的 Product/ProductGroup 才是真正需要被信任的那部分。故移除。
    },
  ],
}

export const metadata = {
  title: {
    default: '100% Mulberry Silk Ribbons & Silk Fabric | One Silk Ribbon',
    template: '%s | One Silk Ribbon'
  },
  description: 'Shop 100% Grade 6A mulberry silk ribbons for wedding bouquets, embroidery & gifts, plus silk fabric by the metre & yard. Tracked international delivery.',
  openGraph: {
    title: '100% Mulberry Silk Ribbons & Silk Fabric | One Silk Ribbon',
    description: 'Shop 100% Grade 6A mulberry silk ribbons for wedding bouquets, embroidery & gifts, plus silk fabric by the metre & yard. Tracked international delivery.',
    url: 'https://onesilkribbon.com',
    siteName: 'One Silk Ribbon',
    locale: 'en_GB',
    type: 'website',
    images: [{ url: '/og-image.jpg', width: 1200, height: 630, alt: '100% Mulberry Silk Ribbons & Silk Fabric | One Silk Ribbon' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: '100% Mulberry Silk Ribbons & Silk Fabric | One Silk Ribbon',
    description: 'Shop 100% Grade 6A mulberry silk ribbons for wedding bouquets, embroidery & gifts, plus silk fabric by the metre & yard.',
    images: ['/og-image.jpg'],
  },
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: 'any' },
      { url: '/icon-192x192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icon-512x512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: [{ url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-image-preview': 'large',
      'max-snippet': -1,
      'max-video-preview': -1,
    },
  },
  metadataBase: new URL('https://onesilkribbon.com'),
}

// The root layout must stay free of request-time APIs (headers/cookies) so
// public routes can be statically generated or revalidated as ISR. Localized
// chrome is rendered by app/[lang]/layout.jsx instead.
export default function RootLayout({ children }) {
  return (
    <StoreDocument className={`${playfairDisplay.variable} ${lora.variable} ${jost.variable}`}>
      <body>
        <Suspense fallback={null}><NavigationProgress /></Suspense>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: safeJsonLd(organizationSchema) }}
        />
        <LanguageProvider skipOnLocalizedRoute>
        <MarketProvider>
        <CartProvider>
          <AuthProvider>
            <ShellWrapper
              navbar={<StorefrontNavbar />}
              cartDrawer={<CartDrawer />}
              footer={<StorefrontFooter />}
              cookieBanner={<CookieBanner />}
              welcomePopup={<Suspense fallback={null}><WelcomePopup /></Suspense>}
              localizedPrefixes={targets}
            >
              {children}
            </ShellWrapper>
          </AuthProvider>
        </CartProvider>
        </MarketProvider>
        </LanguageProvider>
        <Analytics />
        <AttributionTracker />
      </body>
    </StoreDocument>
  )
}
