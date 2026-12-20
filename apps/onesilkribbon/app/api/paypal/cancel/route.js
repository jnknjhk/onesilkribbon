import { supabaseAdmin } from '@osr/core/lib/supabase'
import { checkoutCancelOrder, checkoutCancelRedirect } from '@/lib/checkout-cancel-response'
import { getPayPalOrder, recoverPayPal } from '@/lib/paypal-payment'

// PayPal 的 cancel_url。先查 PayPal，确认没有已完成的收款，再释放本地预占。
export async function GET(req) {
  const order = checkoutCancelOrder(req)
  if (!order) return checkoutCancelRedirect('cancel_failed', req)

  try {
    const { data: session, error } = await supabaseAdmin.from('paypal_sessions')
      .select('paypal_order_id').eq('order_number', order).maybeSingle()
    if (error) throw error

    if (session?.paypal_order_id) {
      let provider = null
      try {
        provider = await getPayPalOrder(session.paypal_order_id)
      } catch (err) {
        // PayPal 已找不到这个订单（过期/清理），它不可能再被捕获；可以安全释放本地预占。
        if (!/not found/i.test(err?.message || '')) throw err
      }
      const failedStatuses = new Set(['DECLINED', 'DENIED', 'FAILED'])
      const captured = provider?.status === 'COMPLETED' ||
        provider?.purchase_units?.some(unit =>
          (unit?.payments?.captures || []).some(c => !failedStatuses.has(String(c?.status || '').toUpperCase()))
        )
      if (captured) {
        // 客户其实已经付了款：先把本地订单补记完成，再告诉他不要重复支付。
        try { await recoverPayPal(order, session.paypal_order_id, { capture: false }) } catch {}
        return checkoutCancelRedirect('already_paid', req)
      }
    }

    const { error: releaseError } = await supabaseAdmin.rpc('release_checkout_reservation', {
      p_order_number: order,
      p_reason: 'PayPal 付款已取消',
    })
    if (releaseError) {
      if (/payment evidence/i.test(releaseError.message || '')) return checkoutCancelRedirect('already_paid', req)
      throw releaseError
    }
    return checkoutCancelRedirect('cancelled', req)
  } catch {
    return checkoutCancelRedirect('cancel_failed', req)
  }
}
