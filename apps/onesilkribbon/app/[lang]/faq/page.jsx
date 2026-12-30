import FAQPage from '../../faq/page'
import { localizedMetadata, localizedPage } from '@/lib/localized-seo'
import { faqDescription, faqTitle } from '@/lib/locale-paths'
import { LocalizedContent } from '@/components/Language'

export const dynamic = 'force-dynamic'

export async function generateMetadata({ params }) {
  return localizedMetadata((await params).lang, '/faq', faqTitle, faqDescription)
}

export default async function InternationalFAQ({ params }) {
  const { lang } = await params
  const { words } = await localizedPage(lang, '/faq')
  return <LocalizedContent lang={lang} words={words}><FAQPage /></LocalizedContent>
}
