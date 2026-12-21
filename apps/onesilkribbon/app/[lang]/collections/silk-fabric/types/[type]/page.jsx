import { notFound } from 'next/navigation'
import { fabricTypePages } from '@/lib/fabric-seo'
import { getFabricTypePage } from '@/lib/fabric-type-pages-server'
import { localizedMetadata, localizedPage } from '@/lib/localized-seo'
import { targets } from '@/lib/languages'
import { LocalizedContent } from '@/components/Language'
import FabricTypePageView from '@/components/fabric/FabricTypePageView'

export const revalidate = 60

export function generateStaticParams() {
  return targets.flatMap(lang => fabricTypePages.map(page => ({ lang, type: page.id })))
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
      <FabricTypePageView page={page} type={type} lang={lang} t={t} />
    </LocalizedContent>
  )
}
