import { MarketDelivery } from '@/components/Market'
import PolicyPage from '@/components/PolicyPage'
import { pageMetadata } from '@/lib/page-metadata'
import { supabaseAdmin as supabaseServer } from '@osr/core/lib/supabase'
import { readShippingSettings } from '@/lib/read-shipping-settings'
import { marketDocument } from '@/lib/markets'
import { shippingSettingsFromApi, shippingDescription } from '@/lib/pricing'
import { STANDARD_RETURN_DAYS } from '@/lib/merchant-return-policy'
import { CHECKOUT_COUNTRIES } from '@/lib/checkout-countries'

export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'

export const metadata = pageMetadata({
  title: 'Shipping & Returns',
  description: 'Tracked air delivery dispatched within 2 business days (7–15 days transit), UK & international shipping rates, and 14-day returns on standard items.',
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

      <p>Every order from One Silk Ribbon is carefully prepared by hand in our studio — wrapped in protective tissue paper, presented on wooden spools or neatly folded according to the product type, and sealed with our studio stamp. Here is everything you need to know about delivery and returns.</p>

      <h2>Shipping</h2>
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
              <td>7–15 days (tracked air)</td>
              <td>{shippingDesc}</td>
            </tr>
            <tr>
              <td>Europe, US, Canada, Australia &amp; Rest of World</td>
              <td>Within 2 business days</td>
              <td>7–15 days (tracked air)</td>
              <td>Calculated by destination country at checkout</td>
            </tr>
          </tbody>
        </table>
      </div>

      <h2>Order Processing</h2>
      <p>Orders are usually dispatched from our studio in China within 2 business days after payment has been successfully received.</p>
      <p>Once your order has been dispatched, you will receive a shipping confirmation email containing your tracking information.</p>

      <h2>Delivery Times</h2>
      <p>Orders are shipped by tracked air delivery and typically arrive within <strong>7–15 days</strong> after dispatch.</p>
      <p>Please note that delivery times are estimates and may vary depending on the destination country, customs clearance, local postal services, weather conditions, and other circumstances beyond our control.</p>

      <h2>Tracking</h2>
      <p>All orders are shipped with tracking information. You can use the tracking number provided in your shipping confirmation email to follow the progress of your shipment.</p>
      <p>Please note that tracking information may take some time to become active after your order has been dispatched.</p>

      <h2>Customs, Duties and UK VAT</h2>
      <p>We are registered for UK VAT (<strong>VAT No. GB511227635</strong>). For UK consumer orders with a goods value up to £135, UK VAT at 20% is included in the price shown at checkout.</p>
      <p>UK orders with a goods value over £135 and international orders shipped outside the UK may be subject to customs duties, import taxes, local VAT, or courier handling charges imposed by the destination country. Any such import charges are the responsibility of the customer unless otherwise stated at checkout. We are not responsible for delays caused by customs clearance.</p>

      <h2>Returns</h2>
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
      <p>If your order arrives damaged or you believe the product has a quality issue, please contact us promptly at <a href="mailto:song@onesilkribbon.com">song@onesilkribbon.com</a>. Faulty, damaged or incorrectly supplied items are handled separately from change-of-mind returns. The {STANDARD_RETURN_DAYS}-day change-of-mind period and the bespoke-product exclusions below do not limit your statutory rights concerning these problems.</p>
      <p>Please include:</p>
      <ul>
        <li>Your order number</li>
        <li>A description of the issue</li>
        <li>Clear photographs or videos showing the problem</li>
      </ul>
      <p>If the issue is confirmed to be a product quality problem, transit damage, or an error on our part, we will arrange a replacement or full refund — and where a return is required, we will cover the return shipping cost so you are never out of pocket for international postage.</p>

      <h2>Custom and Personalised Orders</h2>
      <p>The change-of-mind cancellation right may not apply to goods made to your individual specifications or clearly personalised for you, including:</p>
      <ul>
        <li>Ribbon cut to a bespoke length specifically requested outside our standard catalogue options</li>
        <li>Products made or altered to your individual specifications</li>
        <li>Clearly personalised products</li>
      </ul>
      <p>Choosing from our standard catalogue colours, widths or lengths does not by itself make a product bespoke. Those standard products follow the {STANDARD_RETURN_DAYS}-day return policy above. Any applicable bespoke exclusion will be explained before the custom order is placed and does not remove your statutory rights if the goods are faulty or not as described.</p>

      <h2>Exchanges</h2>
      <p>We currently do not offer direct exchanges. If you would like a different product, colour, size, or variation, please contact us regarding the available options.</p>

      <h2>Refunds</h2>
      <p>Refunds for statutory cancellations will be issued within {STANDARD_RETURN_DAYS} days after we receive the returned goods or evidence that you sent them back, whichever is earlier. Refunds are made to the original payment method unless otherwise agreed.</p>
      <p>When you cancel a whole standard order under your statutory cancellation rights, we also refund the standard outbound delivery charge. The extra cost of an upgraded delivery service is not refundable. We cover return postage where the return is required because of a confirmed product quality problem, damage before delivery or an error on our part.</p>

      <h2>Contact Us</h2>
      <p>If you have any questions about shipping or returns, please contact us before placing a return request. Email: <a href="mailto:song@onesilkribbon.com">song@onesilkribbon.com</a></p>
    </PolicyPage>
  )
}
