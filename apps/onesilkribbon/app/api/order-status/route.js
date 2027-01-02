import { supabaseAdmin } from '@osr/core/lib/supabase'
import { paymentProofDetails, readConfirmationCookie } from '@/lib/payment-proof'

export const dynamic = 'force-dynamic'
const reply = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

export async function GET(req) {
  const params = new URL(req.url).searchParams
  const orderNumber = params.get('order')
  if (!orderNumber || orderNumber.length > 100 || params.has('proof') || params.has('session_id')) {
    return reply({ error: 'Payment verification link required' }, 400)
  }
  const proof = paymentProofDetails(readConfirmationCookie(req,orderNumber),orderNumber)
  if (!proof) return reply({error:'Payment verification link required'},400)
  const { data: order, error } = await supabaseAdmin.from('orders')
    .select('status,payment_method,payment_intent_id,total_gbp,settlement_currency,settlement_amount_minor,fx_rate_snapshot').eq('order_number', orderNumber).maybeSingle()
  if (error) return reply({ error: 'Verification temporarily unavailable' }, 503)
  if (!order) {
    return reply({ error: 'Payment verification link invalid' }, 404)
  }
  const status = ['paid', 'shipped', 'delivered'].includes(order.status) ? 'confirmed'
    : order.status === 'pending' ? 'pending'
    : ['refunded', 'cancelled'].includes(order.status) ? order.status
    : 'not-confirmed'
  let conversion
  if (status === 'confirmed') {
    const settlementCurrency = typeof order.settlement_currency === 'string' && /^[A-Z]{3}$/.test(order.settlement_currency.trim().toUpperCase())
      ? order.settlement_currency.trim().toUpperCase()
      : 'GBP'
    const minor = Number(order.settlement_amount_minor)
    const zeroDecimal = order.payment_method === 'paypal'
      ? (settlementCurrency === 'JPY' || settlementCurrency === 'TWD' || settlementCurrency === 'HUF')
      : (settlementCurrency === 'JPY' || settlementCurrency === 'KRW')
    const settlementValue = Number.isSafeInteger(minor) && minor > 0
      ? (zeroDecimal ? minor : Number((minor / 100).toFixed(2)))
      : null
    const gbpValue = Number(order.total_gbp)
    const fxRate = Number(order.fx_rate_snapshot)
    const safeFxRate = Number.isFinite(fxRate) && fxRate > 0 ? fxRate : 1
    const provider = order.payment_method === 'paypal' ? 'paypal' : 'stripe'
    if (settlementValue != null) {
      conversion = { value: settlementValue, currency: settlementCurrency, fxRate: settlementCurrency === 'GBP' ? 1 : safeFxRate, provider }
    } else if (Number.isFinite(gbpValue) && gbpValue > 0) {
      conversion = { value: Number(gbpValue.toFixed(2)), currency: 'GBP', fxRate: 1, provider }
    }
  }
  return reply({ status,
    ...(/^[a-f0-9]{64}$/.test(proof.checkoutReference || '') ? {checkoutReference:proof.checkoutReference} : {}),
    ...(conversion ? { conversion } : {}),
  })
}
