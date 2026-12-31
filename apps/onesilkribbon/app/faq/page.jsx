import { pageMetadata } from '@/lib/page-metadata'
import { languageTag, localPath, origin } from '@/lib/locale-paths'
import { shippingDescription, shippingSettingsFromApi } from '@/lib/pricing'
import { supabaseAdmin as supabaseServer } from '@osr/core/lib/supabase'
import { readShippingSettings } from '@/lib/read-shipping-settings'
import { marketDocument } from '@/lib/markets'
import { safeJsonLd } from '@/lib/safe-json-ld'
import { attachFaqTemplates } from '@/lib/translations-server'
import FAQContent from './FAQContent'
import { getFaqs } from './faq-data'

export const revalidate = 60

export const metadata = pageMetadata({
  title: 'Silk Ribbon FAQ: Orders, Delivery & Care',
  description: 'Answers on ordering mulberry silk ribbons & fabric (metres to yards), tracked international delivery, hand-frayed lengths, silk care & 14-day returns.',
  path: '/faq',
})

export default async function FAQPage({ lang = 'en' } = {}) {
  const t = typeof arguments[0]?.t === 'function' ? arguments[0].t : (value => value)
  const { settings, error } = await readShippingSettings(supabaseServer, ['shipping_rate', 'free_shipping_threshold', 'free_shipping_enabled', 'store_markets_v1'])
  if (error) throw new Error('Unable to load delivery settings. Please try again.')
  const marketRules = settings.store_markets_v1 == null ? {} : marketDocument(settings).model.rules
  const shippingDesc = shippingDescription(shippingSettingsFromApi(settings))
  const rawFaqs = getFaqs(shippingDesc, marketRules)
  const faqs = typeof attachFaqTemplates === 'function'
    ? attachFaqTemplates(rawFaqs, shippingDesc, marketRules)
    : rawFaqs

  const faqPath = localPath('/faq', lang)
  const homePath = localPath('/', lang)
  const translateAnswer = item => {
    if (lang === 'en') return item.a
    if (item.aTemplate) return t(item.aTemplate, item.aValues || {})
    return t(item.a)
  }
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    url: `${origin}${faqPath}`,
    inLanguage: lang === 'en' ? 'en-GB' : languageTag(lang),
    mainEntity: faqs.flatMap(g => g.items).map(item => ({
      '@type': 'Question',
      name: lang === 'en' ? item.q : t(item.q),
      acceptedAnswer: { '@type': 'Answer', text: translateAnswer(item) },
    })),
  }

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonLd(jsonLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonLd({
          '@context': 'https://schema.org',
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'One Silk Ribbon', item: `${origin}${homePath}` },
            { '@type': 'ListItem', position: 2, name: lang === 'en' ? 'FAQ' : t('FAQ'), item: `${origin}${faqPath}` },
          ],
        }) }}
      />
      <FAQContent faqs={faqs} />
    </>
  )
}
