import { supabaseAdmin } from '@osr/core/lib/supabase'
import { errorResponse } from '@osr/core/lib/api-error'
import { verifyAdmin } from '@/admin/auth'
import { salesTrend } from '@/admin/lib/sales-trend'

export async function GET(request) {
  if (!await verifyAdmin()) return Response.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const paid = new URL(request.url).searchParams.get('basis') === 'paid'
    const now = new Date()
    const since = new Date(now.getTime() - 31 * 86400000).toISOString()
    const rows = []
    for (let page = 0; page < 10; page++) {
      let query = supabaseAdmin.from('orders')
        .select(paid ? 'paid_at,created_at,total_gbp' : 'created_at,total_gbp', { count: 'exact' })
        .in('status', ['paid', 'shipped', 'delivered'])
      query = paid ? query.or('paid_at.gte.' + since + ',and(paid_at.is.null,created_at.gte.' + since + ')')
        : query.gte('created_at', since)
      const { data, error, count } = await query.order('id').range(rows.length, rows.length + 499)
      if (error) throw error
      rows.push(...data)
      if (count === rows.length) return Response.json({ days: salesTrend(rows, now, paid) }, { headers: { 'Cache-Control': 'private, no-store' } })
      if (!data.length || count == null || count > 5000) break
    }
    return Response.json({ error: '无法展示完整趋势，请查看销售汇总' }, { status: 422 })
  } catch (err) {
    return errorResponse(err, {tag:'admin-sales-trend'})
  }
}
