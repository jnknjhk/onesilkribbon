import Link from 'next/link'
import PolicyPage from '@/components/PolicyPage'
import { pageMetadata } from '@/lib/page-metadata'
import { STANDARD_RETURN_DAYS } from '@/lib/merchant-return-policy'

export const metadata = pageMetadata({
  title: 'Terms & Conditions',
  description: 'Terms and conditions for purchasing mulberry silk ribbons and fabrics from One Silk Ribbon (Jinan Yuanmi Trading Co., Ltd.).',
  path: '/terms',
})

export default function Terms() {
  return (
    <PolicyPage title="Terms & Conditions" path="/terms">
      <h1>Terms &amp; Conditions</h1>
      <p className="updated">Last updated: December 2026</p>

      <p>Please read these terms carefully before placing an order with One Silk Ribbon. By purchasing from us, you agree to these terms.</p>

      <h2>1. About Us</h2>
      <p>
        This website (<a href="https://onesilkribbon.com">onesilkribbon.com</a>) is operated by <strong>Jinan Yuanmi Trading Co., Ltd.</strong> (济南圆咪商贸有限公司, Unified Social Credit Code: <code>91370112MAK5FTY3X3</code>), trading as <strong>One Silk Ribbon</strong>.<br />
        <strong>Registered Address:</strong> No. 145A5, Weidong Village, Dongjia Subdistrict, Licheng District, Jinan, Shandong, China<br />
        <strong>UK VAT Registration No.:</strong> GB511227635<br />
        <strong>Customer Support:</strong> <a href="mailto:song@onesilkribbon.com">song@onesilkribbon.com</a>
      </p>

      <h2>2. Ordering &amp; Pricing</h2>
      <p>All orders are subject to stock availability and payment verification. A binding contract between you and us is formed when we confirm payment and send your order confirmation email (or dispatch your items). If an item is unavailable or listed at an obvious pricing error, we may cancel the order prior to dispatch and issue a full refund to your original payment method.</p>
      <p>Base catalogue prices are set in GBP (£), and orders are charged directly in your selected currency at checkout (including GBP, USD, EUR, CAD, AUD and other supported currencies shown in the region selector). For UK consumer orders with a goods value up to £135, prices include UK VAT at 20% (UK VAT No. GB511227635). Orders exceeding £135 or shipped outside the UK may be subject to local import VAT, customs duties or handling fees payable upon arrival. We reserve the right to update prices at any time prior to order acceptance.</p>

      <h2>3. Payment</h2>
      <p>We accept payment via Stripe using major debit and credit cards (Visa, Mastercard, American Express), Apple Pay, Google Pay, Link, Klarna and eligible local payment methods where available for your currency. All transactions are processed securely. We do not store any card details.</p>

      <h2>4. Delivery</h2>
      <p>Orders are shipped from our studio in China and are usually dispatched within 2 business days of payment being received. Orders are shipped by tracked air delivery and typically arrive within 7–15 business days of dispatch. Delivery timescales are estimates and not guaranteed — we are not liable for delays caused by customs clearance, local postal services, or circumstances beyond our control.</p>
      <p>Risk of loss and responsibility for items pass to you upon physical delivery to you or a person nominated by you to receive them.</p>

      <h2>5. Returns &amp; Refunds</h2>
      <p>You may notify us that you wish to cancel or return standard products, including fixed catalogue ribbon options, within {STANDARD_RETURN_DAYS} calendar days after delivery. You then have a further {STANDARD_RETURN_DAYS} days to send them back. Please contact us for return instructions; prior approval is not a condition of exercising your statutory cancellation rights.</p>
      <p>Approved returns are posted back to our fulfilment studio in China (full return address and customs-declaration instructions are provided by email upon return request). Return postage is at your expense for change-of-mind returns unless the item is faulty, damaged or supplied in error.</p>
      <p>Goods made to your individual specifications or clearly personalised for you may be excluded from change-of-mind returns. Choosing from standard catalogue colours, widths or lengths does not by itself make an item bespoke. These exclusions and the standard return period do not limit your statutory rights regarding faulty, damaged or incorrectly supplied goods.</p>
      <p>To initiate a return, email <a href="mailto:song@onesilkribbon.com">song@onesilkribbon.com</a> with your order number. For statutory cancellations, refunds are issued within {STANDARD_RETURN_DAYS} days after we receive the returned goods or evidence of return, whichever is earlier. Standard outbound delivery is refunded when a whole standard order is cancelled under statutory cancellation rights. See our <Link href="/shipping-returns">Shipping &amp; Returns</Link> page for full details.</p>

      <h2>6. Product Descriptions</h2>
      <p>We make every effort to ensure product descriptions, colours and images are accurate. However, due to the handcrafted and small-batch dyed nature of our silk products, slight variations in colour and texture are inherent and not considered defects.</p>

      <h2>7. Intellectual Property</h2>
      <p>All content on this website — including text, photographs, logos and design — is owned by or licensed to Jinan Yuanmi Trading Co., Ltd. (One Silk Ribbon) and protected by copyright. You may not reproduce or use any content for commercial purposes without prior written permission.</p>

      <h2>8. Limitation of Liability</h2>
      <p>Nothing in these terms limits or excludes our liability for death or personal injury caused by our negligence, for fraud or fraudulent misrepresentation, or for any other liability that cannot lawfully be excluded or limited under applicable law (including your statutory rights as a consumer under the UK Consumer Rights Act 2015). Subject to the foregoing, we are not responsible for business losses or indirect losses that were not reasonably foreseeable when the contract was formed.</p>

      <h2>9. Governing Law</h2>
      <p>These terms are governed by the laws of England and Wales. If you are a consumer living in Scotland or Northern Ireland, you may also bring legal proceedings in your local courts, and nothing in these terms deprives you of mandatory consumer protections in your country of residence.</p>

      <h2>10. Changes to These Terms</h2>
      <p>We may update these terms from time to time. The version in force at the time you place an order applies to that order.</p>
    </PolicyPage>
  )
}
