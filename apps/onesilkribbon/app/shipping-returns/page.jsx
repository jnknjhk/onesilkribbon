import Link from 'next/link'
import { MarketDelivery } from '@/components/Market'
import PolicyPage from '@/components/PolicyPage'
import { pageMetadata } from '@/lib/page-metadata'
import { supabaseAdmin as supabaseServer } from '@osr/core/lib/supabase'
import { readShippingSettings } from '@/lib/read-shipping-settings'
import { marketDocument, foreignCurrencies } from '@/lib/markets'
import { shippingSettingsFromApi, shippingDescription } from '@/lib/pricing'
import { STANDARD_RETURN_DAYS } from '@/lib/merchant-return-policy'
import { CHECKOUT_COUNTRIES } from '@/lib/checkout-countries'

export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'

export const metadata = pageMetadata({
  title: 'Shipping & Returns',
  description: 'Tracked air delivery dispatched within 2 business days (7–15 business days transit), step-by-step international shipping timeline, tracking, and 14-day returns.',
  path: '/shipping-returns',
})

export default async function ShippingReturns() {
  const { settings, error } = await readShippingSettings(supabaseServer, ['shipping_rate', 'free_shipping_threshold', 'free_shipping_enabled', 'store_markets_v1'])
  if (error) throw new Error('Unable to load delivery charges. Please try again.')

  const shippingDesc = shippingDescription(shippingSettingsFromApi(settings))
  const rules = settings.store_markets_v1 == null ? {} : marketDocument(settings).model.rules
  const destinations = CHECKOUT_COUNTRIES.map(country => rules[country.code]?.mode === 'closed' ? null : country.name)
    .filter(Boolean).join(', ')

  return (
    <PolicyPage title="Shipping & Returns" path="/shipping-returns">
      <h1>Shipping &amp; Returns</h1>
      <p className="updated">Last updated: December 2026</p>

      <p>Every order from One Silk Ribbon is carefully prepared by hand in our studio — wrapped in protective tissue paper, presented on wooden spools or moisture-protected folded packaging for silk fabric, and sealed with our studio stamp. Here is everything you need to know about shipping timelines, tracking, customs, and returns.</p>

      <nav aria-label="Jump to section" style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 18px', margin: '20px 0 28px', padding: '14px 18px', border: '1px solid var(--sand)', background: 'rgba(255,255,255,0.45)', fontSize: 12 }}>
        <a href="#shipping-rates">Rates &amp; Destinations</a>
        <a href="#shipping-timeline">Shipping Timeline</a>
        <a href="#tracking">Order Tracking</a>
        <a href="#delivery-issues">Address &amp; Lost Parcels</a>
        <a href="#customs">Customs &amp; UK VAT</a>
        <a href="#returns">Returns &amp; Cut-to-Order Fabric</a>
      </nav>

      <h2 id="shipping-rates">Shipping Rates &amp; Destinations</h2>
      <p><MarketDelivery fallback={shippingDesc} destinations={destinations} /></p>

      <div className="policy-table-wrap">
        <table className="policy-table">
          <thead>
            <tr>
              <th>Region</th>
              <th>Dispatch Time</th>
              <th>Estimated Transit</th>
              <th>Delivery Rates</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>United Kingdom</td>
              <td>Within 2 business days</td>
              <td>7–15 business days (tracked air)</td>
              <td>{shippingDesc}</td>
            </tr>
            <tr>
              <td>Europe, US, Canada, Australia &amp; All Other Supported Destinations</td>
              <td>Within 2 business days</td>
              <td>7–15 business days (tracked air)</td>
              <td>{shippingDesc} (default global rate; any country-specific rate is shown at checkout)</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p><strong>Currency &amp; local pricing:</strong> Orders are charged directly in your selected currency at checkout ({['GBP', ...foreignCurrencies].join(', ')}). Foreign-currency shipping rates are converted from our GBP base rate and rounded up to .90 (or nearest 90 for zero-decimal currencies such as JPY and KRW), and free-shipping thresholds round up to end in 9 (e.g. USD 69 / EUR 59). If a live rate is unavailable, checkout falls back to GBP.</p>

      <h2 id="shipping-timeline">Step-by-Step Shipping Timeline</h2>
      <p>All orders are prepared and dispatched by tracked air mail from our workshop in China. From payment confirmation to doorstep delivery, your parcel follows six stages:</p>

      <div className="policy-table-wrap">
        <table className="policy-table">
          <thead>
            <tr>
              <th>Stage</th>
              <th>Typical Timeframe</th>
              <th>What Happens</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>1. Studio Packing &amp; Dispatch</td>
              <td>Within 2 business days</td>
              <td>Your silk ribbons or cut-to-order fabric are inspected, packed by hand, and handed to our international carrier.</td>
            </tr>
            <tr>
              <td>2. Transfer to Export Customs</td>
              <td>Approx. 1 business day</td>
              <td>Parcel travels from our workshop to the export consolidation hub and customs facility.</td>
            </tr>
            <tr>
              <td>3. Export Customs Clearance</td>
              <td>Approx. 1 business day</td>
              <td>Export documentation is processed and cleared for international air departure.</td>
            </tr>
            <tr>
              <td>4. International Air Freight</td>
              <td>Approx. 3–7 business days</td>
              <td>Air transit to your destination country (timing varies by destination and airline scheduling).</td>
            </tr>
            <tr>
              <td>5. Destination Customs Clearance</td>
              <td>Approx. 1–3 business days</td>
              <td>Import inspection and clearance by customs authorities in your country.</td>
            </tr>
            <tr>
              <td>6. Local Courier Delivery</td>
              <td>Approx. 1–3 business days</td>
              <td>Final-mile handover and delivery by your local postal service or courier.</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p>Combined transit after dispatch is typically <strong>7–15 business days</strong>. Please note that delivery times are estimates and may vary during peak holiday seasons, adverse weather, or random customs inspections.</p>

      <h2>Packaging &amp; Arrival Care</h2>
      <p>Ribbons are wound onto spools and cushioned in tissue paper. Silk fabric ordered by the metre is neatly folded inside moisture-resistant protective packaging. Light fold creases from international transit are completely normal for pure mulberry silk and relax easily with gentle steaming or a cool iron on the matte reverse through a pressing cloth (please do not iron vintage crinkle silk ribbon).</p>

      <h2 id="tracking">Order Tracking</h2>
      <p>Every order is shipped with end-to-end tracking. As soon as your order leaves our studio, we email you a shipping confirmation containing your tracking number. You can also check live parcel progress directly on our site at any time:</p>
      <p>
        <Link href="/track-order" style={{ display: 'inline-block', padding: '10px 22px', background: 'var(--ink)', color: '#fff', fontSize: 11, letterSpacing: '.18em', textTransform: 'uppercase', textDecoration: 'none' }}>
          Track Your Order →
        </Link>
      </p>
      <p>Please allow <strong>2–4 business days</strong> after dispatch for initial tracking scans to appear. During international air freight and customs handover, tracking updates commonly pause for <strong>3–5 business days</strong> — this is normal and does not indicate a lost parcel.</p>

      <h2 id="delivery-issues">Address Changes, Delays &amp; Lost Parcels</h2>
      <ul>
        <li><strong>Changing your delivery address:</strong> If you notice an error in your address, email <a href="mailto:song@onesilkribbon.com">song@onesilkribbon.com</a> before your order is dispatched (usually within 2 business days of payment) and we will update it free of charge. Once a parcel has been dispatched, we cannot guarantee rerouting. If a parcel is returned to us because of an incorrect address or failed collection, re-delivery postage is the customer&apos;s responsibility (or we can refund the order minus the outbound shipping cost incurred).</li>
        <li><strong>Significantly delayed or lost parcels:</strong> If your parcel has not arrived within <strong>25 business days</strong> of dispatch, or tracking shows no movement for <strong>14 consecutive days</strong>, please email <a href="mailto:song@onesilkribbon.com">song@onesilkribbon.com</a> with your order number. We will open a formal investigation with the carrier within 2–3 business days, and if the parcel is confirmed lost (or remains unrecovered after investigation), we will arrange a <strong>free replacement or full refund</strong>.</li>
        <li><strong>Marked delivered, not received:</strong> Please check safe places, porches, letterboxes, household members, neighbours, and any local postal collection cards first. If you still cannot locate the parcel after 48 hours, contact us and we will help request proof of delivery from the carrier.</li>
      </ul>

      <h2 id="customs">Customs, Duties and UK VAT</h2>
      <p>We are registered for UK VAT (<strong>VAT No. GB511227635</strong>). For UK consumer orders with a goods value up to £135, UK VAT at 20% is included in the price shown at checkout.</p>
      <p>UK orders with a goods value over £135 and international orders shipped outside the UK may be subject to customs duties, import taxes, local VAT, or courier handling charges imposed by the destination country. Any such import charges are the responsibility of the customer unless otherwise stated at checkout. We are not responsible for delays caused by customs clearance.</p>

      <h2 id="returns">Returns</h2>
      <p>We accept returns of standard products, including ribbons sold in our fixed catalogue colours, widths and lengths. Please contact us before sending an item back so that we can provide the correct return address and customs-marking instructions. This process does not restrict your statutory cancellation rights.</p>

      <h2>Standard Returns ({STANDARD_RETURN_DAYS} Days) &amp; Return Destination</h2>
      <p>You may notify us that you wish to cancel or return a standard product within {STANDARD_RETURN_DAYS} calendar days after delivery, without giving a reason. You then have a further {STANDARD_RETURN_DAYS} days after notifying us to send the goods back.</p>
      <p><strong>Return Destination:</strong> Approved change-of-mind returns are posted back to our fulfilment studio in <strong>Jinan, Shandong, China</strong> (we will email you the full return address and customs instructions when you contact us). Because return parcels are sent internationally to China, please note that change-of-mind returns require tracked international return postage paid by the customer. We recommend keeping proof of postage until your refund is processed.</p>
      <p>Please keep items:</p>
      <ul>
        <li>Unused beyond the handling necessary to inspect them</li>
        <li>In their original condition</li>
        <li>In their original packaging where possible</li>
      </ul>
      <p>Reasonable inspection does not remove your statutory cancellation rights. We may reduce a refund for loss in value caused by handling beyond what is necessary to inspect the goods, where the law permits. To request a return, email <a href="mailto:song@onesilkribbon.com">song@onesilkribbon.com</a> with your order number and the items you wish to return.</p>

      <h2>Damaged or Defective Items</h2>
      <p>If your order arrives damaged or you believe the product has a quality issue, please contact us promptly at <a href="mailto:song@onesilkribbon.com">song@onesilkribbon.com</a>. Faulty, damaged or incorrectly supplied items are handled separately from change-of-mind returns. The {STANDARD_RETURN_DAYS}-day change-of-mind period and the custom / cut-to-order exclusions below do not limit your statutory rights concerning these problems.</p>
      <p>Please include:</p>
      <ul>
        <li>Your order number</li>
        <li>A description of the issue</li>
        <li>Clear photographs or videos showing the problem</li>
      </ul>
      <p>If the issue is confirmed to be a product quality problem, transit damage, or an error on our part, we will arrange a replacement or full refund — and where a return is required, we will cover the return shipping cost so you are never out of pocket for international postage.</p>

      <h2>Custom, Cut-to-Order &amp; Personalised Orders</h2>
      <p>The change-of-mind cancellation right does not apply to goods cut or made to your individual specifications or clearly personalised for you, including:</p>
      <ul>
        <li><strong>Silk fabric by the metre (cut to order):</strong> Every silk fabric order is freshly cut from the bolt to your chosen length (in 0.1 m increments) and cannot be returned for change of mind once cut. If colour or drape accuracy is critical for a larger project, we recommend ordering a 1 m sample cut first or emailing us for guidance.</li>
        <li>Ribbon cut to a bespoke length specifically requested outside our standard catalogue options</li>
        <li>Products made or altered to your individual specifications</li>
        <li>Clearly personalised products</li>
      </ul>
      <p>Choosing from our standard catalogue colours, widths or lengths does not by itself make a ribbon bespoke. Those standard products follow the {STANDARD_RETURN_DAYS}-day return policy above. Any applicable bespoke or cut-to-order exclusion does not remove your statutory rights if the goods arrive faulty, damaged, or not as described.</p>

      <h2>Exchanges</h2>
      <p>We currently do not offer direct exchanges. If you would like a different product, colour, size, or variation, please contact us regarding the available options.</p>

      <h2>Refunds</h2>
      <p>Refunds for statutory cancellations will be issued within {STANDARD_RETURN_DAYS} days after we receive the returned goods or evidence that you sent them back, whichever is earlier. Refunds are made to the original payment method unless otherwise agreed.</p>
      <p>When you cancel a whole standard order under your statutory cancellation rights, we also refund the standard outbound delivery charge. The extra cost of an upgraded delivery service is not refundable. We cover return postage where the return is required because of a confirmed product quality problem, damage before delivery or an error on our part.</p>

      <h2>Contact Us</h2>
      <p>If you have any questions about shipping, tracking, or returns, please contact us anytime. Email: <a href="mailto:song@onesilkribbon.com">song@onesilkribbon.com</a></p>
    </PolicyPage>
  )
}
