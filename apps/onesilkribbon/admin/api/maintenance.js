// /api/admin/maintenance —— 数据维护（设置 → 数据维护）。
// 除定时执行的隐私保留期日志清理（admin_prune_operational_data，只清理过期邮件与订阅临时数据）外，
// 所有清理都要人工点击确认，程序不会自动删任何东西——这些数据删了就回不来。
// 未付款订单只“关闭 + 释放库存预留”，不物理删除；支付证据、历史订单和审计记录都保留。
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { verifyAdmin } from '../auth'
import { errorResponse } from '@osr/core/lib/api-error'
import { REVENUE_STATUSES } from '../lib/status'
import { fetchAll } from './_helpers'
import { recordAdminAction } from '../lib/audit'
import { reconcileExpiredStripeReservations } from '../../lib/stripe-reservations'
import { cancelUnpaidOrder } from '../../lib/checkout-cancel'

const SESSION_PROTECTION_BATCH = 100

async function readProtectedSessionNumbers(orderNumbers) {
  const protectedSet = new Set()
  const unique = [...new Set((orderNumbers || []).filter(Boolean))]
  for (let i = 0; i < unique.length; i += SESSION_PROTECTION_BATCH) {
    const batch = unique.slice(i, i + SESSION_PROTECTION_BATCH)
    const [checkouts, receipts] = await Promise.all([
      supabaseAdmin.from('payment_checkouts').select('order_number').in('order_number', batch),
      supabaseAdmin.from('payment_receipts').select('order_number').in('order_number', batch),
    ])
    if (checkouts.error) throw checkouts.error
    if (receipts.error) throw receipts.error
    for (const r of [...(checkouts.data || []), ...(receipts.data || [])]) {
      if (r?.order_number) protectedSet.add(r.order_number)
    }
  }
  return protectedSet
}

const STALE_DAYS = 7 // 超过这么多天还停在待付款的订单，视为顾客已放弃
// 与 2026-12-18-retention-cleanup.sql 中的保留期保持一致。
const RETENTION_POLICY = {
  attemptsHours: 48,
  requestsDays: 30,
  emailSubjectMonths: 12,
  emailRecipientMonths: 24,
}

export async function GET() {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    // 打开数据维护页时顺带清理过期且已经 Stripe 确认未付款的结账预占，
    // 避免漏投的 checkout.session.expired webhook 永久占用库存。
    if (typeof reconcileExpiredStripeReservations === 'function') {
      try { await reconcileExpiredStripeReservations() }
      catch (err) { console.error('[maintenance] expired Stripe reservation sweep failed:', err?.message || err) }
    }
    const cutoff = new Date(Date.now() - STALE_DAYS * 86400000).toISOString()
    const [stalePending, expiredSessions, allOrders, items] = await Promise.all([
      // 滞留的待付款订单：顾客点了结账但没付钱，会一直混在订单和客户统计里
      fetchAll(() => supabaseAdmin.from('orders')
        .select('id, order_number, customer_email, total_gbp, created_at, payment_method')
        .eq('status', 'pending').lt('created_at', cutoff).order('created_at').order('id')),
      // 过期的 PayPal 临时下单数据：正常付款后保留用于对账；只有没有支付证据的旧记录可删
      fetchAll(() => supabaseAdmin.from('paypal_sessions')
        .select('id, order_number, created_at, expires_at')
        .lt('expires_at', new Date().toISOString()).order('created_at').order('id')),
      // 已付款但没有商品明细的订单：发不了货，要人工核对。
      // 口径必须和工作台 admin_dashboard().needsReview 一致（paid/shipped/delivered）。
      fetchAll(() => supabaseAdmin.from('orders')
        .select('id, order_number, status, total_gbp, customer_email, created_at')
        .in('status', REVENUE_STATUSES).order('id')),
      fetchAll(() => supabaseAdmin.from('order_items').select('order_id').order('id')),
    ])
    for (const r of [stalePending, expiredSessions, allOrders, items]) if (r.error) throw r.error

    const withItems = new Set(items.data.map(i => i.order_id))
    const missingItems = allOrders.data.filter(o => !withItems.has(o.id) && REVENUE_STATUSES.includes(o.status))

    // 有 payment_checkouts / payment_receipts 的 session 受数据库触发器保护，
    // 不能删；分批查询避免 >1000 条时被 PostgREST 截断或触发 URL 长度限制。
    const sessionNumbers = expiredSessions.data.map(s => s.order_number).filter(Boolean)
    const protectedSessions = await readProtectedSessionNumbers(sessionNumbers)
    const deletableSessions = expiredSessions.data.filter(s => !protectedSessions.has(s.order_number))

    return Response.json({
      staleDays: STALE_DAYS,
      retentionPolicy: RETENTION_POLICY,
      stalePending: stalePending.data,
      expiredSessions: deletableSessions,
      missingItems,
    })
  } catch (err) {
    return errorResponse(err, { tag: 'admin-maintenance-get' })
  }
}

