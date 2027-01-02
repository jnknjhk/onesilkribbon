import { recordAdminAction } from '../lib/audit'
// /api/admin/orders —— 订单接口（app/api/admin/orders/route.js 只是转出这里的 GET / PATCH）
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { verifyAdmin } from '../auth'
import { errorResponse } from '@osr/core/lib/api-error'
import { ORDER_TABS, DEFAULT_ORDER_TAB, tabStatuses, CAN } from '../lib/status'
import { cleanSearch, fetchAll, isMissingRpc } from './_helpers'
import { attachInternalPackingNames, canAccessInternalProductNames } from '../lib/internal-product-names'

const MAX_PAGE_SIZE = 100

function unauthorized() {
  return Response.json({ error: 'Unauthorized' }, { status: 401 })
}

// 每个页签有多少单（页签上的数字、侧边栏"待发货"角标）
// 优先用数据库一次聚合；函数还没应用时回退到按页签逐个 count。
async function tabCounts() {
  const { data, error } = await supabaseAdmin.rpc('admin_order_status_counts')

  if (!error) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('Invalid order count response')
    }
    const byStatus = Object.fromEntries(
      Object.entries(data).map(([status, count]) => [status, Number(count) || 0])
    )
    const all = Object.values(byStatus).reduce((sum, count) => sum + count, 0)
    return Object.fromEntries(ORDER_TABS.map(t => [
      t.key,
      t.statuses ? t.statuses.reduce((sum, status) => sum + (byStatus[status] || 0), 0) : all,
    ]))
  }
  if (!isMissingRpc(error)) throw error

  const entries = await Promise.all(ORDER_TABS.map(async t => {
    let q = supabaseAdmin.from('orders').select('id', { count: 'exact', head: true })
    if (t.statuses) q = q.in('status', t.statuses)
    const { count, error: countError } = await q
    if (countError || !Number.isInteger(count)) throw countError || new Error('Missing order count')
    return [t.key, count]
  }))
  return Object.fromEntries(entries)
}

// 列表每一行带上"买了什么"的简短描述，不用点进去就知道要拿什么货
async function attachItemSummary(orders) {
  const ids = orders.map(o => o.id)
  if (ids.length === 0) return orders
  const { data: items, error } = await fetchAll(() => supabaseAdmin
    .from('order_items').select('id, order_id, product_name, sku_description, quantity')
    .in('order_id', ids).order('id'))
  if (error) throw error
  const byOrder = {}
  for (const it of items || []) (byOrder[it.order_id] ||= []).push(it)
  return orders.map(o => {
    const list = byOrder[o.id] || []
    const qty = list.reduce((n, i) => n + (i.quantity || 0), 0)
    const first = list[0]
    return {
      ...o,
      item_count: qty,
      item_summary: first
        ? `${first.product_name}${first.sku_description ? ' · ' + first.sku_description : ''} ×${first.quantity}${list.length > 1 ? ` 等 ${list.length} 种` : ''}`
        : '',
    }
  })
}

async function orderDetail(number, admin) {
  const { data: order, error } = await supabaseAdmin
    .from('orders').select('*').eq('order_number', number).maybeSingle()
  if (error) return errorResponse(error, { tag: 'admin-order-detail' })
  if (!order) return Response.json({ error: '找不到这个订单' }, { status: 404 })

  const [itemsRes, eventsRes, emailsRes, disputesRes, refundsRes, refundReqRes, includeInternalNames] = await Promise.all([
    supabaseAdmin.from('order_items').select('*').eq('order_id', order.id),
    supabaseAdmin.from('tracking_events').select('*').eq('order_id', order.id).order('event_time', { ascending: true }),
    supabaseAdmin.from('email_log').select('id, kind, to_email, subject, status, error, created_at, provider_id')
      .eq('order_number', order.order_number).order('created_at', { ascending: true }),
    supabaseAdmin.from('payment_disputes')
      .select('provider, dispute_id, status, reason, amount_pence, currency, evidence_due_by, opened_at, resolved_at')
      .eq('order_number', order.order_number).order('opened_at', { ascending: false }),
    supabaseAdmin.from('payment_refunds')
      .select('provider, refund_id, amount_pence, currency, full_refund, created_at')
      .eq('order_number', order.order_number).order('created_at', { ascending: false }),
    supabaseAdmin.from('refund_requests')
      .select('manual, restock, reason, provider_id, provider_status, completed_at, created_at')
      .eq('order_id', order.id).maybeSingle(),
    canAccessInternalProductNames(supabaseAdmin, admin),
  ])
  if (itemsRes.error) return errorResponse(itemsRes.error, { tag: 'admin-order-items' })
  if (eventsRes.error) return errorResponse(eventsRes.error, { tag: 'admin-order-events' })
  if (emailsRes.error) return errorResponse(emailsRes.error, { tag: 'admin-order-emails' })
  // 迁移尚未执行时，订单详情仍然可用，争议/退款明细区只是不显示。
  if (disputesRes.error && !['PGRST205', '42P01'].includes(disputesRes.error.code)) {
    return errorResponse(disputesRes.error, { tag: 'admin-order-disputes' })
  }
  if (refundsRes.error && !['PGRST205', '42P01'].includes(refundsRes.error.code)) {
    return errorResponse(refundsRes.error, { tag: 'admin-order-refunds' })
  }
  if (refundReqRes.error && !['PGRST205', '42P01'].includes(refundReqRes.error.code)) {
    return errorResponse(refundReqRes.error, { tag: 'admin-order-refund-request' })
  }
  const items = itemsRes.data || []
  return Response.json({
    order,
    items: includeInternalNames ? await attachInternalPackingNames(supabaseAdmin, items) : items,
    events: eventsRes.data || [],
    emails: emailsRes.data || [],
    disputes: disputesRes.error ? [] : (disputesRes.data || []),
    refunds: refundsRes.error ? [] : (refundsRes.data || []),
    refundRequest: refundReqRes.error ? null : (refundReqRes.data || null),
  })
}

