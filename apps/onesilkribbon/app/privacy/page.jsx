import Link from 'next/link'
import PolicyPage from '@/components/PolicyPage'
import { pageMetadata } from '@/lib/page-metadata'

export const metadata = pageMetadata({
  title: 'Privacy Policy',
  description: 'How One Silk Ribbon (Jinan Yuanmi Trading Co., Ltd.) collects, uses and protects your personal data under UK GDPR.',
  path: '/privacy',
})

export default function PrivacyPolicy() {
  return (
    <PolicyPage title="Privacy Policy" path="/privacy">
      <h1>Privacy Policy</h1>
      <p className="updated">Last updated: December 2026</p>

      <p>One Silk Ribbon (&ldquo;we&rdquo;, &ldquo;us&rdquo;, &ldquo;our&rdquo;) is committed to protecting your personal data. This policy explains what information we collect, how we use it, and your rights under UK GDPR and the Data Protection Act 2018.</p>

      <h2>1. Who We Are (Data Controller)</h2>
      <p>
        The data controller responsible for your personal data is <strong>Jinan Yuanmi Trading Co., Ltd.</strong> (济南圆咪商贸有限公司, Unified Social Credit Code: <code>91370112MAK5FTY3X3</code>), trading as <strong>One Silk Ribbon</strong> at <a href="https://onesilkribbon.com">onesilkribbon.com</a>.
      </p>
      <p>
        <strong>Registered Address:</strong> No. 145A5, Weidong Village, Dongjia Subdistrict, Licheng District, Jinan, Shandong, China<br />
        <strong>UK VAT Registration No.:</strong> GB511227635<br />
        <strong>Privacy Contact:</strong> <a href="mailto:song@onesilkribbon.com">song@onesilkribbon.com</a>
      </p>

      <h2>2. Data We Collect</h2>
      <p>When you place an order or create an account, we may collect:</p>
      <ul>
        <li>Name, email address, delivery address and phone number</li>
        <li>Payment information (processed securely by Stripe — we never store card details)</li>
        <li>Order history and preferences</li>
        <li>IP address, browser and device information for fraud prevention and security</li>
        <li>Account details when you sign in with Google, such as your name, email address and profile information that Google shares with us</li>
        <li>Technical error and performance diagnostics collected when something goes wrong on the site, so we can detect and fix problems</li>
      </ul>
      <p>If you sign up to our newsletter, we collect your email address only.</p>

      <h2>3. How We Use Your Data</h2>
      <ul>
        <li>To process and fulfil your orders</li>
        <li>To send order confirmations and shipping updates</li>
        <li>To respond to customer service enquiries</li>
        <li>To send marketing emails (only with your consent — you may unsubscribe at any time)</li>
        <li>To analyse how visitors use our site, only where you have accepted analytics cookies</li>
        <li>To monitor errors and performance, improve our website and services, and keep the site secure</li>
        <li>To comply with legal obligations</li>
      </ul>

      <h2>4. Legal Basis for Processing</h2>
      <p>We process your data on the following legal bases: <strong>contract performance</strong> (to fulfil your order), <strong>legitimate interests</strong> (fraud prevention, security, error and performance monitoring, site improvement), and <strong>consent</strong> (marketing emails and analytics cookies). You can withdraw consent at any time.</p>

      <h2>5. Sharing Your Data</h2>
      <p>We share your data only where necessary, with the following service providers and authorities:</p>
      <ul>
        <li><strong>Payment processor</strong> — Stripe (PCI-DSS compliant)</li>
        <li><strong>Delivery couriers</strong> — Royal Mail and international carriers, for delivery purposes only</li>
        <li><strong>Website hosting</strong> — Contabo GmbH, which provides the virtual private server (VPS) that hosts our storefront and serves web requests securely</li>
        <li><strong>Database and authentication</strong> — Supabase, which hosts our database and provides account authentication services</li>
        <li><strong>Email service provider</strong> — Resend, which delivers transactional and marketing emails on our behalf</li>
        <li><strong>Google</strong> — Google Sign-In when you choose to sign in with Google to access your account; and Google Analytics 4 to understand site usage, which is loaded only after you accept analytics cookies</li>
        <li><strong>Pinterest</strong> — Pinterest Tag to measure visits and basket interactions from Pinterest Pins and shopping catalogue links, loaded only after you accept analytics cookies</li>
        <li><strong>Error and performance monitoring</strong> — Sentry, which helps us detect, diagnose and fix errors and performance problems on the site</li>
        <li><strong>Legal and tax authorities</strong> — if required by law (including HMRC VAT compliance)</li>
      </ul>
      <p>We never sell your personal data to third parties.</p>

      <h2>6. International Data Transfers</h2>
      <p>Our fulfilment studio is located in China, and several of our service providers (including Contabo, Supabase, Stripe, Resend, Google and Sentry) process data in jurisdictions outside the United Kingdom, including the European Economic Area and the United States. Where personal data is transferred outside the UK, we rely on UK adequacy regulations, the UK International Data Transfer Agreement (IDTA), Standard Contractual Clauses (SCCs), or contract necessity to fulfil your order, together with technical and organisational safeguards such as TLS encryption and strict access controls.</p>

      <h2>7. Data Retention</h2>
      <p>We retain order and payment records for 7 years for tax, accounting and legal compliance. Newsletter subscriptions are held until you unsubscribe. Unsubscribe links carry only a random token; the server-side token-to-email mapping is kept so the link can be honoured and is deleted if you request erasure of your data. You may request deletion of your account at any time.</p>
      <p>Operational logs have shorter, automatic retention limits:</p>
      <ul>
        <li><strong>Subscription rate-limit records</strong> (email address and attempt time) are deleted after 48 hours.</li>
        <li><strong>Subscription verification requests</strong> (email address, verification token and timestamps) are deleted after 30 days once the verification email has been sent or the verification token has expired; verification tokens expire after 24 hours.</li>
        <li><strong>Email delivery logs</strong> (recipient address, subject, error details, email type, delivery status, related order number and timestamps): after 12 months we clear the subject and error details; after 24 months we replace the recipient email address with the placeholder <code>deleted-customer@invalid</code>. The email type, delivery status, related order number and timestamps are retained for operational statistics and order history.</li>
      </ul>
      <p>These operational log cleanups run automatically once a day as a scheduled privacy task and can also be triggered manually by the site administrator. They do not delete orders, payment evidence or administrative audit logs. Other records are not automatically deleted.</p>

      <h2>8. Your Rights</h2>
      <p>Under UK GDPR, you have the right to:</p>
      <ul>
        <li>Access the personal data we hold about you</li>
        <li>Correct inaccurate data</li>
        <li>Request deletion (&ldquo;right to be forgotten&rdquo;)</li>
        <li>Object to or restrict processing</li>
        <li>Data portability</li>
        <li>Withdraw consent at any time</li>
      </ul>
      <p>To exercise any of these rights, email <a href="mailto:song@onesilkribbon.com">song@onesilkribbon.com</a>. You also have the right to lodge a complaint with the <a href="https://ico.org.uk" target="_blank" rel="noopener noreferrer">ICO (Information Commissioner&rsquo;s Office)</a>.</p>

      <h2>9. Cookies and Local Storage</h2>
      <p>We store your basket, language/market preferences, welcome-offer state and your cookie consent choice in your browser&apos;s local storage rather than in cookies. With your consent, we load Google Analytics 4, which sets cookies such as <code>_ga</code> and <code>_ga_&lt;container-id&gt;</code> to help us understand how visitors use the site; if you decline or withdraw consent, Google Analytics 4 is not loaded. We use Sentry for error and performance monitoring, which does not use advertising cookies. See our <Link href="/cookies">Cookie Policy</Link> for full details, including how to change or withdraw your consent using the Cookie settings button in the footer.</p>

      <h2>10. Changes to This Policy</h2>
      <p>We may update this policy from time to time. The &ldquo;last updated&rdquo; date at the top of this page will reflect any changes. Continued use of our site after changes constitutes acceptance.</p>
    </PolicyPage>
  )
}
