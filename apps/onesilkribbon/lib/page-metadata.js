import { alternateLinks, ogAlternateLocales } from './locale-paths.js'

const brand = 'One Silk Ribbon'
const defaultImage = { url: '/og-image.jpg', width: 1200, height: 630, alt: brand }

export function pageMetadata({ title, description, path, image = defaultImage }) {
  const shareTitle = title + ' | ' + brand
  const alternates = typeof alternateLinks === 'function' ? alternateLinks(path) : { canonical: path }
  const alternateLocale = typeof ogAlternateLocales === 'function' ? ogAlternateLocales(path, 'en') : undefined
  return {
    title,
    description,
    alternates,
    openGraph: {
      title: shareTitle, description, url: path, siteName: brand,
      locale: 'en_GB', ...(alternateLocale ? { alternateLocale } : {}),
      type: 'website', images: [image],
    },
    twitter: {
      card: 'summary_large_image', title: shareTitle, description, images: [image],
    },
  }
}
