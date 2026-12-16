// Per-request CSP nonce helpers for the Next 16 Proxy entry.
// The policy starts as Content-Security-Policy-Report-Only so the site can
// collect real-world violation signals before enforcing. Next.js reads the
// report-only request header (including its nonce) and applies matching nonces
// to its own framework scripts; our JSON-LD scripts read x-nonce from headers.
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
    'https://*.ingest.sentry.io',
    'https://*.ingest.de.sentry.io',
  ]
  for (const origin of [originOf(supabaseUrl), originOf(sentryDsn)]) {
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
    // Legacy pages/components still render inline <style> blocks; scripts stay
    // nonce + strict-dynamic gated while styles are reported separately.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    "media-src 'self' blob:",
    `connect-src ${connect.join(' ')}`,
    "frame-src 'self' https://www.paypal.com https://*.paypal.com",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    ...(dev ? [] : ['upgrade-insecure-requests']),
  ].join('; ')
}

export function cspHeaderName() {
  return 'Content-Security-Policy-Report-Only'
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
