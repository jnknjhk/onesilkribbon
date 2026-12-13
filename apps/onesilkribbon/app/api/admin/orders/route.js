import { recordAdminAction } from '@/admin/lib/audit'
import { PATCH as updateOrder } from '@/admin/api/orders'
import { verifyAdmin } from '@/admin/auth'
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { cancelUnpaidOrder } from '@/lib/checkout-cancel'
export { GET } from '@/admin/api/orders'

export async function PATCH(req) {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })
  const body = await req.clone().json()
  if (body.action !== 'cancel') return updateOrder(req)
  try {
    const { data: order, error } = await supabaseAdmin.from('orders').select('*').eq('id', body.id).single()
    if (error) throw error
    const cancelled = await cancelUnpaidOrder(order, body.reason)
    await recordAdminAction(admin, 'order.cancel', { targetType: 'order', targetId: order.id })
    return Response.json({ success: true, order: cancelled })
  } catch (err) {
    console.error('Cancel checkout failed', err)
    return Response.json({ error: '取消未完成：请核对付款状态后重试，库存预留保持安全。' }, { status: 409 })
  }
}
