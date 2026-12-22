const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')

test('privacy policy discloses the real processors, local storage and the studio email', () => {
  const page = read('app/privacy/page.jsx')
  for (const term of [
    'Last updated: December 2026',
    'Google Analytics 4',
    'Google Sign-In',
    'Sentry',
    'Supabase',
    'Resend',
    'local storage',
    'Cookie settings',
    'song@onesilkribbon.com',
  ]) {
    assert.ok(page.includes(term), `privacy policy is missing: ${term}`)
  }
  assert.doesNotMatch(page, /hello@onesilkribbon\.com|orders@onesilkribbon\.com/)
  assert.match(page, /mailto:song@onesilkribbon\.com/)
  assert.match(page, /with your consent/i)
  assert.match(page, /if you decline or withdraw consent, Google Analytics 4 is not loaded/i)
})

test('root layout serializes organization structured data through safeJsonLd', () => {
  const layout = read('app/layout.jsx')
  assert.match(layout, /import \{ safeJsonLd \} from '@\/lib\/safe-json-ld'/)
  assert.match(layout, /__html: safeJsonLd\(organizationSchema\)/)
  assert.doesNotMatch(layout, /JSON\.stringify\(organizationSchema\)/)
})

test('unsubscribe page opts out of referrers and analytics stays disabled on that route', () => {
  const page = read('app/unsubscribe/page.jsx')
  assert.match(page, /robots: \{ index: false, follow: false \}/)
  assert.match(page, /referrer: 'no-referrer'/)

  const source = read('lib/storefront-analytics.js')
  const analytics = new Function('hasConsented', 'gbpToPence', 'merchantVariantAttributes', 'window',
    source.replace(/^import .*$/gm, '').replace(/^export /gm, '') +
      '; return { isPrivateAnalyticsPath, GA_ID }'
  )(() => true, value => Math.round(Number(value) * 100), () => ({}), { location: { pathname: '/unsubscribe' } })
  for (const pathname of ['/unsubscribe', '/unsubscribe/confirm', '/api/unsubscribe']) {
    assert.equal(analytics.isPrivateAnalyticsPath(pathname), true, pathname)
  }
  assert.equal(analytics.isPrivateAnalyticsPath('/collections/silk-fabric/silk-chiffon'), false)
  assert.match(read('components/Analytics.jsx'), /if \(!consented \|\| privatePage\) return null/)
})

function consentHarness({ initial = {}, denyStorage = false } = {}) {
  const store = new Map(Object.entries(initial))
  const events = []
  class FakeEvent { constructor(type) { this.type = type } }
  const localStorage = {
    getItem(key) {
      if (denyStorage) throw new Error('Storage denied')
      return store.has(key) ? store.get(key) : null
    },
    setItem(key, value) {
      if (denyStorage) throw new Error('Storage denied')
      store.set(key, String(value))
    },
  }
  const window = { dispatchEvent: event => events.push(event.type) }
  const source = read('lib/consent.js').replace(/^export /gm, '')
  const api = new Function('localStorage', 'window', 'Event',
    source + '; return { CONSENT_KEY, CONSENT_EVENT, CONSENT_VERSION, readConsent, hasConsented, hasConsentChoice, needsConsentPrompt, setConsent }'
  )(localStorage, window, FakeEvent)
  return { ...api, store, events }
}

