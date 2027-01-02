import { supabaseAdmin } from '@osr/core/lib/supabase'
import { getAuthUser as getUser } from '@osr/core/lib/get-auth-user'
import { errorResponse } from '@osr/core/lib/api-error'
import { claimGuestOrders } from '@/lib/user-records'
import { currentShipment } from '@/lib/tracking-parcels'

// Customer responses must never include internal notes or payment provider IDs.
const ORDER_FIELDS = 'id,order_number,status,subtotal_gbp,vat_amount_gbp,shipping_gbp,discount_gbp,total_gbp,settlement_currency,settlement_subtotal,settlement_shipping,settlement_discount,settlement_total,settlement_amount_minor,fx_rate_snapshot,refund_reason,cancel_reason,created_at,shipping_name,shipping_line1,shipping_line2,shipping_city,shipping_state,shipping_postcode,shipping_country,payment_method,tracking_number,tracking_carrier,tracking_url,shipped_at,delivered_at'
const reply = (data, options = {}) => Response.json(data, {
  ...options,
  headers: {
    'Cache-Control': 'private, no-store',
    Vary: 'Authorization, Cookie',
    ...(options.headers || {}),
  },
})
const privateError = (err, options) => {
  const response = errorResponse(err, options)
  response.headers?.set?.('Cache-Control', 'private, no-store')
  response.headers?.set?.('Vary', 'Authorization, Cookie')
  return response
}
// A malformed id must be a clean 404, not a Postgres uuid cast error reported to Sentry.
const isInvalidUuidError = error => error?.code === '22P02' ||
  /invalid input syntax for type uuid/i.test(error?.message || '')

// GET /api/user/orders — 获取订单列表
// GET /api/user/orders?id=xxx — 获取单个订单详情（含物流）
export async function GET(request) {
  const user = await getUser(request)
  if (!user) return reply({ error: 'Unauthorized' }, { status: 401 })

  // Existing accounts may have placed guest orders before signing up. Claim them
  // before reading the list so the account page shows the full order history.
  await claimGuestOrders(user)

  const { searchParams } = new URL(request.url)
  const orderId = searchParams.get('id')

  if (orderId) {
    const { data: order, error } = await supabaseAdmin
      .from('orders')
      .select(ORDER_FIELDS)
      .eq('id', orderId)
      .eq('user_id', user.id)
      .maybeSingle()

    if (error) {
      if (isInvalidUuidError(error)) return reply({ error: 'Order not found' }, { status: 404 })
      return privateError(error, { tag: 'user-order-detail' })
    }
    if (!order) return reply({ error: 'Order not found' }, { status: 404 })

    const { data: items, error: itemsError } = await supabaseAdmin
      .from('order_items').select('id,product_id,product_name,sku_description,quantity,unit_price_gbp,line_total_gbp').eq('order_id', orderId)
    if (itemsError) return privateError(itemsError, { tag: 'user-order-items' })

    let enrichedItems = Array.isArray(items) ? items : []
    const productIds = [...new Set(enrichedItems.map(item => item.product_id).filter(Boolean))]
    if (productIds.length) {
      try {
        const prodQuery = supabaseAdmin.from('products')?.select?.('id,slug,collection')?.in?.('id', productIds)?.eq?.('is_active', true)
        const prodRes = prodQuery ? await prodQuery : null
        if (!prodRes?.error && Array.isArray(prodRes?.data)) {
          const hrefById = new Map(
            prodRes.data
              .filter(p => p?.id && p?.slug && p?.collection)
              .map(p => [p.id, `/collections/${p.collection}/${p.slug}`])
          )
          enrichedItems = enrichedItems.map(item => ({
            ...item,
            product_href: hrefById.get(item.product_id) || null,
          }))
        }
      } catch { /* non-fatal: product links are optional enhancements */ }
    }

    const { data: tracking, error: trackingError } = await supabaseAdmin
      .from('tracking_events').select('id,status,message,location,event_time,tracking_number,carrier').eq('order_id', orderId)
      .order('event_time', { ascending: false })
    if (trackingError) return privateError(trackingError, { tag: 'user-order-tracking' })

    // The account timeline describes the current parcel only; old-carrier
    // checkpoints stay in the back-office history.
    const shipment = currentShipment((tracking || []).map(row => ({
      ...row, trackingNumber: row.tracking_number,
    })), order.tracking_number, order.tracking_carrier)
    return reply({ order, items: enrichedItems, tracking: shipment })
  }

  const { data: orders, error } = await supabaseAdmin
    .from('orders')
    .select('id, order_number, status, payment_method, discount_gbp, total_gbp, settlement_currency, settlement_total, settlement_amount_minor, created_at, shipping_name, shipping_country, tracking_number, tracking_carrier, tracking_url')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })

  if (error) return privateError(error, { tag: 'user-orders-get' })
  return reply({ orders: orders || [] })
}

// POST /api/user/orders — 客户自主确认收货（仅限本人 shipped 状态的订单）
export async function POST(request) {
  const user = await getUser(request)
  if (!user) return reply({ error: 'Unauthorized' }, { status: 401 })

  await claimGuestOrders(user)

  const body = await request.json().catch(() => null)
  const orderId = typeof body?.orderId === 'string' ? body.orderId.trim() : ''
  const action = typeof body?.action === 'string' ? body.action.trim() : ''
  if (!orderId || action !== 'confirm_delivery') {
    return reply({ error: 'Invalid request' }, { status: 400 })
  }

  const deliveredAt = new Date().toISOString()
  const { data: updated, error } = await supabaseAdmin
    .from('orders')
    .update({ status: 'delivered', delivered_at: deliveredAt })
    .eq('id', orderId)
    .eq('user_id', user.id)
    .eq('status', 'shipped')
    .select(ORDER_FIELDS)
    .maybeSingle()

  if (error) {
    if (isInvalidUuidError(error)) return reply({ error: 'Order not found' }, { status: 404 })
    return privateError(error, { tag: 'user-order-confirm-delivery' })
  }
  if (!updated) {
    return reply({ error: 'Only shipped orders can be marked as received.' }, { status: 409 })
  }

  try {
    const { error: eventError } = await supabaseAdmin.from('tracking_events').insert({
      order_id: updated.id,
      tracking_number: updated.tracking_number || '',
      carrier: updated.tracking_carrier || null,
      status: 'Delivered',
      message: 'Delivery confirmed by customer',
      location: updated.shipping_city || null,
      event_time: deliveredAt,
    })
    if (eventError) {
      console.error('[user-orders] delivery confirmation event failed:', eventError.message || eventError)
    }
  } catch (err) {
    console.error('[user-orders] delivery confirmation event failed:', err?.message || err)
  }

  return reply({ ok: true, order: updated })
}
