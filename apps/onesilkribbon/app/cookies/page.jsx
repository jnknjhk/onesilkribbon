import Link from 'next/link'
import PolicyPage from '@/components/PolicyPage'
import { pageMetadata } from '@/lib/page-metadata'

export const metadata = pageMetadata({
  title: 'Cookie Policy',
  description: 'How One Silk Ribbon uses cookies on its website.',
  path: '/cookies',
})

export default function CookiePolicy() {
  return (
    <PolicyPage>
      <h1>Cookie Policy</h1>
      <p className="updated">Last updated: December 2026</p>

      <p>This policy explains how One Silk Ribbon uses cookies and similar technologies when you visit <a href="https://onesilkribbon.com">onesilkribbon.com</a>.</p>

      <h2>What Are Cookies?</h2>
      <p>Cookies are small text files stored on your device when you visit a website. They help the site remember your preferences and understand how you use it.</p>

      <h2>Cookies We Use</h2>

      <h2>Essential Cookies</h2>
      <p>These are required for the website to function and cannot be switched off.</p>
      <ul>
        <li><strong>Basket / Cart</strong> — remembers the items you have added to your basket (stored in your browser&apos;s local storage, not a cookie)</li>
        <li><strong>Session</strong> — maintains your session while you browse</li>
        <li><strong>Cookie consent</strong> — records your cookie choice in your browser&apos;s local storage (not a cookie)</li>
      </ul>

      <h2>Analytics Cookies</h2>
      <p>These help us understand how visitors interact with our site so we can improve it. We only load analytics with your consent — if you decline or withdraw consent, Google Analytics 4 is not loaded.</p>
      <ul>
        <li><strong>Google Analytics 4 (GA4)</strong> — measurement ID G-D48ERTWL0R, provided by Google LLC. Sets first-party cookies such as <code>_ga</code> and <code>_ga_&lt;container-id&gt;</code>, which distinguish visitors and sessions and usually remain on your device for up to 2 years.</li>
      </ul>
      <p>Google processes this analytics data on our behalf. See <a href="https://policies.google.com/privacy" target="_blank" rel="noopener noreferrer">Google&apos;s Privacy Policy</a> for details. We also use Sentry for error and performance monitoring so we can detect and fix problems with the site; see our <Link href="/privacy">Privacy Policy</Link> for more information about the providers we use.</p>

      <h2>Payment Cookies</h2>
      <p>Set by our payment providers when you proceed to checkout. These are strictly necessary to process your payment securely.</p>
      <ul>
        <li><strong>PayPal</strong> — fraud prevention and session management</li>
        <li><strong>Stripe</strong> — fraud prevention and payment processing</li>
      </ul>

      <h2>Managing Cookies</h2>
      <p>You can change or withdraw your cookie consent at any time using the Cookie settings button in the footer of every page. This reopens the cookie banner so you can accept or decline analytics cookies again; if you decline, Google Analytics 4 will not be loaded on subsequent pages. You can also delete existing cookies via your browser settings — please note that disabling essential cookies may affect how the site works.</p>

      <h2>Changes to This Policy</h2>
      <p>We may update this policy from time to time. Please check back periodically for the latest version.</p>

      <h2>Contact</h2>
      <p>If you have any questions about our use of cookies, email us at <a href="mailto:song@onesilkribbon.com">song@onesilkribbon.com</a>.</p>
    </PolicyPage>
  )
}
