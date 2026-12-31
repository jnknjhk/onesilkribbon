import { supabaseAdmin } from '@osr/core/lib/supabase'
import { createHmac } from 'node:crypto'
import { errorResponse } from '@osr/core/lib/api-error'
import { recoverPayPal } from '@/lib/paypal-payment'
import { PAYPAL_BASE, getPayPalToken } from '@/lib/paypal-api'
import { recordExternalRefund } from '@/lib/payment-orders'
import { mapPayPalDispute, recordAndNotifyDispute } from '@/lib/payment-disputes'
import { clientIpKey as sharedClientIpKey } from '@/lib/client-ip'

const received = () => Response.json({ received: true })
const MAX_PAYPAL_WEBHOOK_BYTES = 256 * 1024
const MAX_PAYPAL_CLOCK_SKEW_MS = 5 * 60 * 1000
const ALLOWED_PAYPAL_CERT_HOSTS = new Set([
  'api.paypal.com',
  'api-m.paypal.com',
  'api.sandbox.paypal.com',
  'api-m.sandbox.paypal.com',
])

function isValidPayPalCertUrl(value) {
  try {
    const parsed = new URL(String(value || ''))
    return parsed.protocol === 'https:' && ALLOWED_PAYPAL_CERT_HOSTS.has(parsed.hostname.toLowerCase())
  } catch {
    return false
  }
}

function isFreshTransmissionTime(value) {
  const ts = Date.parse(String(value || ''))
  return Number.isFinite(ts) && Math.abs(Date.now() - ts) <= MAX_PAYPAL_CLOCK_SKEW_MS
}

async function checkPayPalWebhookRateLimit(req) {
  if (typeof supabaseAdmin?.rpc !== 'function') return null
  const ip = typeof sharedClientIpKey === 'function' ? sharedClientIpKey(req) : 'unknown'
  const secret = process.env.CHECKOUT_RATE_SALT || process.env.SUPABASE_SERVICE_KEY || 'osr-paypal-webhook'
  const hash = typeof createHmac === 'function'
    ? createHmac('sha256', secret).update(String(ip)).digest('hex').slice(0, 32)
    : String(ip)
  try {
    const { data, error } = await supabaseAdmin.rpc('consume_checkout_budget', {
      p_buckets: [{ key: `ppwh:${hash}:1m`, limit: 60, window_seconds: 60 }],
    })
    if (error) return null
    if (data?.allowed === false) {
      return Response.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60' } })
    }
  } catch {}
  return null
}

async function sessionForPayPalOrder(paypalOrderId) {
  if (!paypalOrderId) return null
  const { data, error } = await supabaseAdmin.from('paypal_sessions')
    .select('order_number').eq('paypal_order_id', paypalOrderId).maybeSingle()
  if (error) throw error
  return data || null
}

function paypalAmountMinor(value, currency) {
  const code = String(currency || 'GBP').toUpperCase()
  const scale = (code === 'JPY' || code === 'TWD' || code === 'HUF') ? 1 : 100
  return Math.round(Number(value) * scale)
}

function expectedPayPalOrderSettlement(order) {
  const currency = String(order?.settlement_currency || 'GBP').toUpperCase()
  const rawMinor = order?.settlement_amount_minor
  const amountMinor = rawMinor != null && Number.isSafeInteger(Number(rawMinor)) && Number(rawMinor) > 0
    ? Number(rawMinor)
    : paypalAmountMinor(order?.total_gbp, currency)
  return { currency, amountMinor }
}

async function orderForCapture(captureId) {
  if (!captureId) return null
  const cols = 'order_number,total_gbp,settlement_currency,settlement_amount_minor,status,payment_method'
  const { data: receipt, error } = await supabaseAdmin.from('payment_receipts')
    .select('order_number').eq('provider', 'paypal').eq('payment_id', captureId).maybeSingle()
  if (error) throw error
  if (receipt?.order_number) {
    const { data, error: orderError } = await supabaseAdmin.from('orders')
      .select(cols).eq('order_number', receipt.order_number).maybeSingle()
    if (orderError) throw orderError
    return data?.payment_method === 'paypal' ? data : null
  }
  const { data, error: orderError } = await supabaseAdmin.from('orders')
    .select(cols).eq('payment_intent_id', captureId).maybeSingle()
  if (orderError) throw orderError
  return data?.payment_method === 'paypal' ? data : null
}

