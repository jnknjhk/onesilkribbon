import 'server-only'

export const PAYPAL_BASE = process.env.PAYPAL_MODE === 'live'
  ? 'https://api-m.paypal.com'
  : 'https://api-m.sandbox.paypal.com'

const TOKEN_SAFETY_MARGIN_MS = 60 * 1000
const DEFAULT_TOKEN_TTL_MS = 8 * 60 * 1000
let cachedToken = null
let cachedTokenExpiresAt = 0
let inFlightToken = null

async function fetchPayPalToken() {
  const credentials = Buffer.from(`${process.env.NEXT_PUBLIC_PAYPAL_CLIENT_ID}:${process.env.PAYPAL_SECRET}`).toString('base64')
  const response = await fetch(`${PAYPAL_BASE}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: `Basic ${credentials}`,
    },
    body: 'grant_type=client_credentials',
    signal: AbortSignal.timeout(15000),
  })
  const data = await response.json()
  if (!response.ok || !data.access_token) throw new Error('PayPal authentication failed')
  const expiresInSec = Number(data.expires_in)
  const ttlMs = Number.isFinite(expiresInSec) && expiresInSec > 120
    ? expiresInSec * 1000 - TOKEN_SAFETY_MARGIN_MS
    : DEFAULT_TOKEN_TTL_MS
  cachedToken = data.access_token
  cachedTokenExpiresAt = Date.now() + ttlMs
  return data.access_token
}

export async function getPayPalToken() {
  if (cachedToken && Date.now() < cachedTokenExpiresAt) {
    return cachedToken
  }
  if (!inFlightToken) {
    inFlightToken = fetchPayPalToken().finally(() => {
      inFlightToken = null
    })
  }
  return inFlightToken
}
