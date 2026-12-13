import { verifyAdmin } from '@/admin/auth'
import { isErased } from '@/admin/lib/erasure'
import { CAN } from '@/admin/lib/status'
import { recordAdminAction } from '@/admin/lib/audit'
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { errorResponse } from '@osr/core/lib/api-error'
import { sendOrderConfirmation, sendShippingNotification } from '@/lib/email'
import { orderMailDetails } from '@/lib/order-mail-details'

function resendEmail({ tag, select, notFound, deliver }) {
  return async function POST(req) {
    const admin = await verifyAdmin()
    if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })

    try {
      const { orderId } = await req.json().catch(() => null) || {}
      if (typeof orderId !== 'string' || !orderId || orderId.length > 100) {
        return Response.json({ error: '请提供有效的订单 ID' }, { status: 400 })
      }

      const { data: order, error } = await supabaseAdmin.from('orders').select(select).eq('id', orderId).maybeSingle()
      if (error) throw error
      if (!order) return Response.json({ error: notFound }, { status: 404 })

      return (await deliver(order, admin, orderId)) ?? Response.json({ success: true })
    } catch (err) {
      return errorResponse(err, { tag })
    }
  }
}

export const resendOrderEmail = resendEmail({
  tag: 'admin-resend-order-email',
  select: '*',
  notFound: 'Order not found',
  async deliver(order, admin, orderId) {
    if (isErased(order) || !CAN.resend(order.status)) {
      return Response.json({ error: '该订单无法重发确认邮件' }, { status: 409 })
    }
    const { data: orderItems, error } = await supabaseAdmin.from('order_items').select('*').eq('order_id', orderId)
    if (error) throw error
    if (!orderItems?.length) {
      return Response.json({ error: '此订单缺少商品明细，无法重发确认邮件' }, { status: 409 })
    }
    const items = orderItems.map(item => ({
      name: item.product_name, skuDesc: item.sku_description || '',
      price: parseFloat(item.unit_price_gbp), qty: item.quantity,
    }))
    await sendOrderConfirmation({
      order, items,
      ...orderMailDetails(order, { discount: order.discount_gbp, freeShipping: parseFloat(order.shipping_gbp) === 0 }),
    })
    await recordAdminAction(admin, 'order.resend_confirmation', { targetType: 'order', targetId: orderId })
  },
})

export const resendShippingEmail = resendEmail({
  tag: 'admin-resend-shipping-email',
  select: 'id,order_number,status,customer_email,shipping_name,tracking_number,tracking_carrier,tracking_url',
  notFound: '未找到订单',
  async deliver(order, admin) {
    if (!['shipped', 'delivered'].includes(order.status) || isErased(order) ||
        !order.customer_email || !order.tracking_number || !order.tracking_carrier) {
      return Response.json({ error: '此订单缺少收件人或物流信息，无法重发发货通知' }, { status: 409 })
    }
    await sendShippingNotification({
      order, trackingNumber: order.tracking_number, carrier: order.tracking_carrier, trackingUrl: order.tracking_url,
    })
    await recordAdminAction(admin, 'order.resend_shipping_email', {
      targetType: 'order', targetId: order.order_number,
    })
  },
})
