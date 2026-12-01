import { supabaseAdmin } from '@osr/core/lib/supabase'
import { prepareOrder, orderRecord, recordPayment, completeOrder, deliverNotifications, recordExternalRefund } from '@/lib/payment-orders'

const BASE = process.env.PAYPAL_MODE === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com'
const parse = value => typeof value === 'string' ? JSON.parse(value) : value

// 创建 PayPal 订单失败时，客户没有拿到 approval URL；释放本地库存预占，
// 避免一件货被锁定 2 小时。失败时保留原订单，交给过期扫描/人工对账。
export async function releaseFailedPayPalCreation(orderNumber) {
  const { error } = await supabaseAdmin.rpc('release_checkout_reservation', {
    p_order_number: orderNumber,
    p_reason: 'PayPal 付款链接创建失败',
  })
  if (error) throw error
}

export async function getPayPalOrder(token) {
  const response = await fetch(BASE + '/v1/oauth2/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: 'Basic ' + Buffer.from(process.env.NEXT_PUBLIC_PAYPAL_CLIENT_ID + ':' + process.env.PAYPAL_SECRET).toString('base64') },
    body: 'grant_type=client_credentials',
    signal: AbortSignal.timeout(15000),
  })
  const auth = await response.json()
  if (!response.ok || !auth.access_token) throw new Error('PayPal authentication failed')
  const result = await fetch(BASE + '/v2/checkout/orders/' + encodeURIComponent(token), {
    headers: { Authorization: 'Bearer ' + auth.access_token },
    signal: AbortSignal.timeout(15000),
  })
  if (result.status === 404) throw new Error('PayPal order not found')
  if (!result.ok) throw new Error('PayPal lookup failed; reservation retained')
  return result.json()
}

// Recover the approval link when a PayPal order was created but the response
// or the reply write was lost. A PayPal order without a persisted approval
// link was never handed to the customer and cannot be paid, so restarting is
// safe; an existing order is looked up instead of created again.
export async function recoverPayPalCheckout(orderNumber) {
  const { data: order, error } = await supabaseAdmin.from('orders')
    .select('status,payment_method,created_at').eq('order_number', orderNumber).maybeSingle()
  if (error) throw error
  if (!order) return { status: 'restart' }
  if (order.payment_method !== 'paypal') throw new Error('Not a PayPal order')
  if (order.status !== 'pending') return { status: order.status }

  const { data: session, error: sessionError } = await supabaseAdmin.from('paypal_sessions')
    .select('paypal_order_id,expires_at').eq('order_number', orderNumber).maybeSingle()
  if (sessionError) throw sessionError
  if (!session?.paypal_order_id) {
    // The first request may still be waiting for PayPal before saving its
    // session; only a stale order is safe to release and restart.
    if (Date.now() - new Date(order.created_at).getTime() < 2 * 60 * 1000) return { status: 'unknown' }
    await releaseFailedPayPalCreation(orderNumber)
    return { status: 'restart' }
  }

  let data
  try {
    data = await getPayPalOrder(session.paypal_order_id)
  } catch (err) {
    if (/not found/i.test(err.message || '')) {
      await releaseFailedPayPalCreation(orderNumber)
      return { status: 'restart' }
    }
    throw err
  }
  const captures = (data.purchase_units || []).flatMap(unit => unit.payments?.captures || [])
  if (SETTLED_CAPTURE_STATUSES.includes(data.status) || captures.length) {
    // Retrieve-only recovery: never capture a second time from this path.
    const outcome = await recoverPayPal(orderNumber, session.paypal_order_id, { capture: false })
    return { status: outcome?.status || 'paid' }
  }
  if (!['CREATED', 'APPROVED', 'PAYER_ACTION_REQUIRED', 'SAVED'].includes(data.status)) {
    await releaseFailedPayPalCreation(orderNumber)
    return { status: 'restart' }
  }
  if (session.expires_at && Date.parse(session.expires_at) <= Date.now()) {
    await releaseFailedPayPalCreation(orderNumber)
    return { status: 'restart' }
  }
  const approvalUrl = (data.links || []).find(link => ['approve', 'payer-action'].includes(link.rel))?.href
  if (!approvalUrl) {
    await releaseFailedPayPalCreation(orderNumber)
    return { status: 'restart' }
  }
  return { status: 'open', approvalUrl, checkoutToken: data.id, expiresAt: session.expires_at }
}

const SETTLED_CAPTURE_STATUSES = ['COMPLETED', 'REFUNDED', 'PARTIALLY_REFUNDED']

