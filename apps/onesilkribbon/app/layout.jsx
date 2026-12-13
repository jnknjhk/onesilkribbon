import { LanguageProvider } from '@/components/Language'
import { MarketProvider } from '@/components/Market'
import './globals.css'
import './gallery.css'
import { Suspense } from 'react'
import { Playfair_Display, Lora, Jost } from 'next/font/google'
import Analytics from '@/components/Analytics'
import { CartProvider } from '@/components/CartProvider'
import { CartDrawer } from '@/components/CartDrawer'
import ShellWrapper from '@osr/core/components/ShellWrapper'
import WelcomePopup from '@/components/WelcomePopup'
import CookieBanner from '@/components/CookieBanner'
import { AuthProvider } from '@osr/core/lib/auth'
import { StorefrontNavbar, StorefrontFooter } from '@/components/StorefrontChrome'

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
      url: 'https://onesilkribbon.com',
      logo: 'https://onesilkribbon.com/images/logo.png',
      // Google's organization-level Option B links the published policy
      // without inventing a universal return window or overriding exclusions.
      hasMerchantReturnPolicy: {
        '@type': 'MerchantReturnPolicy',
        merchantReturnLink: 'https://onesilkribbon.com/shipping-returns',
      },
      contactPoint: { '@type': 'ContactPoint', email: 'song@onesilkribbon.com', contactType: 'customer service' },
      sameAs: ['https://www.instagram.com/onesilkribbon', 'https://www.pinterest.com/onesilkribbon'],
    },
    {
      '@type': 'WebSite',
      '@id': 'https://onesilkribbon.com/#website',
      url: 'https://onesilkribbon.com',
      name: 'One Silk Ribbon',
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
    default: 'One Silk Ribbon — Handmade Mulberry Silk Ribbons UK',
    template: '%s | One Silk Ribbon'
  },
  description: 'Shop handmade mulberry silk ribbons for embroidery, bridal bouquets and gifts, plus silk fabric by the metre. Prices in GBP, with tracked UK delivery.',
  keywords: [
    'silk ribbon UK', 'mulberry silk ribbon', 'hand-dyed silk ribbon', 'handmade silk ribbon',
    'wedding ribbon UK', 'bridal ribbon', 'florist ribbon supplies', 'hand frayed ribbon',
    'silk ribbon for bouquets', 'wedding stationery ribbon',
  ],
  openGraph: {
    title: 'One Silk Ribbon — Handmade Silk Ribbon UK',
    description: 'Handmade mulberry silk ribbons for embroidery and bouquets, plus silk fabric by the metre.',
    url: 'https://onesilkribbon.com',
    siteName: 'One Silk Ribbon',
    locale: 'en_GB',
    type: 'website',
    // 全站兜底分享图——没有自己声明 openGraph 的页面（/about、/contact 等）都会用这张。
    // 图片文件本身还没放进去，路径先接好：把 1200x630 的品牌图放到 public/og-image.jpg 即可生效。
    images: [{ url: '/og-image.jpg', width: 1200, height: 630, alt: 'One Silk Ribbon — Handmade Mulberry Silk Ribbons UK' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'One Silk Ribbon — Handmade Silk Ribbon UK',
    description: 'Handmade mulberry silk ribbons for embroidery and bouquets, plus silk fabric by the metre.',
    images: ['/og-image.jpg'],
  },
  robots: { index: true, follow: true },
  metadataBase: new URL('https://onesilkribbon.com'),
}

export default function RootLayout({ children }) {
  return (
    <html lang="en-GB" data-scroll-behavior="smooth" className={`${playfairDisplay.variable} ${lora.variable} ${jost.variable}`}>
      <body>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(organizationSchema) }}
        />
        <LanguageProvider>
        <MarketProvider>
        <CartProvider>
          <AuthProvider>
            <ShellWrapper navbar={<StorefrontNavbar />} cartDrawer={<CartDrawer />} footer={<StorefrontFooter />} cookieBanner={<CookieBanner />}>
              {children}
            </ShellWrapper>
            <Suspense fallback={null}>
              <WelcomePopup />
            </Suspense>
          </AuthProvider>
        </CartProvider>
        </MarketProvider>
        </LanguageProvider>
        <Analytics />
      </body>
    </html>
  )
}
