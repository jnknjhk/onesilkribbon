import { createHmac } from 'node:crypto'
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { clientIpKey as sharedClientIpKey } from './client-ip.js'

const IP_WINDOW_SECONDS = 10 * 60
const EMAIL_WINDOW_SECONDS = 45 * 60
const ANONYMOUS_IP_LIMIT = 5
const AUTHENTICATED_IP_LIMIT = 10
const EMAIL_LIMIT = 5

function secret() {
  const value = process.env.CHECKOUT_RATE_SALT || process.env.SUPABASE_SERVICE_KEY
  if (!value) throw new Error('Checkout rate limiting requires CHECKOUT_RATE_SALT or SUPABASE_SERVICE_KEY')
  return value
}

function fingerprint(value) {
  return createHmac('sha256', secret()).update(String(value || '')).digest('hex').slice(0, 32)
}

// Prefer the rightmost valid x-forwarded-for hop appended by the hosting proxy;
// only identical clients share a bucket. x-real-ip and client-prefixed hops
// are ignored.
function clientIpKey(req) {
  return typeof sharedClientIpKey === 'function' ? sharedClientIpKey(req) : 'unknown'
}

function normalizeBudgetEmail(email) {
  const lower = String(email || '').trim().toLowerCase()
  const at = lower.lastIndexOf('@')
  if (at <= 0) return lower
  const local = lower.slice(0, at)
  const domain = lower.slice(at + 1)
  const plus = local.indexOf('+')
  return `${plus > 0 ? local.slice(0, plus) : local}@${domain}`
}

async function consumeBuckets(buckets) {
  const { data, error } = await supabaseAdmin.rpc('consume_checkout_budget', { p_buckets: buckets })
  if (error) {
    // Deploy order is application first, migration second. Keep checkout
    // working during that window instead of failing every sale.
    if (error.code === 'PGRST202' || error.code === '42883') {
      console.error('Checkout rate limit migration is not applied; allowing checkout')
      return { allowed: true, unavailable: true }
    }
    const failure = new Error(error.message || 'Checkout rate limit unavailable')
    failure.code = error.code
    throw failure
  }
  return data
}

function throttleResponse(data) {
  const retryAfter = Math.max(1, ...(data.buckets || [])
    .filter(bucket => !bucket.allowed)
    .map(bucket => Math.ceil(Number(bucket.retry_after) || 1)))
  return Response.json(
    { error: 'Too many checkout attempts. Please wait a few minutes and try again.' },
    { status: 429, headers: { 'Retry-After': String(retryAfter), 'Cache-Control': 'no-store' } }
  )
}

export async function consumeCheckoutBudget({ req, form, user }) {
  const signedIn = Boolean(user?.id)
  const ipBucket = {
    key: `ip:${fingerprint(clientIpKey(req))}:10m`,
    limit: signedIn ? AUTHENTICATED_IP_LIMIT : ANONYMOUS_IP_LIMIT,
    window_seconds: IP_WINDOW_SECONDS,
  }

  // Consume the source IP bucket FIRST. If this IP is already throttled,
  // reject immediately without incrementing the target email's 45-minute bucket.
  const ipResult = await consumeBuckets([ipBucket])
  if (ipResult?.unavailable) return null
  if (ipResult?.allowed === false) return throttleResponse(ipResult)

  const emailBucket = {
    key: `email:${fingerprint(normalizeBudgetEmail(form?.email))}:45m`,
    limit: EMAIL_LIMIT,
    window_seconds: EMAIL_WINDOW_SECONDS,
  }
  const emailResult = await consumeBuckets([emailBucket])
  if (emailResult?.unavailable || emailResult?.allowed !== false) return null
  return throttleResponse(emailResult)
}
