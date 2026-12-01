import { supabaseAdmin } from '@osr/core/lib/supabase'
import { carrierKey, currentShipment } from '@/lib/tracking-parcels'

const reply = (body,options) => Response.json(body,{...options,headers:{'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'}})

const STATUS_STEPS = {
  'Pending': 0, 'InfoReceived': 1, 'InTransit': 3,
  'OutForDelivery': 3, 'AttemptFail': 3, 'Delivered': 4,
  'Exception': 3, 'Expired': 1,
}
const KNOWN_STATUS = status => typeof status === 'string' && Object.hasOwn(STATUS_STEPS, status)

function displayDate(value) {
  const date = value ? new Date(value) : new Date()
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

// Fallback presentation derived from the order itself; used when the carrier
// API is unavailable and no archived checkpoint is newer than the order state.
function orderFallback(order) {
  // delivered_at alone is not proof for the current parcel: legacy rows may
  // carry a timestamp from a previous shipment. Only a delivered order state
  // (manual confirmation / verified final state) is unconditional.
  if (order.status === 'delivered') {
    return { status: 'Delivered', step: 4, message: 'Order delivered', time: order.delivered_at || order.created_at }
  }
  if (order.status === 'shipped') {
    return { status: 'InTransit', step: 3, message: 'Order dispatched', time: order.shipped_at || order.created_at }
  }
  if (order.status === 'paid') {
    return { status: 'Processing', step: 1, message: 'Order received and being prepared', time: order.created_at }
  }
  return { status: order.status || 'pending', step: 0, message: 'Order received', time: order.created_at }
}

function archivedEvents(rows) {
  return (rows || []).map(row => ({
    time: row.event_time || row.created_at,
    location: row.location || '',
    message: row.message || row.status || '',
    status: row.status || null,
    trackingNumber: row.tracking_number || '',
    carrier: row.carrier || '',
  }))
}

// History belongs to a parcel, not just to an order: after a carrier or
// tracking number changes, the storefront must not present the previous
// parcel's progress as the current shipment. The shared helper keeps the
// storefront, customer account and back office on the same identity rule.

function carrierEvents(checkpoints, tracking) {
  return (checkpoints || []).map(cp => ({
    time: cp.checkpoint_time ? new Date(cp.checkpoint_time).toISOString() : null,
    location: cp.location || cp.country_name || '',
    message: cp.message || '',
    status: cp.tag || tracking?.tag || null,
  }))
}

function mergeEvents(...lists) {
  const seen = new Set()
  const merged = []
  for (const event of lists.flat()) {
    if (!event?.time || !event.message) continue
    const time = new Date(event.time)
    if (Number.isNaN(time.getTime())) continue
    const key = `${time.toISOString()}|${event.message}`
    if (seen.has(key)) continue
    seen.add(key)
    merged.push({ ...event, time: time.toISOString() })
  }
  return merged.sort((a, b) => new Date(b.time) - new Date(a.time))
}

export async function GET() {
  return reply({error:'Please use the tracking form.'},{status:405})
}

export async function POST(req) {
  let body
  try { body = await req.json() } catch { return reply({error:'Invalid request'},{status:400}) }
  const orderNumber = typeof body?.order==='string' ? body.order.trim() : ''
  const email = typeof body?.email==='string' ? body.email.trim() : ''

  // 光凭订单号就能查到收件人、城市和物流单号，所以必须同时验证下单邮箱
  // 才返回任何信息。当前订单号是 OSR-年份-UUID，但这道双因子校验仍然必要。
  if (!orderNumber || orderNumber.length>100 || !email || email.length>254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) {
    return reply({ error: 'Order number and email are required' }, { status: 400 })
  }

  try {
    const { data: order, error } = await supabaseAdmin
      .from('orders')
      .select('*')
      .eq('order_number', orderNumber)
      .maybeSingle()

    // 邮箱不符和订单不存在返回完全相同的响应——否则这个接口就变成了
    // "订单号是否存在" 的探测器，仍然能被拿来枚举
    const emailMatches = order &&
      (order.customer_email || '').trim().toLowerCase() === email.trim().toLowerCase()

    if (error || !order || !emailMatches) {
      return reply({ error: 'Order not found' }, { status: 404 })
    }

    const maskedName = order.shipping_name
      ? order.shipping_name.split(' ').map((w, i) => i === 0 ? w : w[0] + '***').join(' ')
      : null

    const { data: archivedRows, error: archiveError } = await supabaseAdmin
      .from('tracking_events').select('event_time, message, location, status, tracking_number, carrier, created_at')
      .eq('order_id', order.id).order('event_time', { ascending: true })
    // A read failure must not make a known order look untracked; the carrier
    // response (if any) and the order status still produce a usable answer.
    if (archiveError) console.error('[tracking] archive read failed:', archiveError.message)
    const archived = archivedEvents(archiveError ? [] : archivedRows)
    const shipmentNumber = order.tracking_number
    const shipmentCarrier = order.tracking_carrier || null

    if (!shipmentNumber) {
      const fallback = orderFallback(order)
      return reply({
        orderNumber: order.order_number,
        status: fallback.status,
        statusStep: fallback.step,
        carrier: null,
        trackingNumber: null,
        estimatedDelivery: 'To be confirmed',
        shippingName: maskedName,
        shippingCity: order.shipping_city,
        shippingCountry: order.shipping_country,
        events: mergeEvents(currentShipment(archived, '', shipmentCarrier),
          [{ ...fallback, location: 'One Silk Ribbon Studio' }]).map(event => ({
          date: displayDate(event.time), location: event.location || '', message: event.message,
        })),
      })
    }

    // Fetch from AfterShip if configured. Any failure falls back to the local
    // archive and the order's own status instead of pretending the parcel is
    // merely "in transit" or replacing history with one generic event.
    let tracking = null
    let carrierUnavailable = false
    let carrierChecked = false
    if (process.env.AFTERSHIP_API_KEY) {
      carrierChecked = true
      try {
        const aftershipRes = await fetch(
          `https://api.aftership.com/v4/trackings/${encodeURIComponent(shipmentCarrier)}/${encodeURIComponent(shipmentNumber)}`,
          { headers: { 'aftership-api-key': process.env.AFTERSHIP_API_KEY }, signal: AbortSignal.timeout(8000) }
        )
        const aftershipData = await aftershipRes.json().catch(() => ({}))
        if (!aftershipRes.ok || aftershipData.data?.tracking == null) carrierUnavailable = true
        else tracking = aftershipData.data.tracking
      } catch (e) {
        carrierUnavailable = true
        console.error('AfterShip error:', e.message)
      }
    }

    // The response must describe the parcel that was queried. A late or
    // mismatched carrier payload cannot be used for a different shipment.
    if (tracking) {
      const providerNumber = tracking.tracking_number != null ? String(tracking.tracking_number) : ''
      const providerCarrier = carrierKey(tracking.slug || tracking.carrier_code)
      const expectedCarrier = carrierKey(shipmentCarrier)
      if ((providerNumber && providerNumber !== shipmentNumber) ||
          (providerCarrier && expectedCarrier && providerCarrier !== expectedCarrier)) {
        console.warn('[tracking] carrier response does not match the queried shipment; ignoring',
          { queried: shipmentNumber, returned: providerNumber })
        tracking = null
        carrierUnavailable = true
      }
    }

    if (tracking?.checkpoints?.length) {
      try {
        const events = tracking.checkpoints
          .map(cp => ({
            tracking_number: shipmentNumber,
            carrier: shipmentCarrier,
            status: cp.tag || tracking.tag || 'InTransit',
            message: cp.message || null,
            location: cp.location || cp.country_name || null,
            event_time: cp.checkpoint_time ? new Date(cp.checkpoint_time).toISOString() : null,
          }))
          .filter(event => event.event_time)
        if (events.length) {
          const { error: archiveInsertError } = await supabaseAdmin.rpc('archive_tracking_events', {
            p_order_id: order.id, p_events: events,
          })
          if (archiveInsertError) throw archiveInsertError
        }
      } catch (e) {
        console.error('[tracking] 轨迹存档失败（不影响查询）:', e.message)
      }
    }

    // Re-read the order after the external lookup. If the tracking number,
    // carrier or business state changed while the carrier was answering, this
    // response belongs to the previous shipment and must not advance the order.
    let currentOrder = order
    let identityMatches = true
    if (carrierChecked) {
      const { data: latest, error: latestError } = await supabaseAdmin
        .from('orders').select('*').eq('id', order.id).maybeSingle()
      if (latestError) console.error('[tracking] order re-read failed:', latestError.message)
      if (latest) currentOrder = latest
      identityMatches = Boolean(latest) &&
        latest.tracking_number === shipmentNumber &&
        (latest.tracking_carrier || null) === shipmentCarrier
      if (!identityMatches) {
        console.warn('[tracking] shipment changed during carrier lookup; discarding late response', order.order_number)
        tracking = null
      }
    }

    // Advance paid/shipped orders to delivered, but never overwrite a newer
    // business state such as refunded or cancelled. The conditional update also
    // binds the write to the parcel identity that was queried.
    if (tracking?.tag === 'Delivered' && identityMatches && ['paid', 'shipped'].includes(currentOrder.status)) {
      const deliveredCp = [...(tracking.checkpoints || [])].reverse().find(cp => cp.tag === 'Delivered')
      const deliveredAt = deliveredCp?.checkpoint_time
        ? new Date(deliveredCp.checkpoint_time).toISOString()
        : new Date().toISOString()
      let update = supabaseAdmin.from('orders').update({
        status: 'delivered',
        delivered_at: currentOrder.delivered_at || deliveredAt,
      }).eq('id', order.id).in('status', ['paid', 'shipped']).eq('tracking_number', shipmentNumber)
      update = shipmentCarrier == null
        ? update.is('tracking_carrier', null)
        : update.eq('tracking_carrier', shipmentCarrier)
      const { data: updated, error: deliverError } = await update.select().maybeSingle()
      if (deliverError) console.error('[tracking] delivered status update failed:', deliverError.message)
      else if (updated) currentOrder = updated
      else {
        // The order changed between the re-read and the update. Keep the
        // current business state and drop this parcel's presentation.
        tracking = null
        const { data: latest, error: latestError } = await supabaseAdmin
          .from('orders').select('*').eq('id', order.id).maybeSingle()
        if (latestError) console.error('[tracking] order re-read failed:', latestError.message)
        if (latest) currentOrder = latest
      }
    }

    const fallback = orderFallback(currentOrder)
    const currentArchived = currentShipment(archived,
      currentOrder.tracking_number || '', currentOrder.tracking_carrier || null)
    const fresh = tracking?.checkpoints?.length
      ? carrierEvents(tracking.checkpoints, tracking)
      : []
    const merged = mergeEvents(currentArchived, fresh)
    const latestArchived = merged.find(event => KNOWN_STATUS(event.status))
    const closed = ['refunded', 'cancelled'].includes(currentOrder.status)
    const delivered = !closed && (currentOrder.status === 'delivered' ||
      tracking?.tag === 'Delivered' || merged.some(event => event.status === 'Delivered'))
    const status = closed
      ? fallback.status
      : delivered
        ? 'Delivered'
        : tracking?.tag && KNOWN_STATUS(tracking.tag)
          ? tracking.tag
          : latestArchived?.status && KNOWN_STATUS(latestArchived.status)
            ? latestArchived.status
            : fallback.status

    const events = merged.length
      ? merged
      : [{ time: fallback.time || currentOrder.created_at, location: 'One Silk Ribbon', message: fallback.message }]

    return reply({
      orderNumber: currentOrder.order_number,
      status,
      statusStep: delivered ? 4 : status === fallback.status ? fallback.step : (STATUS_STEPS[status] ?? 2),
      carrier: currentOrder.tracking_carrier,
      trackingNumber: currentOrder.tracking_number,
      shippingName: maskedName,
      shippingCity: currentOrder.shipping_city,
      shippingCountry: currentOrder.shipping_country,
      estimatedDelivery: tracking?.expected_delivery
        ? new Date(tracking.expected_delivery).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
        : delivered ? 'Delivered' : '7–15 working days',
      ...(carrierUnavailable && !merged.length ? { degraded: true } : {}),
      events: events.map(event => ({
        date: displayDate(event.time), location: event.location, message: event.message,
      })),
    })
  } catch (err) {
    console.error('Tracking error:', err)
    return reply({ error: 'Tracking service unavailable' }, { status: 500 })
  }
}
