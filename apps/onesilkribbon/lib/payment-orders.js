import { formatCheckoutPhone } from '@/lib/checkout-phone'
import { randomInt } from 'crypto'
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { sendOrderConfirmation, sendOwnerNotification } from '@/lib/email'
import { orderMailDetails } from '@/lib/order-mail-details'

const ORDER_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'

export const newOrderNumber = (now = new Date()) => {
  const date = now.toISOString().slice(0, 10).replace(/-/g, '')
  let suffix = ''
  for (let i = 0; i < 6; i++) {
    suffix += ORDER_CODE_ALPHABET[randomInt(0, ORDER_CODE_ALPHABET.length)]
  }
  return `OSR-${date}-${suffix}`
}

export function orderRecord({ orderNumber, form, totals, userId, provider }) {
  const settlementCurrency = String(totals.settlementCurrency || 'GBP').toUpperCase()
  return {
    order_number: orderNumber, customer_email: form.email, user_id: userId || null,
    subtotal_gbp: totals.subtotal, shipping_gbp: totals.shipping,
    discount_gbp: totals.discount || '0.00', total_gbp: totals.total,
    settlement_currency: settlementCurrency,
    settlement_subtotal: totals.settlementSubtotal ?? totals.subtotal,
    settlement_shipping: totals.settlementShipping ?? totals.shipping,
    settlement_discount: totals.settlementDiscount ?? totals.discount ?? '0.00',
    settlement_total: totals.settlementTotal ?? totals.total,
    settlement_amount_minor: totals.settlementAmountMinor ?? Math.round(Number(totals.total) * 100),
    fx_rate_snapshot: totals.fxRate ?? 1,
    shipping_name: `${form.firstName} ${form.lastName}`, shipping_line1: form.line1,
    shipping_line2: form.line2 || null, shipping_city: form.city,
    shipping_postcode: form.postcode || '', shipping_country: form.country,
    shipping_state: form.adminArea1 || null,
    phone: formatCheckoutPhone(form),
    payment_method: provider, couponCode: totals.couponCode || '', managedCapture: true,
  }
}

export async function prepareOrder(order, items) {
  const { data, error } = await supabaseAdmin.rpc('prepare_payment_checkout', { p_order: order, p_items: items })
  if (error) throw error
  if (!data?.id) throw new Error('Checkout was not saved')
  return data
}

export async function recordPayment({ provider, paymentId, orderNumber, amountPence, currency, evidence }) {
  if (!Number.isSafeInteger(amountPence) || amountPence <= 0) throw new Error('Invalid captured amount')
  const row = { provider, payment_id: paymentId, order_number: orderNumber,
    amount_pence: amountPence, currency, evidence }
  const { error } = await supabaseAdmin.from('payment_receipts').insert(row)
  if (error && error.code !== '23505') throw error
  if (error) {
    const { data: saved, error: readError } = await supabaseAdmin.from('payment_receipts')
      .select('order_number,amount_pence,currency').eq('provider', provider).eq('payment_id', paymentId).single()
    if (readError || saved.order_number !== orderNumber || Number(saved.amount_pence) !== amountPence || saved.currency !== currency) {
      throw new Error('Conflicting payment receipt')
    }
  }
}

// 记录支付平台后台产生的退款（Stripe/PayPal webhook）。
// 满额退款由数据库函数同步订单状态；库存不自动回补，留给人工确认是否真的退货。
export async function recordExternalRefund({ provider, refundId, orderNumber, paymentId, amountPence, currency, full, evidence }) {
  if (!Number.isSafeInteger(amountPence) || amountPence <= 0) throw new Error('Invalid refund amount')
  const { data, error } = await supabaseAdmin.rpc('record_external_refund', {
    p_provider: provider,
    p_refund_id: refundId,
    p_order_number: orderNumber,
    p_payment_id: paymentId || null,
    p_amount_pence: amountPence,
    p_currency: currency,
    p_full: Boolean(full),
    p_evidence: evidence || {},
  })
  if (error) throw error
  return data
}

export async function completeOrder(provider, paymentId) {
  const { data, error } = await supabaseAdmin.rpc('complete_payment_checkout', {
    p_provider: provider, p_payment_id: paymentId,
  })
  if (error) throw error
  return data
}

export async function deliverNotifications(orderNumber) {
  const { data: job, error } = await supabaseAdmin.from('payment_notifications').select('*')
    .eq('order_number', orderNumber).maybeSingle()
  if (error) throw error
  if (!job) return
  const { order, items } = job.payload
  const details = orderMailDetails(order, {
    discount: Number(order.discount_gbp) > 0 ? order.discount_gbp : null,
    freeShipping: Number(order.shipping_gbp) === 0,
  })
  const failures = []
  for (const [field, send] of [['customer_sent_at', sendOrderConfirmation], ['owner_sent_at', sendOwnerNotification]]) {
    if (job[field]) continue
    try {
      await send({ order, items, ...details, deliveryKey: `payment/${orderNumber}/${field}` })
      const { error: saveError } = await supabaseAdmin.from('payment_notifications')
        .update({ [field]: new Date().toISOString() }).eq('order_number', orderNumber)
      if (saveError) throw saveError
    } catch (err) { failures.push(err) }
  }
  if (failures.length) throw failures[0]
}
