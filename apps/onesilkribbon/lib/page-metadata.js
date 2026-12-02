const brand = 'One Silk Ribbon'
const defaultImage = { url: '/og-image.jpg', width: 1200, height: 630, alt: brand }

export function pageMetadata({ title, description, path, image = defaultImage }) {
  const shareTitle = title + ' | ' + brand
  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: {
      title: shareTitle, description, url: path, siteName: brand,
      locale: 'en_GB', type: 'website', images: [image],
    },
    twitter: {
      card: 'summary_large_image', title: shareTitle, description, images: [image],
    },
  }
}