test('consent keeps legacy accepted values working and treats version mismatches as stale', () => {
  const legacy = consentHarness({ initial: { osr_cookie_consent: 'accepted' } })
  assert.equal(legacy.CONSENT_KEY, 'osr_cookie_consent')
  assert.equal(legacy.CONSENT_EVENT, 'osr-consent-change')
  assert.deepEqual(legacy.readConsent(), { value: 'accepted', ts: null, version: null })
  assert.equal(legacy.hasConsented(), true)
  assert.equal(legacy.hasConsented(legacy.CONSENT_VERSION), false)
  assert.equal(legacy.needsConsentPrompt(), true)

  const declinedLegacy = consentHarness({ initial: { osr_cookie_consent: 'declined' } })
  assert.equal(declinedLegacy.hasConsented(), false)
  assert.equal(declinedLegacy.readConsent().value, 'declined')

  const stale = consentHarness({ initial: {
    osr_cookie_consent: JSON.stringify({ value: 'accepted', ts: 1, version: 'old' }),
  } })
  assert.equal(stale.hasConsented(), true)
  assert.equal(stale.hasConsented(stale.CONSENT_VERSION), false)
  assert.equal(stale.needsConsentPrompt(), true)
})

test('setConsent stores value, timestamp and version, re-prompts on version changes and dispatches the event', () => {
  const consent = consentHarness()
  assert.equal(consent.hasConsented(), false)
  assert.equal(consent.needsConsentPrompt(), true)
  const before = Date.now()
  consent.setConsent('accepted')
  const record = JSON.parse(consent.store.get(consent.CONSENT_KEY))
  assert.equal(record.value, 'accepted')
  assert.equal(record.version, consent.CONSENT_VERSION)
  assert.ok(Number.isFinite(record.ts) && record.ts >= before && record.ts <= Date.now())
  assert.deepEqual(consent.events, [consent.CONSENT_EVENT])
  assert.equal(consent.hasConsented(), true)
  assert.equal(consent.hasConsented(consent.CONSENT_VERSION), true)
  assert.equal(consent.hasConsentChoice(), true)
  assert.equal(consent.needsConsentPrompt(), false)

  consent.setConsent('declined')
  assert.equal(consent.hasConsented(), false)
  assert.equal(consent.hasConsentChoice(), true)
  assert.equal(consent.needsConsentPrompt(), false)

  consent.setConsent('accepted', { ts: 123, version: 'next' })
  assert.deepEqual(consent.readConsent(), { value: 'accepted', ts: 123, version: 'next' })
  assert.equal(consent.hasConsented('next'), true)
  assert.equal(consent.hasConsented(consent.CONSENT_VERSION), false)
  assert.equal(consent.needsConsentPrompt('next'), false)
  assert.equal(consent.needsConsentPrompt(), true)

  consent.setConsent('unknown')
  assert.equal(consent.readConsent().version, 'next', 'invalid values do not overwrite the stored choice')
})

test('corrupt consent data or denied storage fails closed without throwing', () => {
  for (const raw of ['{', 'null', '[]', '{"value":"maybe"}', '"other"']) {
    const corrupt = consentHarness({ initial: { osr_cookie_consent: raw } })
    assert.equal(corrupt.readConsent(), null, raw)
    assert.equal(corrupt.hasConsented(), false, raw)
    assert.equal(corrupt.hasConsentChoice(), false, raw)
    assert.equal(corrupt.needsConsentPrompt(), true, raw)
  }
  const denied = consentHarness({ denyStorage: true })
  assert.equal(denied.readConsent(), null)
  assert.equal(denied.hasConsented(), false)
  assert.doesNotThrow(() => denied.setConsent('accepted'))
  assert.deepEqual(denied.events, [denied.CONSENT_EVENT])
})

test('privacy and cookie policies match the current Stripe-only checkout and VPS hosting', () => {
  const privacy = read('app/privacy/page.jsx')
  const cookies = read('app/cookies/page.jsx')
  for (const page of [privacy, cookies]) {
    assert.doesNotMatch(page, /PayPal/)
    assert.doesNotMatch(page, /Vercel/)
  }
  assert.match(privacy, /processed securely by Stripe/)
  assert.match(privacy, /Payment processor<\/strong> — Stripe/)
  assert.match(privacy, /Contabo GmbH/)
  assert.ok(privacy.includes('including Contabo, Supabase, Stripe, Resend, Google and Sentry'))
  assert.match(cookies, /Stripe<\/strong> — fraud prevention and secure card payment processing/)
})
