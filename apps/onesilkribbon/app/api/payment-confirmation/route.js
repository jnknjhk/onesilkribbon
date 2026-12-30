import Stripe from 'stripe'
import { after } from 'next/server'
import { recordPayment, completeOrder, deliverNotifications } from '@/lib/payment-orders'
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { confirmationResponse } from '@/lib/confirmation-response'
import { clientIpKey as sharedClientIpKey } from '@/lib/client-ip'
import { paymentProofDetails, checkoutReference } from '@/lib/payment-proof'

export const dynamic = 'force-dynamic'
const failure = () => Response.json({ error:'Payment confirmation could not be verified. Please check your account or contact support.' },
  {status:400,headers:{'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'}})
const pending = () => new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex,nofollow"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Payment confirmation pending</title></head><body style="font-family:system-ui;max-width:600px;margin:100px auto;padding:24px"><h1>Payment confirmation pending</h1><p>Please do not pay again. Your existing order details have been retained.</p><p>We could not reach the payment service. Refresh this page shortly to retry confirmation.</p><button type="button" onclick="location.reload()">Retry confirmation</button><p><a href="/account">View your account</a> · <a href="mailto:song@onesilkribbon.com">Contact support</a></p></body></html>`,{
  status:503,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','Retry-After':'10'},
})

const STRIPE_CONFIRMATIONS_PER_MINUTE = 20
const NEGATIVE_CACHE_TTL_MS = 60 * 1000
const NEGATIVE_CACHE_MAX = 500
const failedConfirmations = new Map()

function recentlyFailed(key) {
  const until = failedConfirmations.get(key)
  if (!until) return false
  if (until <= Date.now()) {
    failedConfirmations.delete(key)
    return false
  }
  return true
}

function rememberFailure(key) {
  failedConfirmations.set(key, Date.now() + NEGATIVE_CACHE_TTL_MS)
  if (failedConfirmations.size > NEGATIVE_CACHE_MAX) {
    const now = Date.now()
    for (const [entry, until] of failedConfirmations) {
      if (until <= now || failedConfirmations.size > NEGATIVE_CACHE_MAX) failedConfirmations.delete(entry)
    }
  }
}

// Shared rightmost-XFF parser (lib/client-ip.js); missing/invalid headers map
// to the fixed fail-closed 'unknown' bucket.
function clientIpKey(req) {
  return typeof sharedClientIpKey === 'function' ? sharedClientIpKey(req) : 'unknown'
}

async function confirmationRateLimit(req) {
  if (typeof supabaseAdmin === 'undefined' || typeof supabaseAdmin?.rpc !== 'function') return null
  const ip = clientIpKey(req)
  try {
    const bytes = new TextEncoder().encode(`osr-payment-confirm-rate:${ip}`)
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes)
    const hash = Array.from(new Uint8Array(digest).slice(0, 16), b => b.toString(16).padStart(2, '0')).join('')
    const { data, error } = await supabaseAdmin.rpc('consume_checkout_budget', {
      p_buckets: [{ key: `payment-confirm:ip:${hash}:1m`, limit: STRIPE_CONFIRMATIONS_PER_MINUTE, window_seconds: 60 }],
    })
    if (error) {
      if (error.code === 'PGRST202' || error.code === '42883') {
        console.error('Payment confirmation rate limit migration is not applied; continuing')
      } else {
        console.error('Payment confirmation rate limit unavailable; continuing')
      }
      return null
    }
    if (data?.allowed !== false) return null
    const retryAfter = Math.max(1, ...(data.buckets || [])
      .filter(bucket => bucket.allowed === false)
      .map(bucket => Math.ceil(Number(bucket.retry_after) || 60)))
    return Response.json({ error: 'Too many confirmation attempts. Please wait a moment and try again.' }, {
      status: 429,
      headers: {
        'Cache-Control': 'private, no-store',
        'Referrer-Policy': 'no-referrer',
        'Retry-After': String(retryAfter),
      },
    })
  } catch {
    console.error('Payment confirmation rate limit unavailable; continuing')
    return null
  }
}

