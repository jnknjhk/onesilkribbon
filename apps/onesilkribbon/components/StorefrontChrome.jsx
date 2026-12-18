import { unstable_cache } from 'next/cache'
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { getStorefrontAvailability } from '@/lib/storefront-availability'
import { STOREFRONT_SITE_IMAGES_CACHE_TAG } from '@/lib/cache-tags'
import { displayImageUrl } from '@/lib/display-image'
import { Navbar } from './Navbar'
import { Footer } from './Footer'

const DEFAULT_MEGA_IMAGE = '/images/silk-gallery/hero-desktop.jpg'

const getNavMegaImage = unstable_cache(async () => {
  try {
    const { data } = await supabaseAdmin
      .from('site_images')
      .select('url')
      .eq('key', 'nav_mega')
      .maybeSingle()
    return data?.url || null
  } catch {
    return null
  }
}, ['storefront-nav-mega-image'], {
  revalidate: 60,
  tags: [STOREFRONT_SITE_IMAGES_CACHE_TAG],
})

export async function StorefrontNavbar() {
  const [{ fabricAvailable }, customMegaImage] = await Promise.all([
    getStorefrontAvailability(),
    getNavMegaImage().catch(() => null),
  ])
  return <Navbar
    fabricAvailable={fabricAvailable}
    logoImage={displayImageUrl('/images/logo.png')}
    megaImage={displayImageUrl(customMegaImage || DEFAULT_MEGA_IMAGE)}
  />
}

export async function StorefrontFooter() {
  const { fabricAvailable } = await getStorefrontAvailability()
  // Compute the year on the server so ISR HTML and the hydrated client agree.
  return <Footer fabricAvailable={fabricAvailable} year={new Date().getFullYear()} />
}
