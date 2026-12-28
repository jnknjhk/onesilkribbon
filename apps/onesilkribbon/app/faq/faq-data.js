// FAQ 问答数据。抽出来是为了让服务端也能读到——
// 页面要用它渲染，同时 page.jsx 要用它生成 FAQPage 结构化数据。
// 放在客户端组件里的话服务端拿不到，就只能把同一批问答写两遍，迟早写岔。
//
// 运费相关的答案依赖后台 settings，所以做成函数而不是常量。
import { CHECKOUT_COUNTRIES } from '@/lib/checkout-countries'

export function getFaqs(shippingDesc, rules = {}) {
const DESTINATIONS = CHECKOUT_COUNTRIES.filter(c => rules[c.code]?.mode !== 'closed').map(country => country.name).join(', ')
return [
  {
    category: 'Orders & Delivery',
    items: [
      { q: 'How long will my order take to arrive?', a: 'We dispatch orders within 2 business days of payment being received. Orders are shipped by air from our workshop and typically arrive within 7–15 days of dispatch, depending on your destination and local customs clearance.' },
      { q: 'Do you offer free shipping?', dynamic: true, a: `UK shipping is ${shippingDesc}. For other destinations, select your delivery country to see rates and free shipping thresholds.` },
      { q: 'Can I track my order?', a: 'Yes. Once your order is dispatched you will receive a confirmation email with tracking information. Tracking may take a little time to become active after dispatch.' },
      { q: 'Do you ship internationally?', dynamic: true, a: `We ship to the destinations available at checkout: ${DESTINATIONS}. This is the complete list of destinations the storefront can currently accept, and we do not currently ship to other countries. International orders may be subject to customs duties, import taxes, or VAT, which are the responsibility of the customer unless otherwise stated at checkout.` },
    ],
  },
  {
    category: 'Products',
    items: [
      { q: 'What is Grade 6A mulberry silk?', a: 'Grade 6A is the highest classification of mulberry silk, denoting the longest, most consistent filaments with minimal breakage. It produces a smoother, more lustrous fabric with a superior drape — the grade used in luxury fashion and heirloom textiles.' },
      { q: 'What does "hand-torn" mean?', a: 'Our hand-frayed ribbons are torn along the grain of the silk rather than cut. This creates a naturally irregular, feathery edge that no machine can replicate — a texture unique to each yard.' },
      { q: 'Will the colour look exactly as shown on screen?', a: 'We photograph our ribbons carefully, but screen colours vary. Because the colour is applied by hand, there can also be subtle batch-to-batch variation — which we consider part of their character. If colour accuracy is critical (e.g. for a wedding), contact us and we can send a sample.' },
      // 手撕毛边丝带按 114/140 cm 真丝门幅横撕（16–30 姆米，两端带布边，净长约减 2 cm），含复古木轴；细丝带为 10 米整卷。
      { q: 'What lengths do you sell?', a: 'Our hand-frayed ribbons are hand-torn across the natural 114 cm or 140 cm silk width in 16–30 momme weights (with natural selvedges at both ends, so the usable length is approximately 2 cm less — around 112 cm or 138 cm) and wound onto a vintage wooden spool. The ultra-fine ribbons come on 10 metre spools. The exact options for each colour are shown on its product page.' },
      { q: 'How do metres compare to yards and inches for silk fabric and ribbons?', a: '1 metre is approximately 1.09 yards (39.4 inches). Our silk fabric is cut to order in 0.1 m increments starting at 1 m (about 1.09 yards), so 1.8 m is roughly 2 yards and 2.8 m is roughly 3 yards. For hand-frayed silk ribbons, 114 cm is about 45 inches (1.25 yards) and 140 cm is about 55 inches (1.53 yards); widths are listed in inches from 0.5" to 2.5".' },
    ],
  },
  {
    category: 'Returns & Care',
    items: [
      { q: 'What is your returns policy?', a: 'We accept returns of standard products, including ribbons in our fixed catalogue colours, widths and lengths, within 14 calendar days of delivery (with a further 14 days to send them back). Please contact us before sending anything back so we can provide the return address for our studio in China and customs instructions. Items must be unused beyond reasonable inspection and in their original condition and packaging where possible. Silk fabric cut to order by the metre, ribbon cut to a bespoke length outside our standard catalogue options, products made to your individual specifications, and personalised items cannot be returned for change of mind. This does not affect your statutory rights if an item is faulty or not as described. See our Shipping & Returns page for full details.' },
      { q: 'How do I care for my silk ribbon?', a: 'Hand wash gently in cool water with a mild detergent. Lay flat to dry away from direct sunlight. Iron on a low silk setting with a pressing cloth (do not iron vintage crinkle ribbon). Store rolled or flat, away from moisture and heat. See our full Care Guide for more.' },
      { q: 'My ribbon arrived damaged — what do I do?', a: 'We are sorry to hear that. Please email song@onesilkribbon.com as soon as possible with your order number and clear photos of the issue. Your statutory consumer rights for faulty or damaged goods are never restricted by our 14-day change-of-mind window, and we will arrange a replacement or full refund at no cost to you.' },
    ],
  },
  {
    category: 'Bespoke & Wholesale',
    items: [
      { q: 'Can I order a custom colour?', a: 'Yes. We welcome bespoke commissions for specific colourways, widths, and lengths. There is no minimum order to start a bespoke enquiry; we will confirm pricing and any production minimum for your chosen colourway before you commit. Visit our Bespoke page or email song@onesilkribbon.com to start a conversation.' },
      { q: 'Do you offer trade or wholesale pricing?', a: 'Yes, we work with florists, stylists, boutiques, and brands. Email song@onesilkribbon.com with details about your business and requirements and we will send you our wholesale information.' },
    ],
  },
]
}
