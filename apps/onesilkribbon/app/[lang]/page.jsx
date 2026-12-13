import HomePage from '../page'
import { localizedMetadata, localizedPage } from '@/lib/localized-seo'
import { homeDescription, homeTitle } from '@/lib/locale-paths'
import { LocalizedContent } from '@/components/Language'

export const revalidate = 60
export async function generateMetadata({ params }) {
  return localizedMetadata((await params).lang,'/',homeTitle,homeDescription)
}

export default async function InternationalHome({ params }) {
  const { lang } = await params
  const { words } = await localizedPage(lang,'/')
  return <LocalizedContent lang={lang} words={words}><HomePage params={params} /></LocalizedContent>
}
