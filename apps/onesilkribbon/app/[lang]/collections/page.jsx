import CollectionsPage from '../../collections/page'
import { localizedMetadata, localizedPage } from '@/lib/localized-seo'
import { collectionsDescription, collectionsTitle } from '@/lib/locale-paths'
import { targets } from '@/lib/languages'
import { LocalizedContent } from '@/components/Language'

export const revalidate = 60

export function generateStaticParams() {
  return targets.map(lang => ({ lang }))
}

export async function generateMetadata({ params }) {
  return localizedMetadata((await params).lang, '/collections', collectionsTitle, collectionsDescription)
}

export default async function InternationalCollections({ params }) {
  const { lang } = await params
  const { t, words } = await localizedPage(lang, '/collections')
  return <LocalizedContent lang={lang} words={words}><CollectionsPage lang={lang} t={t} /></LocalizedContent>
}
