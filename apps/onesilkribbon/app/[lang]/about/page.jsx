import AboutPage from '../../about/page'
import { localizedMetadata, localizedPage } from '@/lib/localized-seo'
import { aboutDescription, aboutTitle } from '@/lib/locale-paths'
import { targets } from '@/lib/languages'
import { LocalizedContent } from '@/components/Language'

export const revalidate = 3600

export function generateStaticParams() {
  return targets.map(lang => ({ lang }))
}

export async function generateMetadata({ params }) {
  return localizedMetadata((await params).lang, '/about', aboutTitle, aboutDescription)
}

export default async function InternationalAbout({ params }) {
  const { lang } = await params
  const { t, words } = await localizedPage(lang, '/about')
  return <LocalizedContent lang={lang} words={words}><AboutPage lang={lang} t={t} /></LocalizedContent>
}