async function recordedPayPalRefundPence(orderNumber, captureId) {
  let query = supabaseAdmin.from('payment_refunds')
    .select('amount_pence').eq('provider', 'paypal').eq('order_number', orderNumber)
  if (captureId) query = query.eq('payment_id', captureId)
  const { data, error } = await query
  if (error) throw error
  return (data || []).reduce((sum, row) => sum + (Number(row.amount_pence) || 0), 0)
}

// A recovery lookup can arrive after PayPal has already refunded the capture.
// Persist the cumulative refund evidence the refund webhook may not have stored
// yet. The checkpoint stores the running total, not a delta: the database takes
// the larger of per-refund callbacks and cumulative checkpoints per charge, so
// the same refund seen by both paths is counted once.
async function recordRecoveredPayPalRefund({ orderNumber, capture, expectedPence }) {
  const status = String(capture.status || '')
  if (!['REFUNDED', 'PARTIALLY_REFUNDED'].includes(status)) return

  const capturePence = Math.round(Number(capture.amount?.value) * 100)
  if (!capture.id ||
      String(capture.amount?.currency_code || '').toUpperCase() !== 'GBP' ||
      !Number.isSafeInteger(capturePence) || capturePence !== expectedPence) {
    throw new Error('PayPal refund capture identity or amount mismatch')
  }

  const total = capture.seller_receivable_breakdown?.total_refunded_amount
  let cumulative = null
  if (total && String(total.currency_code || '').toUpperCase() === 'GBP') {
    const pence = Math.round(Number(total.value) * 100)
    if (Number.isSafeInteger(pence) && pence > 0) cumulative = pence
  }
  // A REFUNDED capture was refunded in full even if the running total is absent.
  if (status === 'REFUNDED') cumulative = Math.max(cumulative || 0, expectedPence)
  if (cumulative == null) {
    // A partial refund with no readable total is safe to settle only when the
    // refund webhook already stored its evidence for this capture; otherwise
    // retry later.
    if (await recordedPayPalRefundPence(orderNumber, capture.id) <= 0) {
      throw new Error('PayPal refund evidence unavailable; retry reconciliation')
    }
    return
  }

  await recordExternalRefund({
    provider: 'paypal',
    refundId: `${capture.id}:recovered:${cumulative}`,
    orderNumber,
    paymentId: capture.id,
    amountPence: cumulative,
    currency: 'GBP',
    full: status === 'REFUNDED' || cumulative >= expectedPence,
    evidence: {
      recovered_from: 'capture',
      capture_id: capture.id,
      capture_status: status,
      cumulative_refunded_pence: cumulative,
    },
  })
}