export async function GET(req) {
  const admin = await verifyAdmin()
  if (!admin) return unauthorized()

  try {
    const { searchParams } = new URL(req.url)

    if (searchParams.get('countsOnly')) {
      return Response.json({ counts: await tabCounts() })
    }

    // 旧接口：单个订单的商品明细（保留兼容）
    const itemsFor = searchParams.get('itemsFor')
    if (itemsFor) {
      const { data, error } = await supabaseAdmin.from('order_items').select('*').eq('order_id', itemsFor)
      if (error) return errorResponse(error, { tag: 'admin-orders-items' })
      return Response.json({ items: data || [] })
    }

    const number = searchParams.get('number')
    if (number) return await orderDetail(number, admin)

    // 打印装箱单：一次取多张订单和各自的商品
    const numbers = searchParams.get('numbers')
    if (numbers) {
      const list = numbers.split(',').map(s => s.trim()).filter(Boolean).slice(0, 100)
      const { data: orders, error } = await supabaseAdmin.from('orders').select('*').in('order_number', list)
      if (error) return errorResponse(error, { tag: 'admin-orders-print' })
      const ids = (orders || []).map(o => o.id)
      const { data: items, error: itemsError } = ids.length
        ? await fetchAll(() => supabaseAdmin.from('order_items').select('*').in('order_id', ids).order('id'))
        : { data: [] }
      if (itemsError) return errorResponse(itemsError, { tag: 'admin-orders-print-items' })
      const byOrder = {}
      for (const it of items || []) (byOrder[it.order_id] ||= []).push(it)
      // 按请求里的顺序返回
      const map = Object.fromEntries((orders || []).map(o => [o.order_number, { ...o, items: byOrder[o.id] || [] }]))
      return Response.json({ orders: list.map(n => map[n]).filter(Boolean) })
    }

    // 列表：服务端分页 + 筛选 + 搜索（以前是一次拉 2000 条在浏览器里筛，超出的订单直接看不到）
    const tab = ORDER_TABS.some(t => t.key === searchParams.get('tab')) ? searchParams.get('tab') : DEFAULT_ORDER_TAB
    const q = cleanSearch(searchParams.get('q'))
    const fromDate = (searchParams.get('from') || '').trim()
    const toDate = (searchParams.get('to') || '').trim()
    const isExport = searchParams.get('export') === '1'
    const page = Math.max(1, parseInt(searchParams.get('page'), 10) || 1)
    const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, parseInt(searchParams.get('pageSize'), 10) || 30))
    const from = (page - 1) * pageSize
    const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

    const buildFilteredQuery = () => {
      let query = supabaseAdmin.from('orders').select('*', { count: 'exact' })
      const statuses = tabStatuses(tab)
      const country = searchParams.get('country')
      const payment = searchParams.get('payment')
      if (country && /^[A-Z]{2}$/.test(country)) query = query.eq('shipping_country', country)
      if (payment === 'stripe' || payment === 'paypal') query = query.eq('payment_method', payment)
      if (statuses) query = query.in('status', statuses)
      if (DATE_RE.test(fromDate)) query = query.gte('created_at', `${fromDate}T00:00:00.000Z`)
      if (DATE_RE.test(toDate)) query = query.lte('created_at', `${toDate}T23:59:59.999Z`)
      if (q) query = query.or(`order_number.ilike.%${q}%,customer_email.ilike.%${q}%,shipping_name.ilike.%${q}%,tracking_number.ilike.%${q}%`)
      // 待发货按"等得最久的在前"，其它按最新在前
      return tab === 'to_ship'
        ? query.order('created_at', { ascending: true }).order('id', { ascending: true })
        : query.order('created_at', { ascending: false }).order('id', { ascending: false })
    }

    if (isExport) {
      const { data, error } = await buildFilteredQuery().range(0, 999)
      if (error) return errorResponse(error, { tag: 'admin-orders-export' })
      const enriched = await attachItemSummary(data || [])
      return Response.json({ orders: enriched, total: enriched.length, truncated: enriched.length >= 1000 })
    }

    const { data, error, count } = await buildFilteredQuery().range(from, from + pageSize - 1)
    if (error) return errorResponse(error, { tag: 'admin-orders-list' })

    const total = count || 0
    return Response.json({
      orders: await attachItemSummary(data || []),
      total, page, pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
      tab,
    })
  } catch (err) {
    return errorResponse(err, { tag: 'admin-orders-get' })
  }
}

