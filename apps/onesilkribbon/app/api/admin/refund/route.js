import Stripe from 'stripe'
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { verifyAdmin } from '@/admin/auth'
import { recordAdminAction } from '@/admin/lib/audit'
import { errorResponse } from '@osr/core/lib/api-error'
import { currencyScale, orderExpectedSettlement } from '@/lib/markets'

export async function POST(req) {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const { orderId, manual = false, restock = false, reason, customerNote = '' } = await req.json()
    if (typeof orderId !== 'string' || typeof manual !== 'boolean' || typeof restock !== 'boolean') {
      return Response.json({ error: '退款参数无效' }, { status: 400 })
    }
    const { data: order, error } = await supabaseAdmin.from('orders').select('*').eq('id', orderId).single()
    if (error) throw error
    if (!manual && order.payment_method !== 'stripe') return Response.json({
      success: false, needsManual: true, error: '请先在支付平台手动退款，再选择“我已手动退款”。',
    })
    const { data: request, error: beginError } = await supabaseAdmin.rpc('begin_order_refund', {
      p_order_id: orderId, p_manual: manual === true, p_restock: restock === true,
      p_reason: String(reason || (manual ? '已在支付平台手动退款' : '')).slice(0, 2000),
    })
    if (beginError) throw beginError
    let executedRefund = null
    if (!manual && !request.completed_at && request.provider_status !== 'succeeded') {
      const stripe = new Stripe(process.env.STRIPE_SECRET_KEY)
      let intent = order.payment_intent_id
      if (intent?.startsWith('cs_')) intent = (await stripe.checkout.sessions.retrieve(intent)).payment_intent
      if (typeof intent !== 'string' || !intent.startsWith('pi_')) throw new Error('Missing Stripe payment identity')
      let refund = null
      if (request.provider_id) {
        refund = await stripe.refunds.retrieve(request.provider_id)
        if (refund.payment_intent !== intent) throw new Error('Refund payment mismatch')
        if (['failed', 'canceled'].includes(refund.status)) {
          // A terminal failed refund can never succeed on retry. Clear the
          // stored provider pointer (with an audit entry) so a new attempt can
          // create a fresh refund under its own idempotency key.
          const { error: resetError } = await supabaseAdmin.from('refund_requests')
            .update({ provider_id: null, provider_status: null }).eq('order_id', orderId)
          if (resetError) throw resetError
          await recordAdminAction(admin, 'order.refund_retry', {
            targetType: 'order', targetId: orderId, detail: { previousRefundId: request.provider_id, status: refund.status },
          })
          refund = null
        }
      }
      if (!refund) {
        // Also recover a previous response lost after the provider completed the refund,
        // or detect an external full refund issued directly in Stripe Dashboard.
        const previous = await stripe.refunds.list({ payment_intent: intent, limit: 100 })
        const allRefunds = previous.data || []
        const recorded = allRefunds.filter(r => r.metadata?.osr_order_id === orderId)
        refund = recorded.find(r => !['failed', 'canceled'].includes(r.status))
        if (!refund) {
          const expected = typeof orderExpectedSettlement === 'function'
            ? orderExpectedSettlement(order)
            : { currency: String(order?.settlement_currency || 'GBP').toUpperCase(), amountMinor: Math.round(Number(order?.total_gbp || 0) * 100) }
          const succeededExternal = allRefunds.filter(r =>
            r.status === 'succeeded' &&
            String(r.currency || '').toUpperCase() === expected.currency,
          )
          const refundedSum = succeededExternal.reduce((sum, r) => sum + (Number(r.amount) || 0), 0)
          if (expected.amountMinor > 0 && refundedSum >= expected.amountMinor) {
            refund = succeededExternal[0]
          }
        }
        if (!refund) {
          const failedRefund = recorded.find(r => ['failed', 'canceled'].includes(r.status))
          refund = await stripe.refunds.create({
            payment_intent: intent, reason: 'requested_by_customer', metadata: { osr_order_id: orderId },
          }, { idempotencyKey: failedRefund ? `order-refund/${orderId}/${failedRefund.id}` : `order-refund/${orderId}` })
        }
      }
      if (refund.payment_intent !== intent) throw new Error('Refund payment mismatch')
      executedRefund = refund
      const { error: saveError } = await supabaseAdmin.from('refund_requests')
        .update({ provider_id: refund.id, provider_status: refund.status }).eq('order_id', orderId)
      if (saveError) throw saveError
      if (refund.status !== 'succeeded') return Response.json({
        success: false, error: '支付平台尚未确认退款成功，库存未回补。请稍后用相同选项重试核对。',
      }, { status: 409 })
    }
    let { data: result, error: finishError } = await supabaseAdmin.rpc('finish_order_refund', { p_order_id: orderId })
    if (finishError && restock && !request.completed_at && /Missing refund SKU/i.test(finishError.message || '')) {
      // Legacy order items without a SKU cannot be restocked automatically.
      // The payment already succeeded, so finish the refund without restocking
      // and keep an audit record for manual stock reconciliation.
      const { error: skipRestockError } = await supabaseAdmin.from('refund_requests')
        .update({ restock: false }).eq('order_id', orderId)
      if (skipRestockError) throw skipRestockError
      await recordAdminAction(admin, 'order.refund_restock_skipped', {
        targetType: 'order', targetId: orderId, detail: { reason: 'Missing refund SKU' },
      })
      ;({ data: result, error: finishError } = await supabaseAdmin.rpc('finish_order_refund', { p_order_id: orderId }))
    }
    if (finishError) throw finishError
    await recordAdminAction(admin, 'order.refund', {
      targetType: 'order', targetId: orderId, detail: { manual, restock },
    })
    if (order?.customer_email && order.customer_email !== 'deleted-customer@invalid') {
      try {
        const emailMod = await import('@/lib/email')
        if (typeof emailMod?.sendRefundNotification === 'function') {
          const expected = typeof orderExpectedSettlement === 'function'
            ? orderExpectedSettlement(order)
            : { currency: String(order?.settlement_currency || 'GBP').toUpperCase(), amountMinor: Math.round(Number(order?.total_gbp || 0) * 100) }
          const refundCurrency = executedRefund?.currency
            ? String(executedRefund.currency).toUpperCase()
            : expected.currency
          const refundMinor = Number.isSafeInteger(executedRefund?.amount) && executedRefund.amount > 0
            ? executedRefund.amount
            : null
          const scale = typeof currencyScale === 'function'
            ? currencyScale(refundCurrency, 'stripe')
            : (['JPY', 'KRW'].includes(refundCurrency) ? 1 : 100)
          const amountMajor = refundMinor != null
            ? refundMinor / scale
            : undefined
          const isPartial = refundMinor != null && expected.amountMinor > 0 && refundMinor < expected.amountMinor
          await emailMod.sendRefundNotification({
            order,
            ...(amountMajor != null ? { amountMajor, currency: refundCurrency, isPartial } : {}),
            // Only forward explicit customer-facing English note, never the internal Chinese admin reason.
            reason: typeof customerNote === 'string' ? customerNote.trim().slice(0, 500) : '',
            deliveryKey: `refund/${order.order_number}`,
          })
        }
      } catch { /* non-fatal: refund already completed */ }
    }
    return Response.json(result)
  } catch (err) {
    return errorResponse(err, { status: 409, tag: 'admin-refund',
      message: '退款尚未处理完成，记录已保留。请使用相同退款选项重试；不要在支付平台重复退款。' })
  }
}
