import { checkoutCancelOrder, checkoutCancelRedirect } from '@/lib/checkout-cancel-response'
import { reconcileStripeReservation } from '@/lib/stripe-reservations'

// Stripe 的 cancel_url。只有带了签名凭证的取消才允许处理，防止仅凭订单号取消别人的预占。
export async function GET(req) {
  const order = checkoutCancelOrder(req)
  if (!order) return checkoutCancelRedirect('cancel_failed', req)

  try {
    // 先让 Stripe 确认会话未付款并关闭，再释放本地库存预占。
    const result = await reconcileStripeReservation(order, { cancel: true })
    if (result.status === 'paid') return checkoutCancelRedirect('already_paid', req)
    if (result.status !== 'cancelled') return checkoutCancelRedirect('cancel_failed', req)
    return checkoutCancelRedirect('cancelled', req)
  } catch {
    return checkoutCancelRedirect('cancel_failed', req)
  }
}
