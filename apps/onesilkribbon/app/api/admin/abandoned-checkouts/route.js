import { verifyAdmin } from '@/admin/auth'
import { recordAdminAction } from '@/admin/lib/audit'
import { errorResponse } from '@osr/core/lib/api-error'
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { findEligibleAbandonedCheckouts, processAbandonedCheckouts } from '@/lib/abandoned-checkout'

export async function GET() {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const since = new Date(Date.now() - 30 * 86400000).toISOString()
    const [eligible, sentRes] = await Promise.all([
      findEligibleAbandonedCheckouts({ limit: 50 }),
      supabaseAdmin
        .from('orders')
        .select('id, order_number, customer_email, shipping_name, status, total_gbp, settlement_currency, settlement_total, created_at, abandoned_reminder_sent_at')
        .not('abandoned_reminder_sent_at', 'is', null)
        .gte('abandoned_reminder_sent_at', since)
        .order('abandoned_reminder_sent_at', { ascending: false })
        .limit(50),
    ])
    if (sentRes.error) {
      if (['42703', 'PGRST204'].includes(sentRes.error.code)) {
        return Response.json({ eligible: [], recent: [], migrationPending: true })
      }
      throw sentRes.error
    }
    const recent = sentRes.data || []
    const recovered = recent.filter(row => ['paid', 'shipped', 'delivered'].includes(row.status)).length
    return Response.json({ eligible, recent, recovered })
  } catch (err) {
    if (['42703', 'PGRST204'].includes(err?.code)) {
      return Response.json({ eligible: [], recent: [], migrationPending: true })
    }
    return errorResponse(err, { tag: 'admin-abandoned-checkouts-get' })
  }
}

export async function POST(req) {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const body = await req.json().catch(() => ({}))
    const orderId = typeof body?.orderId === 'string' && body.orderId.trim() ? body.orderId.trim() : null
    const result = await processAbandonedCheckouts({ limit: orderId ? 50 : 25, orderId })
    await recordAdminAction(admin, 'marketing.abandoned_checkout_send', {
      targetType: orderId ? 'order' : 'batch',
      targetId: orderId || 'abandoned-sweep',
      detail: { eligible: result.eligible, sent: result.sent, skipped: result.skipped, failed: result.failed },
    })
    return Response.json({ success: true, ...result })
  } catch (err) {
    return errorResponse(err, { tag: 'admin-abandoned-checkouts-post' })
  }
}
