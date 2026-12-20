import { publicOrigin } from '@/lib/public-origin'
import { after } from 'next/server'
import { deliverNotifications } from '@/lib/payment-orders'
import { errorResponse } from '@osr/core/lib/api-error'
import { recoverPayPal } from '@/lib/paypal-payment'
import { checkoutReference } from '@/lib/payment-proof'
import { confirmationResponse } from '@/lib/confirmation-response'

export async function GET(req) {
  const params = new URL(req.url).searchParams
  const token = params.get('token')
  const orderNumber = params.get('order')
  if (!token || !orderNumber) return Response.json({ error: 'Missing payment identity' }, { status: 400 })
  try {
    const result = await recoverPayPal(orderNumber, token, { notify: false })
    if (result?.status === 'declined') {
      const url = new URL('/checkout', publicOrigin(req))
      url.searchParams.set('payment_error', 'paypal_declined')
      return new Response(null, { status: 303, headers: {
        Location: url.href, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
      } })
    }
    if (result?.status === 'payer_action' && result.approvalUrl) {
      // PayPal asked the buyer to choose another funding source. Send them
      // back to the provider instead of showing a 503 that looks permanent.
      return new Response(null, { status: 303, headers: {
        Location: result.approvalUrl, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
      } })
    }
  } catch (err) {
    const msg = String(err?.message || '')
    if (/mismatch|no longer capturable|recovery session missing/i.test(msg)) {
      const url = new URL('/checkout', publicOrigin(req))
      url.searchParams.set('payment_error', /mismatch/i.test(msg) ? 'token_mismatch' : 'not_completed')
      return new Response(null, { status: 303, headers: {
        Location: url.href, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
      } })
    }
    const accept = String(req?.headers?.get?.('accept') || '')
    if (accept.includes('text/html')) {
      const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Payment verification pending — One Silk Ribbon</title><style>body{margin:0;background:#F7F3EE;color:#1C1714;font-family:Georgia,serif}main{max-width:520px;margin:72px auto;background:#fff;padding:40px 28px;border:1px solid #E8DDD0;text-align:center}h1{font-size:24px;font-weight:400;margin:0 0 14px}p{font-size:14px;line-height:1.8;color:#554A41;margin:0 0 22px}a{display:inline-block;background:#1C1714;color:#F7F3EE;text-decoration:none;padding:13px 28px;font-size:11px;letter-spacing:.18em;text-transform:uppercase}</style></head><body><main><h1>Confirming your payment</h1><p>Payment verification is pending. Please refresh this page to retry — do not pay again. Your order details have been retained.</p><a href="">Refresh to retry</a></main></body></html>`
      return new Response(html, {
        status: 503,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'private, no-store',
          'Referrer-Policy': 'no-referrer',
        },
      })
    }
    return errorResponse(err, { status: 503, tag: 'paypal-capture',
      message: 'Payment verification is pending. Please refresh this page to retry. Do not pay again. Your order details have been retained.' })
  }
  after(() => deliverNotifications(orderNumber))
  return confirmationResponse(req, orderNumber, checkoutReference(token))
}
