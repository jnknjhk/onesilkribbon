// /api/admin/dashboard —— 工作台数据
// 统计下推到数据库函数，后台不再把所有订单/SKU/明细拉到 Node 内存。
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { isMissingRpc } from './_helpers'
import { verifyAdmin } from '../auth'
import { errorResponse } from '@osr/core/lib/api-error'

export async function GET() {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const paid = await supabaseAdmin.rpc('admin_paid_dashboard')
    const { data, error } = isMissingRpc(paid.error) ? await supabaseAdmin.rpc('admin_dashboard') : paid
    if (error) return errorResponse(error, { tag: 'admin-dashboard' })
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return errorResponse(new Error('Invalid dashboard response'), { tag: 'admin-dashboard' })
    }
    if (typeof supabaseAdmin.from === 'function' && data.todo && typeof data.todo === 'object') {
      try {
        const [disputesRes, refundsRes] = await Promise.all([
          supabaseAdmin.from('payment_disputes').select('dispute_id', { count: 'exact', head: true }).is('resolved_at', null),
          supabaseAdmin.from('refund_requests').select('order_id', { count: 'exact', head: true }).is('completed_at', null),
        ])
        const openDisputes = disputesRes.error ? 0 : (disputesRes.count || 0)
        const pendingRefunds = refundsRes.error ? 0 : (refundsRes.count || 0)
        return Response.json({
          ...data,
          todo: {
            ...data.todo,
            openDisputes,
            pendingRefunds,
            paymentAlerts: openDisputes + pendingRefunds,
          },
        })
      } catch {
        // Non-fatal: fall through to core dashboard data
      }
    }
    return Response.json(data)
  } catch (err) {
    return errorResponse(err, { tag: 'admin-dashboard' })
  }
}
