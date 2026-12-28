import { pageMetadata } from '@/lib/page-metadata'
import { shippingDescription, shippingSettingsFromApi } from '@/lib/pricing'
import { supabaseAdmin as supabaseServer } from '@osr/core/lib/supabase'
import { readShippingSettings } from '@/lib/read-shipping-settings'
import { marketDocument } from '@/lib/markets'
import { safeJsonLd } from '@/lib/safe-json-ld'
import { attachFaqTemplates } from '@/lib/translations-server'
import FAQContent from './FAQContent'
import { getFaqs } from './faq-data'

export const dynamic = 'force-dynamic'

export const metadata = pageMetadata({
  title: 'Silk Ribbon FAQ: Orders, Delivery & Care',
  description: 'Answers on ordering mulberry silk ribbons & fabric (metres to yards), tracked international delivery, hand-frayed lengths, silk care & 14-day returns.',
  path: '/faq',
})

export default async function FAQPage() {
  const { settings, error } = await readShippingSettings(supabaseServer, ['shipping_rate', 'free_shipping_threshold', 'free_shipping_enabled', 'store_markets_v1'])
  if (error) throw new Error('Unable to load delivery settings. Please try again.')
  const marketRules = settings.store_markets_v1 == null ? {} : marketDocument(settings).model.rules
  const shippingDesc = shippingDescription(shippingSettingsFromApi(settings))
  const faqs = getFaqs(shippingDesc, marketRules)

  // FAQPage 结构化数据。这一页有 13 组真实问答，却一直没有标记——
  // 带 FAQPage 的结果在 Google 里可以直接展开问答，在搜索页上占的面积比普通蓝链大得多。
  // 答案取自渲染用的同一份数据，页面上显示什么、标记里就是什么（折叠在手风琴里是允许的，
  // 但两边内容不一致会被判定为误导性标记）。
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faqs.flatMap(g => g.items).map(item => ({
      '@type': 'Question',
      name: item.q,
      acceptedAnswer: { '@type': 'Answer', text: item.a },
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
            { '@type': 'ListItem', position: 1, name: 'One Silk Ribbon', item: 'https://onesilkribbon.com/' },
            { '@type': 'ListItem', position: 2, name: 'FAQ', item: 'https://onesilkribbon.com/faq' },
          ],
        }) }}
      />
      <FAQContent faqs={attachFaqTemplates(faqs, shippingDesc, marketRules)} />
    </>
  )
}
