import FAQPage from '../../faq/page'
import { localizedMetadata, localizedPage } from '@/lib/localized-seo'
import { faqDescription, faqTitle } from '@/lib/locale-paths'
import { targets } from '@/lib/languages'
import { LocalizedContent } from '@/components/Language'

export const revalidate = 60

export function generateStaticParams() {
  return targets.map(lang => ({ lang }))
}

export async function generateMetadata({ params }) {
  return localizedMetadata((await params).lang, '/faq', faqTitle, faqDescription)
}

export default async function InternationalFAQ({ params }) {
  const { lang } = await params
  const { t, words } = await localizedPage(lang, '/faq')
  return <LocalizedContent lang={lang} words={words}><FAQPage lang={lang} t={t} /></LocalizedContent>
}
