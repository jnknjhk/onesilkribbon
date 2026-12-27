import { supabaseAdmin } from '@osr/core/lib/supabase'
import { getAuthUser as getUser } from '@osr/core/lib/get-auth-user'
import { errorResponse } from '@osr/core/lib/api-error'
import { claimGuestOrders } from '@/lib/user-records'
import { currentShipment } from '@/lib/tracking-parcels'

// Customer responses must never include internal notes or payment provider IDs.
const ORDER_FIELDS = 'id,order_number,status,subtotal_gbp,vat_amount_gbp,shipping_gbp,discount_gbp,total_gbp,settlement_currency,settlement_subtotal,settlement_shipping,settlement_discount,settlement_total,settlement_amount_minor,created_at,shipping_name,shipping_line1,shipping_line2,shipping_city,shipping_state,shipping_postcode,shipping_country,payment_method,tracking_number,tracking_carrier,tracking_url,shipped_at,delivered_at'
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
      .from('order_items').select('id,product_name,sku_description,quantity,unit_price_gbp,line_total_gbp').eq('order_id', orderId)
    if (itemsError) return privateError(itemsError, { tag: 'user-order-items' })

    const { data: tracking, error: trackingError } = await supabaseAdmin
      .from('tracking_events').select('id,status,message,location,event_time,tracking_number,carrier').eq('order_id', orderId)
      .order('event_time', { ascending: false })
    if (trackingError) return privateError(trackingError, { tag: 'user-order-tracking' })

    // The account timeline describes the current parcel only; old-carrier
    // checkpoints stay in the back-office history.
    const shipment = currentShipment((tracking || []).map(row => ({
      ...row, trackingNumber: row.tracking_number,
    })), order.tracking_number, order.tracking_carrier)
    return reply({ order, items: items || [], tracking: shipment })
  }

  const { data: orders, error } = await supabaseAdmin
    .from('orders')
    .select('id, order_number, status, discount_gbp, total_gbp, settlement_currency, settlement_total, settlement_amount_minor, created_at, shipping_name, shipping_country, tracking_number, tracking_carrier, tracking_url')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })

  if (error) return privateError(error, { tag: 'user-orders-get' })
  return reply({ orders: orders || [] })
}
