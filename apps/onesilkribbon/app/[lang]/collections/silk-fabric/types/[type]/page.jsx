import { notFound } from 'next/navigation'
import { getFabricTypePage } from '@/lib/fabric-type-pages-server'
import { localizedMetadata, localizedPage } from '@/lib/localized-seo'
import { LocalizedContent } from '@/components/Language'
import FabricTypePageView from '@/components/fabric/FabricTypePageView'

export const revalidate = 60

// Render localized fabric type pages via on-demand ISR so types with zero
// active listings return 404 without baking stale empty routes at build time.
export function generateStaticParams() {
  return []
}

export async function generateMetadata({ params }) {
  const { lang, type } = await params
  const page = await getFabricTypePage(type)
  if (!page) notFound()
  const image = page.featured ? { url: page.featured.first_image, alt: page.featured.name } : undefined
  return localizedMetadata(lang, page.path, page.title, page.description, image?.url)
}

export default async function LocalizedSilkFabricTypePage({ params }) {
  const { lang, type } = await params
  const page = await getFabricTypePage(type)
  if (!page) notFound()
  const { words, t } = await localizedPage(lang, page.path)
  return (
    <LocalizedContent lang={lang} words={words}>
      <FabricTypePageView page={page} type={type} lang={lang} t={t} words={words} />
    </LocalizedContent>
  )
}