export async function POST(req) {
  if (!process.env.PAYPAL_WEBHOOK_ID) {
    return Response.json({ error: 'PayPal webhook is not configured' }, { status: 503 })
  }

  const contentLength = Number(req.headers.get('content-length'))
  if (Number.isFinite(contentLength) && contentLength > MAX_PAYPAL_WEBHOOK_BYTES) {
    return Response.json({ error: 'Webhook payload too large' }, { status: 413 })
  }

  const header = name => req.headers.get(name)
  const authAlgo = header('paypal-auth-algo')
  const certUrl = header('paypal-cert-url')
  const transmissionId = header('paypal-transmission-id')
  const transmissionSig = header('paypal-transmission-sig')
  const transmissionTime = header('paypal-transmission-time')
  if (!authAlgo || !certUrl || !transmissionId || !transmissionSig || !transmissionTime) {
    return Response.json({ error: 'Missing PayPal signature headers' }, { status: 400 })
  }
  if (!isValidPayPalCertUrl(certUrl)) {
    return Response.json({ error: 'Invalid PayPal certificate URL' }, { status: 400 })
  }
  if (!isFreshTransmissionTime(transmissionTime)) {
    return Response.json({ error: 'Stale PayPal webhook timestamp' }, { status: 400 })
  }

  let event
  if (typeof req.text === 'function') {
    const rawBody = await req.text()
    if (Buffer.byteLength(rawBody, 'utf8') > MAX_PAYPAL_WEBHOOK_BYTES) {
      return Response.json({ error: 'Webhook payload too large' }, { status: 413 })
    }
    try { event = JSON.parse(rawBody) } catch {
      return Response.json({ error: 'Invalid webhook body' }, { status: 400 })
    }
  } else {
    try { event = await req.json() } catch {
      return Response.json({ error: 'Invalid webhook body' }, { status: 400 })
    }
  }

  const throttled = await checkPayPalWebhookRateLimit(req)
  if (throttled) return throttled

  let token
  try {
    token = await getPayPalToken()
    const verification = await fetch(`${PAYPAL_BASE}/v1/notifications/verify-webhook-signature`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        auth_algo: authAlgo,
        cert_url: certUrl,
        transmission_id: transmissionId,
        transmission_sig: transmissionSig,
        transmission_time: transmissionTime,
        webhook_id: process.env.PAYPAL_WEBHOOK_ID,
        webhook_event: event,
      }),
      signal: AbortSignal.timeout(15000),
    })
    const result = await verification.json().catch(() => ({}))
    if (!verification.ok || result.verification_status !== 'SUCCESS') {
      return Response.json({ error: 'PayPal signature verification failed' }, { status: 400 })
    }
  } catch {
    return Response.json({ error: 'PayPal verification unavailable' }, { status: 503 })
  }

  try {
    if (event.event_type === 'CHECKOUT.ORDER.APPROVED') {
      const paypalOrderId = event.resource?.id
      const session = await sessionForPayPalOrder(paypalOrderId)
      if (!session) return received()

      const { data: order, error } = await supabaseAdmin.from('orders')
        .select('status,payment_method').eq('order_number', session.order_number).maybeSingle()
      if (error) throw error
      if (order?.payment_method === 'paypal' && order.status === 'pending') {
        // Use the same verified, idempotent capture path as the buyer's return.
        await recoverPayPal(session.order_number, paypalOrderId)
      }
      return received()
    }

    if (event.event_type === 'PAYMENT.CAPTURE.COMPLETED') {
      const paypalOrderId = event.resource?.supplementary_data?.related_ids?.order_id
      const session = await sessionForPayPalOrder(paypalOrderId)
      if (session?.order_number) {
        // Retrieve the provider result and finalize the existing order idempotently.
        await recoverPayPal(session.order_number, paypalOrderId, { capture: false })
      }
      return received()
    }

    if (['PAYMENT.CAPTURE.DENIED', 'PAYMENT.CAPTURE.DECLINED', 'PAYMENT.CAPTURE.FAILED'].includes(event.event_type)) {
      const paypalOrderId = event.resource?.supplementary_data?.related_ids?.order_id
      if (paypalOrderId) {
        const { error } = await supabaseAdmin.rpc('release_failed_paypal_capture', {
          p_paypal_order_id: paypalOrderId,
        })
        if (error) throw error
      }
      return received()
    }

    if (event.event_type === 'PAYMENT.CAPTURE.REFUNDED' || event.event_type === 'PAYMENT.CAPTURE.REVERSED') {
      const resource = event.resource || {}
      const captureId = resource.supplementary_data?.related_ids?.capture_id ||
        (resource.links || []).find(link => link.rel === 'up')?.href?.split('/').pop()
      if (!captureId) return received()
      if (resource.status && !['COMPLETED', 'REFUNDED', 'PARTIALLY_REFUNDED', 'REVERSED'].includes(resource.status)) {
        return received()
      }

      const currency = String(resource.amount?.currency_code || '').toUpperCase()
      const amountPence = paypalAmountMinor(resource.amount?.value, currency)
      if (!Number.isSafeInteger(amountPence) || amountPence <= 0 || !/^[A-Z]{3}$/.test(currency)) {
        return received()
      }
      let captureLookup = null
      const readCapture = async () => {
        let response
        try {
          response = await fetch(PAYPAL_BASE + '/v2/payments/captures/' + encodeURIComponent(captureId), {
            headers: { Authorization: `Bearer ${token}` },
            signal: AbortSignal.timeout(15000),
          })
        } catch {
          // Timeout/network failure says nothing about ownership. Let PayPal
          // redeliver instead of acknowledging an unrecorded refund.
          throw new Error('PayPal refund capture lookup unavailable')
        }
        if (response.status === 404) return null
        if (!response.ok) {
          throw new Error(`PayPal refund capture lookup failed (${response.status})`)
        }
        let body
        try { body = await response.json() } catch {
          throw new Error('PayPal refund capture lookup returned invalid JSON')
        }
        if (body?.id !== captureId) {
          throw new Error('PayPal refund capture identity mismatch')
        }
        captureLookup = body
        return body
      }

      let order = await orderForCapture(captureId)
      if (!order) {
        // Refunds can be delivered before PAYMENT.CAPTURE.COMPLETED has been
        // finalized locally. The related PayPal order id still maps to our
        // checkout session, so keep the refund evidence instead of dropping it.
        let paypalOrderId = resource.supplementary_data?.related_ids?.order_id
        if (!paypalOrderId) {
          const capture = await readCapture()
          if (!capture) {
            // The provider says this capture does not exist in our account.
            console.warn('[paypal-webhook] refund capture not found; ignoring unrelated event', captureId)
            return received()
          }
          paypalOrderId = capture.supplementary_data?.related_ids?.order_id
          if (!paypalOrderId) {
            // The capture is real but cannot be attributed yet. Keep the event
            // retryable rather than silently dropping refund evidence.
            throw new Error('PayPal refund capture has no related order id')
          }
        }
        const session = await sessionForPayPalOrder(paypalOrderId)
        if (session?.order_number) {
          const { data, error } = await supabaseAdmin.from('orders')
            .select('order_number,total_gbp,settlement_currency,settlement_amount_minor,status,payment_method')
            .eq('order_number', session.order_number).maybeSingle()
          if (error) throw error
          if (data?.payment_method === 'paypal') order = data
        }
      }
      if (!order) {
        // The capture belongs to a PayPal order that has no local checkout:
        // this event is confirmed unrelated to the storefront.
        console.warn('[paypal-webhook] refund for an unrelated PayPal order ignored', captureId)
        return received()
      }
      const expected = expectedPayPalOrderSettlement(order)
      if (currency !== expected.currency) {
        return received()
      }
      const orderTotal = expected.amountMinor
      const totalRefunded = resource.seller_payable_breakdown?.total_refunded_amount
      let cumulativePence = null
      if (totalRefunded && String(totalRefunded.currency_code || '').toUpperCase() === currency) {
        const pence = paypalAmountMinor(totalRefunded.value, currency)
        if (Number.isSafeInteger(pence) && pence >= amountPence) cumulativePence = pence
      }
      let capture = captureLookup
      // A partial event needs the capture only to read the running total or a
      // full-refund status. An event that already covers the order total is
      // conclusive on its own.
      const needsCapture = cumulativePence == null && amountPence < orderTotal
      if (!capture && needsCapture) capture = await readCapture()
      if (needsCapture && !capture) {
        throw new Error('PayPal refund reconciliation lookup failed')
      }
      if (capture) {
        if (String(capture.amount?.currency_code || '').toUpperCase() !== currency ||
            paypalAmountMinor(capture.amount?.value, currency) !== orderTotal ||
            !['COMPLETED', 'PARTIALLY_REFUNDED', 'REFUNDED', 'REVERSED'].includes(capture.status)) {
          throw new Error('PayPal refund capture identity or status mismatch')
        }
        if (cumulativePence == null) {
          const captureTotal = capture.seller_receivable_breakdown?.total_refunded_amount
          if (captureTotal && String(captureTotal.currency_code || '').toUpperCase() === currency) {
            const pence = paypalAmountMinor(captureTotal.value, currency)
            if (Number.isSafeInteger(pence) && pence >= amountPence) cumulativePence = pence
          }
        }
      }

      const reversed = resource.status === 'REVERSED' || capture?.status === 'REVERSED'
      let full = amountPence >= orderTotal
      if (!full && cumulativePence != null) full = cumulativePence >= orderTotal
      if (!full && (capture?.status === 'REFUNDED' || reversed)) full = true

      // A REVERSED capture is the provider taking the whole capture back. Do
      // not store it as an individual refund: a REFUNDED callback for the same
      // money would then be summed twice. Store it only as a cumulative
      // checkpoint, which the database takes as max(per-refund sum, checkpoint).
      if (!reversed) {
        await recordExternalRefund({
          provider: 'paypal',
          refundId: String(resource.id || `${captureId}:${amountPence}`),
          orderNumber: order.order_number,
          paymentId: captureId,
          amountPence,
          currency,
          full,
          evidence: { event_id: event.id || null, capture_id: captureId, refund_status: resource.status || null },
        })
      }

      // When the provider's running total proves refunds we have no per-refund
      // callback for (or the capture is fully refunded/reversed), store that
      // cumulative checkpoint under the id the recovery path uses. The database
      // adds per-refund rows and checkpoints separately, so this never
      // double-counts.
      let checkpointPence = null
      if (reversed) {
        checkpointPence = Math.max(amountPence, cumulativePence || 0)
      } else if (cumulativePence != null && cumulativePence > amountPence) {
        checkpointPence = cumulativePence
      }
      if (!reversed && capture?.status === 'REFUNDED') {
        const floor = Math.max(cumulativePence || 0, orderTotal)
        if (floor > amountPence) checkpointPence = Math.max(checkpointPence || 0, floor)
      }
      if (checkpointPence != null) {
        await recordExternalRefund({
          provider: 'paypal',
          refundId: `${captureId}:recovered:${checkpointPence}`,
          orderNumber: order.order_number,
          paymentId: captureId,
          amountPence: checkpointPence,
          currency,
          full: reversed ? true : checkpointPence >= orderTotal,
          evidence: {
            recovered_from: 'capture',
            capture_id: captureId,
            capture_status: reversed ? 'REVERSED' : capture?.status || null,
            cumulative_refunded_pence: checkpointPence,
            source: 'webhook',
          },
        })
      }
      return received()
    }

    if (event.event_type?.startsWith('CUSTOMER.DISPUTE.')) {
      const input = mapPayPalDispute(event.resource || {}, event.id)
      const order = input.paymentId ? await orderForCapture(input.paymentId) : null
      await recordAndNotifyDispute({ ...input, orderNumber: order?.order_number || null })
      return received()
    }

    return received()
  } catch (err) {
    return errorResponse(err, { status: 503, tag: 'paypal-webhook' })
  }
}
