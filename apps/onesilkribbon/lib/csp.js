// Per-request CSP nonce helpers for the Next 16 Proxy entry.
// The policy starts as Content-Security-Policy-Report-Only so the site can
// collect real-world violation signals before enforcing. Next.js reads the
// report-only request header (including its nonce) and applies matching nonces
// to its own framework scripts/styles. Static page shell and JSON-LD scripts
// do not read request headers; style elements are nonce-gated while inline
// style attributes remain explicitly allowed via style-src-attr.
import { resolveSentryDsn } from './sentry-dsn.js'

const NONCE_PATTERN = /^[A-Za-z0-9+/_-]+={0,2}$/

function originOf(value) {
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.origin
  } catch { /* ignore invalid optional origins */ }
  return ''
}

export function createCspNonce() {
  return Buffer.from(crypto.randomUUID()).toString('base64')
}

export function buildContentSecurityPolicy({
  nonce,
  dev = false,
  reportOnly = true,
  supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL,
  sentryDsn = process.env.NEXT_PUBLIC_SENTRY_DSN,
} = {}) {
  if (typeof nonce !== 'string' || !NONCE_PATTERN.test(nonce)) {
    throw new TypeError('A valid CSP nonce is required')
  }
  const connect = [
    "'self'",
    'https://www.googletagmanager.com',
    'https://*.google-analytics.com',
    'https://*.analytics.google.com',
    'https://s.pinimg.com',
    'https://ct.pinterest.com',
    'https://*.ingest.sentry.io',
    'https://*.ingest.de.sentry.io',
    'https://*.ingest.us.sentry.io',
  ]
  for (const origin of [originOf(supabaseUrl), originOf(resolveSentryDsn(sentryDsn))]) {
    if (origin && !connect.includes(origin)) connect.push(origin)
  }
  if (dev) connect.push('ws:', 'wss:')
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    // Style elements must come from self or a nonce-tagged stylesheet; inline
    // style attributes used by React components stay allowed in Report-Only.
    `style-src-elem 'self' 'nonce-${nonce}'`,
    "style-src-attr 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    "media-src 'self' blob:",
    `connect-src ${connect.join(' ')}`,
    "frame-src 'self' https://www.paypal.com https://*.paypal.com",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    // Browsers reject upgrade-insecure-requests inside Report-Only policies and
    // log a console error on every page; emit it only when enforcing CSP.
    ...(dev || reportOnly ? [] : ['upgrade-insecure-requests']),
  ].join('; ')
}

export function cspHeaderName() {
  return 'Content-Security-Policy-Report-Only'
}

// Enforced baseline CSP safe for both ISR cached pages and dynamic pages:
// blocks clickjacking, plugin/object injection, <base> hijacking, cross-origin
// form submission, and HTTP downgrade without colliding with cached ISR script
// nonces or third-party analytics/payment SDKs.
export function buildBaselineContentSecurityPolicy({ dev = false } = {}) {
  return [
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    "frame-src 'self' https://www.paypal.com https://*.paypal.com https://js.stripe.com https://hooks.stripe.com",
    ...(dev ? [] : ['upgrade-insecure-requests']),
  ].join('; ')
}

const DYNAMIC_NONCE_PREFIXES = [
  '/admin',
  '/admin-login',
  '/account',
  '/checkout',
  '/login',
  '/auth',
  '/order-confirmed',
  '/track-order',
  '/unsubscribe',
  '/products',
]

// Only emit per-request nonce CSP Report-Only on dynamic (non-ISR) routes where
// Next.js renders fresh HTML per request so the header nonce actually matches
// the HTML script nonces instead of causing false-positive mismatches on ISR hits.
export function shouldEmitNonceCspReportOnly(pathname) {
  const path = String(pathname || '')
  if (!path || path === '/api' || path.startsWith('/api/')) return false
  for (const prefix of DYNAMIC_NONCE_PREFIXES) {
    if (path === prefix || path.startsWith(prefix + '/')) return true
  }
  // Product detail pages (/collections/<slug>/<productSlug>) are dynamic
  // (read ?sku= and ?market=), excluding /collections/silk-fabric/types/<type> (ISR).
  if (/^\/collections\/[^/]+\/[^/]+$/.test(path)) return true
  return false
}

export function buildCspRequestHeaders(nonce, options = {}) {
  const value = buildContentSecurityPolicy({ nonce, ...options })
  return {
    value,
    headers: {
      'content-security-policy-report-only': value,
      'x-nonce': nonce,
    },
  }
}
