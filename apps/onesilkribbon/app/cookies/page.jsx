import Link from 'next/link'
import PolicyPage from '@/components/PolicyPage'
import CookieSettingsButton from '@/components/CookieSettingsButton'
import { GA_ID, PINTEREST_TAG_ID } from '@/lib/storefront-analytics'
import { pageMetadata } from '@/lib/page-metadata'

export const metadata = pageMetadata({
  title: 'Cookie Policy',
  description: 'How One Silk Ribbon uses cookies and browser storage on onesilkribbon.com, and how to manage your preferences.',
  path: '/cookies',
})

const MEASUREMENT_ID = GA_ID || 'G-D48ERTWL0R'
const PINTEREST_ID = PINTEREST_TAG_ID || '2613048201876'

export default function CookiePolicy() {
  return (
    <PolicyPage title="Cookie Policy" path="/cookies">
      <h1>Cookie Policy</h1>
      <p className="updated">Last updated: December 2026</p>

      <p>This policy explains how One Silk Ribbon (operated by Jinan Yuanmi Trading Co., Ltd.) uses cookies and browser storage when you visit <a href="https://onesilkribbon.com">onesilkribbon.com</a>.</p>

      <h2>What Are Cookies and Local Storage?</h2>
      <p>Cookies are small text files stored on your device when you visit a website, and browser local storage allows websites to save essential preferences locally without sending them on every network request. Together, they keep your basket intact and — only with your consent — help us understand how visitors use the site.</p>

      <h2>Cookies and Browser Storage We Use</h2>

      <h3>1. Strictly Necessary Storage &amp; Essential Cookies</h3>
      <p>These are required for the website to function and cannot be switched off.</p>
      <div className="policy-table-wrap">
        <table className="policy-table">
          <thead>
            <tr>
              <th>Key / Provider</th>
              <th>Type</th>
              <th>Purpose</th>
              <th>Duration</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><code>osr-cart</code></td>
              <td>Browser local storage</td>
              <td>Remembers items and quantities in your shopping basket</td>
              <td>Until cleared or checkout completed</td>
            </tr>
            <tr>
              <td><code>osr-cookie-consent</code></td>
              <td>Browser local storage</td>
              <td>Records your cookie consent choice so we respect your preference</td>
              <td>Persistent until updated</td>
            </tr>
            <tr>
              <td><code>osr-language-v1</code> &amp; <code>osr-market-v1</code></td>
              <td>Browser local storage</td>
              <td>Remembers your chosen display language, delivery region and display currency</td>
              <td>Persistent until changed</td>
            </tr>
            <tr>
              <td><code>osr_popup</code></td>
              <td>Browser local storage</td>
              <td>Remembers whether you dismissed or claimed the welcome offer so it does not repeat</td>
              <td>Persistent</td>
            </tr>
            <tr>
              <td><code>sb-*</code> (Supabase Auth)</td>
              <td>First-party HTTP cookie</td>
              <td>Maintains your authenticated session when you sign in to your account</td>
              <td>Session / token refresh window</td>
            </tr>
          </tbody>
        </table>
      </div>

      <h3>2. Payment Cookies</h3>
      <p>Set by our payment provider when you proceed to checkout. These are strictly necessary to process your payment securely and prevent fraud.</p>
      <ul>
        <li><strong>Stripe</strong> — fraud prevention and secure card payment processing</li>
      </ul>

      <h3>3. Analytics &amp; Measurement Cookies (Optional — Consent Required)</h3>
      <p>These help us understand how visitors interact with our site so we can improve it. We only load analytics with your consent — if you decline or withdraw consent, Google Analytics 4 and the Pinterest Tag are not loaded.</p>
      <ul>
        <li><strong>Google Analytics 4 (GA4)</strong> — measurement ID <code>{MEASUREMENT_ID}</code>, provided by Google LLC. Sets first-party cookies such as <code>_ga</code> and <code>_ga_&lt;container-id&gt;</code>, which distinguish visitors and sessions and usually remain on your device for up to 2 years.</li>
        <li><strong>Pinterest Tag</strong> — tag ID <code>{PINTEREST_ID}</code>, provided by Pinterest, Inc. Sets first-party measurement cookies such as <code>_pinterest_ct_ua</code> and <code>_epik</code> to understand visits and basket interactions from Pinterest Pins and shopping catalogue links, usually retained for up to 1 year.</li>
      </ul>
      <p>Google and Pinterest process this measurement data on our behalf only when you accept cookies. See <a href="https://policies.google.com/privacy" target="_blank" rel="noopener noreferrer">Google&apos;s Privacy Policy</a> and <a href="https://policy.pinterest.com/en-gb/privacy-policy" target="_blank" rel="noopener noreferrer">Pinterest&apos;s Privacy Policy</a> for details. We also use Sentry for error and performance monitoring so we can detect and fix problems with the site (without setting advertising cookies); see our <Link href="/privacy">Privacy Policy</Link> for more information about the providers we use.</p>

      <h2>Managing Your Cookie Preferences</h2>
      <p>You can change or withdraw your cookie consent at any time using the button below or the &ldquo;Cookie settings&rdquo; button in the footer of every page. This reopens the cookie banner so you can accept or decline analytics cookies again; if you decline, Google Analytics 4 will not be loaded on subsequent pages. You can also clear cookies and local storage via your browser settings — please note that clearing essential storage may empty your basket or sign you out.</p>
      <p style={{ marginTop: 18 }}>
        <CookieSettingsButton />
      </p>

      <h2>Changes to This Policy</h2>
      <p>We may update this policy from time to time. Please check back periodically for the latest version.</p>

      <h2>Contact</h2>
      <p>If you have any questions about our use of cookies, email us at <a href="mailto:song@onesilkribbon.com">song@onesilkribbon.com</a>.</p>
    </PolicyPage>
  )
}