// body: { action: 'closeOrders' | 'deleteSessions', ids: [...] }
//   或 { action: 'pruneOperationalData' }（立即执行隐私保留期日志清理，不需要 ids）
export async function POST(req) {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const { action, ids } = await req.json()

    if (action === 'pruneOperationalData') {
      const { data, error } = await supabaseAdmin.rpc('admin_prune_operational_data')
      if (error) {
        if (error.code === 'PGRST202' || error.code === '42883') {
          return Response.json({ error: '数据库迁移尚未执行，请先执行 2026-12-18-retention-cleanup.sql' }, { status: 503 })
        }
        throw error
      }
      const counts = data && typeof data === 'object' && !Array.isArray(data) ? data : {}
      await recordAdminAction(admin, 'maintenance.prune_operational_data', { detail: counts })
      return Response.json({ success: true, counts })
    }

    if (!Array.isArray(ids) || ids.length === 0) {
      return Response.json({ error: '没有选中任何记录' }, { status: 400 })
    }

    if (action === 'closeOrders' || action === 'deleteOrders') {
      // 只能关闭超过 STALE_DAYS 的待付款订单——已付款/已发货的订单是财务凭证，绝不能从这里动。
      const staleCutoffMs = Date.now() - STALE_DAYS * 86400000
      const { data: targets, error: readErr } = await supabaseAdmin.from('orders')
        .select('id, order_number, status, created_at, payment_method, payment_intent_id').in('id', ids)
      if (readErr) throw readErr
      if ((targets || []).some(o => o.status !== 'pending')) {
        return Response.json({ error: '只能关闭待付款订单，选中的里面有已付款或已发货的订单' }, { status: 400 })
      }
      if ((targets || []).some(o => o.created_at && new Date(o.created_at).getTime() > staleCutoffMs)) {
        return Response.json({ error: `仅允许批量关闭超过 ${STALE_DAYS} 天未付款的滞留订单` }, { status: 400 })
      }
      if (!targets?.length) return Response.json({ success: true, closed: 0, blocked: [] })

      // 优先通过 cancelUnpaidOrder 向 Stripe/PayPal 核验真实状态再释放预占；
      // 防止漏投 webhook 的已付款单或正在捕获中的订单被误关。
      const results = []
      for (const order of targets) {
        try {
          if (typeof cancelUnpaidOrder === 'function') {
            const outcome = await cancelUnpaidOrder(order.order_number, '后台清理长期未付款订单')
            if (outcome?.ok === false) {
              results.push({ order_number: order.order_number, ok: false, error: outcome.error || '订单状态不允许关闭' })
            } else {
              results.push({ order_number: order.order_number, ok: true, status: outcome?.status || 'cancelled' })
            }
          } else {
            const { data, error } = await supabaseAdmin.rpc('close_unpaid_order', {
              p_order_number: order.order_number,
              p_reason: '后台清理长期未付款订单',
            })
            if (error) results.push({ order_number: order.order_number, ok: false, error: error.message })
            else results.push({ order_number: order.order_number, ok: true, status: data?.status })
          }
        } catch (err) {
          results.push({ order_number: order.order_number, ok: false, error: err?.message || '关闭失败' })
        }
      }
      await recordAdminAction(admin, 'maintenance.close_orders', {
        detail: {
          requested: targets.length,
          closed: results.filter(r => r.ok).length,
          blocked: results.filter(r => !r.ok).length,
        },
      })
      return Response.json({
        success: true,
        closed: results.filter(r => r.ok).length,
        blocked: results.filter(r => !r.ok),
      })
    }

    if (action === 'deleteSessions') {
      // Never trust client ids: only rows that are already expired and have no
      // payment evidence may be deleted. Re-check both conditions server-side.
      const nowIso = new Date().toISOString()
      const { data: expired, error: readErr } = await supabaseAdmin.from('paypal_sessions')
        .select('id, order_number').in('id', ids).lt('expires_at', nowIso)
      if (readErr) return errorResponse(readErr, { tag: 'admin-maintenance-delete-sessions' })

      const eligible = (expired || []).filter(session => session?.id)
      const orderNumbers = [...new Set(eligible.map(session => session.order_number).filter(Boolean))]
      let protectedSessions = new Set()
      try {
        protectedSessions = await readProtectedSessionNumbers(orderNumbers)
      } catch (err) {
        return errorResponse(err, { tag: 'admin-maintenance-delete-sessions' })
      }

      const deletableIds = eligible
        .filter(session => !session.order_number || !protectedSessions.has(session.order_number))
        .map(session => session.id)
      let deleted = 0
      if (deletableIds.length > 0) {
        const { error } = await supabaseAdmin.from('paypal_sessions').delete()
          .in('id', deletableIds).lt('expires_at', nowIso)
        if (error) return errorResponse(error, { tag: 'admin-maintenance-delete-sessions' })
        deleted = deletableIds.length
      }
      const skipped = Math.max(0, ids.length - deleted)
      await recordAdminAction(admin, 'maintenance.delete_sessions', {
        detail: { requested: ids.length, deleted, skipped },
      })
      return Response.json({ success: true, deleted, skipped })
    }

    return Response.json({ error: '不支持的操作' }, { status: 400 })
  } catch (err) {
    return errorResponse(err, { tag: 'admin-maintenance-post' })
  }
}
