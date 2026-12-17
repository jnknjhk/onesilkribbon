import { getStorefrontAvailability } from '@/lib/storefront-availability'
import { displayImageUrl } from '@/lib/display-image'
import { Navbar } from './Navbar'
import { Footer } from './Footer'

export async function StorefrontNavbar() {
  const { fabricAvailable } = await getStorefrontAvailability()
  return <Navbar
    fabricAvailable={fabricAvailable}
    logoImage={displayImageUrl('/images/logo.png')}
    megaImage={displayImageUrl('/images/silk-gallery/hero-desktop.jpg')}
  />
}

export async function StorefrontFooter() {
  const { fabricAvailable } = await getStorefrontAvailability()
  // Compute the year on the server so ISR HTML and the hydrated client agree.
  return <Footer fabricAvailable={fabricAvailable} year={new Date().getFullYear()} />
}