export async function GET(req) {
  const params = new URL(req.url).searchParams
  const order = params.get('order')
  if (!order || order.length>100) return failure()
  // Old emailed/bookmarked proof URLs remain usable, but never render a page
  // carrying that bearer token: exchange it for a scoped HttpOnly cookie first.
  const proof = params.get('proof')
  if (proof) {
    const details = paymentProofDetails(proof,order)
    return details ? confirmationResponse(req,order,details.checkoutReference,proof) : failure()
  }
  const sessionId = params.get('session_id')
  if (!/^cs_[A-Za-z0-9_]{20,250}$/.test(sessionId || '')) return failure()
  const attemptKey = `${order}|${sessionId}`
  if (recentlyFailed(attemptKey)) return failure()
  try {
    // Check local state BEFORE calling Stripe so unknown orders, wrong payment
    // methods and mismatched session bindings never reach the provider API.
    const {data:saved,error} = await supabaseAdmin.from('orders').select('payment_method,payment_intent_id,total_gbp,settlement_currency,settlement_amount_minor,status')
      .eq('order_number',order).maybeSingle()
    if (error) return pending()
    if (!saved || saved.payment_method!=='stripe') return failure()

    // Webhook already completed the order. Confirm locally only with a
    // positive binding match: either the order's stored session id matches, or
    // the recorded checkout attempt for this order names this exact session.
    // A missing attempt or a lookup failure must never issue a confirmation.
    if (['paid','shipped','delivered','refunded'].includes(saved.status)) {
      let bindingMatches = saved.payment_intent_id === sessionId
      if (!bindingMatches) {
        let attempt
        try {
          const result = await supabaseAdmin.from('stripe_checkout_attempts')
            .select('session_id').eq('order_number',order).maybeSingle()
          if (result?.error) return pending()
          attempt = result?.data || null
        } catch {
          return pending()
        }
        bindingMatches = Boolean(attempt?.session_id) && attempt.session_id === sessionId
      }
      if (!bindingMatches) return failure()
      after(() => deliverNotifications(order))
      return confirmationResponse(req, order, checkoutReference(sessionId))
    }
    if (saved.status !== 'pending') return failure()
    if (saved.payment_intent_id && saved.payment_intent_id !== sessionId) return failure()
    const limited = await confirmationRateLimit(req)
    if (limited) return limited

    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY,{timeout:15000,maxNetworkRetries:1})
    const session = await stripe.checkout.sessions.retrieve(sessionId)
    const paymentId = typeof session.payment_intent==='string' ? session.payment_intent : session.payment_intent?.id
    const expectedCurrency = String(saved?.settlement_currency || 'GBP').toUpperCase()
    const expectedMinor = saved?.settlement_amount_minor != null && Number.isSafeInteger(Number(saved.settlement_amount_minor)) && Number(saved.settlement_amount_minor) > 0
      ? Number(saved.settlement_amount_minor)
      : Math.round(Number(saved?.total_gbp) * 100)
    const bindingOk = !saved?.payment_intent_id || [session.id, paymentId].includes(saved.payment_intent_id)
    const identityAndAmountOk = Boolean(saved) &&
      session.metadata?.orderNumber === order &&
      String(session.currency || '').toUpperCase() === expectedCurrency &&
      session.amount_total === expectedMinor &&
      bindingOk
    if (!identityAndAmountOk) {
      rememberFailure(attemptKey)
      return failure()
    }
    // Async Stripe payment methods (e.g. SEPA Direct Debit, bank transfers, Konbini)
    // redirect with status='complete' and payment_status='unpaid' until settlement.
    // Issue the confirmation cookie so /order-confirmed shows the pending status
    // rather than an unstyled 400 error.
    if (session.status === 'complete' && session.payment_status === 'unpaid') {
      return confirmationResponse(req, order, checkoutReference(sessionId))
    }
    if (!paymentId || session.payment_status !== 'paid') {
      rememberFailure(attemptKey)
      return failure()
    }
    if (saved.status === 'pending') {
      await recordPayment({ provider: 'stripe', paymentId, orderNumber: order,
        amountPence: session.amount_total, currency: expectedCurrency, evidence: { recovered_session: session } })
      await completeOrder('stripe', paymentId)
    }
    after(() => deliverNotifications(order))
    return confirmationResponse(req, order, checkoutReference(sessionId))
  } catch (error) {
    if (error?.code==='resource_missing') {
      rememberFailure(attemptKey)
      return failure()
    }
    return pending()
  }
}