// PATCH /api/admin/orders — { id, action: 'deliver' | 'note', notes? }
// 取消未付款订单由 app/api/admin/orders/route.js 拦截并走 cancelUnpaidOrder，
// 这里不再保留直接改状态的影子路径。
export async function PATCH(req) {
  const admin = await verifyAdmin()
  if (!admin) return unauthorized()

  try {
    const { id, action, notes } = await req.json()
    if (!id || !action) return Response.json({ error: '缺少订单 ID 或操作类型' }, { status: 400 })

    const { data: current, error: readErr } = await supabaseAdmin
      .from('orders').select('id, status, tracking_number, tracking_carrier, shipping_city').eq('id', id).maybeSingle()
    if (readErr) return errorResponse(readErr, { tag: 'admin-orders-read' })
    if (!current) return Response.json({ error: '找不到这个订单' }, { status: 404 })

    // 手动标记送达。接了 AfterShip 的话物流商说签收就会自动写 delivered_at，
    // 但没接 / 物流商不回传时需要能手动确认，否则订单永远停在"已发货"。
    if (action === 'deliver') {
      if (!CAN.deliver(current.status)) {
        return Response.json({ error: '只有已发货的订单才能标记送达' }, { status: 409 })
      }
      const deliveredAt = new Date().toISOString()
      const { data, error } = await supabaseAdmin.from('orders').update({
        status:       'delivered',
        delivered_at: deliveredAt,
      }).eq('id', id).eq('status', current.status).select().maybeSingle()
      if (error) return errorResponse(error, { tag: 'admin-orders-deliver' })
      if (!data) return Response.json({ error: '订单状态已变化，请刷新后再操作' }, { status: 409 })

      await recordAdminAction(admin, 'order.deliver', { targetType: 'order', targetId: id })
      let historySaved = true
      try {
        const { error: historyError } = await supabaseAdmin.from('tracking_events').insert({
          order_id:        id,
          // tracking_events.tracking_number is NOT NULL; manual delivery can
          // legitimately happen before a carrier number is recorded.
          tracking_number: data.tracking_number || '',
          carrier:         data.tracking_carrier || null,
          status:          'Delivered',
          message:         'Delivered (confirmed by studio)',
          location:        data.shipping_city || null,
          event_time:      deliveredAt,
        })
        if (historyError) throw historyError
      } catch (err) {
        historySaved = false
        errorResponse(err, { tag: 'admin-orders-deliver-history' })
      }
      if (data.customer_email && data.customer_email !== 'deleted-customer@invalid') {
        try {
          const emailMod = await import('@/lib/email')
          if (typeof emailMod?.sendDeliveryConfirmation === 'function') {
            await emailMod.sendDeliveryConfirmation({
              order: data,
              reviewHref: `/account/orders/${encodeURIComponent(data.id)}`,
              deliveryKey: `delivery/${data.order_number}`,
            })
          }
        } catch { /* non-fatal: delivery status already saved */ }
      }
      return Response.json({ success: true, order: data, historySaved })
    }

    // 内部备注（orders.notes，只有后台看得到）
    if (action === 'note') {
      const text = String(notes ?? '').slice(0, 4000)
      const { data, error } = await supabaseAdmin.from('orders')
        .update({ notes: text || null }).eq('id', id).select().single()
      if (error) return errorResponse(error, { tag: 'admin-orders-note' })
      await recordAdminAction(admin, 'order.note', { targetType: 'order', targetId: id })
      return Response.json({ success: true, order: data })
    }

    return Response.json({ error: '不支持的操作' }, { status: 400 })
  } catch (err) {
    return errorResponse(err, { tag: 'admin-orders-patch' })
  }
}