export async function recoverPayPal(orderNumber, token, { capture = true, notify = true } = {}) {
  const { data: session, error: readError } = await supabaseAdmin.from('paypal_sessions')
    .select('*').eq('order_number', orderNumber).maybeSingle()
  if (readError) throw readError
  if (!session) {
    // Previously completed orders had their sessions deleted. Do not charge them again.
    const { data: oldOrder, error } = await supabaseAdmin.from('orders').select('payment_method,payment_intent_id,status')
      .eq('order_number', orderNumber).maybeSingle()
    if (error) throw error
    if (oldOrder?.payment_method === 'paypal' && oldOrder.payment_intent_id === token &&
        ['paid', 'shipped', 'delivered', 'refunded'].includes(oldOrder.status)) return
    throw new Error('PayPal recovery session missing')
  }
  if (session.paypal_order_id !== token) throw new Error('PayPal order/token mismatch')
  const { data: saved, error: savedError } = await supabaseAdmin.from('orders').select('*')
    .eq('order_number', orderNumber).maybeSingle()
  if (savedError) throw savedError
  if (capture && saved?.status === 'cancelled' && saved.cancel_reason === 'PayPal 付款失败') {
    return { status: 'declined' }
  }
  const { data: snapshot, error: snapshotError } = await supabaseAdmin.from('payment_checkouts')
    .select('order_number').eq('order_number', orderNumber).maybeSingle()
  if (snapshotError) throw snapshotError
  if (!snapshot) {
    if (saved && saved.status !== 'pending') {
      if (saved.payment_method !== 'paypal' || saved.payment_intent_id !== token) throw new Error('Legacy payment mismatch')
      return
    }
    // Preserve old in-flight PayPal checkouts before requesting capture.
    await prepareOrder({ ...orderRecord({ orderNumber, form: parse(session.form), totals: parse(session.totals),
      userId: session.user_id, provider: 'paypal' }), managedCapture: false }, parse(session.items))
  }
  const authRes = await fetch(BASE + '/v1/oauth2/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: 'Basic ' + Buffer.from(process.env.NEXT_PUBLIC_PAYPAL_CLIENT_ID + ':' + process.env.PAYPAL_SECRET).toString('base64') },
    body: 'grant_type=client_credentials',
    signal: AbortSignal.timeout(15000),
  })
  const auth = await authRes.json()
  if (!authRes.ok || !auth.access_token) throw new Error('PayPal authentication failed')
  const headers = { Authorization: 'Bearer ' + auth.access_token, 'Content-Type': 'application/json' }
  const readProvider = async () => {
    const response = await fetch(BASE + '/v2/checkout/orders/' + encodeURIComponent(token), { headers, signal: AbortSignal.timeout(15000) })
    const data = await response.json()
    if (!response.ok) throw new Error('PayPal order lookup failed')
    return data
  }
  // Always retrieve first: an earlier request may have captured successfully before timing out.
  let data = await readProvider()
  if (data.status === 'APPROVED' && capture && !data.purchase_units?.some(unit => unit.payments?.captures?.length)) {
    const units = data.purchase_units
    const amount = units?.[0]?.amount
    const expectedPence = Math.round(Number(saved?.total_gbp ?? parse(session.totals)?.total) * 100)
    if (data.id !== token || units?.length !== 1 || units[0].reference_id !== orderNumber ||
        amount?.currency_code !== 'GBP' || !(expectedPence > 0) ||
        Math.round(Number(amount.value) * 100) !== expectedPence) {
      throw new Error('Approved PayPal order identity or amount mismatch')
    }
    // Serialize capture eligibility against cancellation before making the external call.
    const { error: captureError } = await supabaseAdmin.rpc('begin_paypal_capture', { p_order_number: orderNumber })
    if (captureError) throw captureError
    try {
      const response = await fetch(BASE + '/v2/checkout/orders/' + encodeURIComponent(token) + '/capture', {
        method: 'POST', headers: { ...headers, 'PayPal-Request-Id': 'capture-' + token },
        signal: AbortSignal.timeout(20000),
      })
      if (response.ok) data = await response.json()
    } catch (err) { console.warn('PayPal capture response unavailable; checking provider', token) }
    if (data.status !== 'COMPLETED') data = await readProvider()
  }
  const units = data.purchase_units || []
  const captures = units.flatMap(u => u.payments?.captures || [])
  if (data.id !== token || units.length !== 1 || units[0].reference_id !== orderNumber || captures.length !== 1) {
    throw new Error('PayPal payment not completed or identity mismatch')
  }
  const payment = captures[0]
  const paymentStatus = String(payment.status || '')
  if (capture && ['DECLINED', 'DENIED', 'FAILED'].includes(paymentStatus)) {
    const { error } = await supabaseAdmin.rpc('release_failed_paypal_capture', { p_paypal_order_id: token })
    if (error) throw error
    const { data: resolved, error: resolutionError } = await supabaseAdmin.from('orders')
      .select('status').eq('order_number', orderNumber).maybeSingle()
    if (resolutionError) throw resolutionError
    // A concurrent verified receipt prevents the release. Keep that case pending.
    if (resolved?.status === 'cancelled') return { status: 'declined' }
  }
  if (!payment.id || !SETTLED_CAPTURE_STATUSES.includes(paymentStatus) ||
      !SETTLED_CAPTURE_STATUSES.includes(String(data.status || ''))) {
    throw new Error('PayPal payment not completed')
  }
  // Bind the settlement to the original charge: same capture, order reference,
  // currency and amount. A provider lookup for another order must never settle this one.
  const amountPence = Math.round(Number(payment.amount?.value) * 100)
  const expectedPence = Math.round(Number(saved?.total_gbp ?? parse(session.totals)?.total) * 100)
  if (String(payment.amount?.currency_code || '').toUpperCase() !== 'GBP' ||
      !Number.isSafeInteger(amountPence) || amountPence <= 0 ||
      !Number.isSafeInteger(expectedPence) || expectedPence <= 0 || amountPence !== expectedPence) {
    throw new Error('PayPal capture amount or currency mismatch')
  }
  await recordPayment({ provider: 'paypal', paymentId: payment.id, orderNumber,
    amountPence, currency: 'GBP', evidence: data })
  // Refund evidence must exist before the order is finalized so a fully
  // refunded capture cannot enter fulfilment or send a confirmation email.
  await recordRecoveredPayPalRefund({ orderNumber, capture: payment, expectedPence })
  const completed = await completeOrder('paypal', payment.id)
  if (notify) await deliverNotifications(orderNumber)
  // Keep the session and evidence for reconciliation; never delete after partial failure.
  return { status: completed?.status || 'paid' }
}
