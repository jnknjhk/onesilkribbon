import { supabaseAdmin, getUser as getAuthUser } from '@osr/core/lib/supabase'
import { clientIpKey as sharedClientIpKey } from '@/lib/client-ip'
import { carrierKey, currentShipment } from '@/lib/tracking-parcels'

const reply = (body, options = {}) => Response.json(body, {
  ...options,
  headers: {
    'Cache-Control': 'private, no-store',
    'Referrer-Policy': 'no-referrer',
    ...(options.headers || {}),
  },
})

const MAX_BODY_BYTES = 64 * 1024
// Keep in sync with the policy/FAQ/email wording (7–15 business days after dispatch).
const DELIVERY_ESTIMATE = '7–15 business days'
const TRACKING_IP_LIMIT_PER_MINUTE = 5
const TRACKING_ORDER_LIMIT_PER_MINUTE = 6
const CARRIER_CACHE_TTL_MS = 5 * 60 * 1000
const CARRIER_CACHE_MAX = 500
const carrierCache = new Map()

// Shared rightmost-XFF parser (lib/client-ip.js); missing/invalid headers map
// to the fixed fail-closed 'unknown' bucket.
function clientIpKey(req) {
  return typeof sharedClientIpKey === 'function' ? sharedClientIpKey(req) : 'unknown'
}

async function hashValue(value) {
  try {
    const bytes = new TextEncoder().encode(`osr-tracking-rate:${value}`)
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes)
    return Array.from(new Uint8Array(digest).slice(0, 16), b => b.toString(16).padStart(2, '0')).join('')
  } catch {
    return null
  }
}

async function consumeBudget(buckets) {
  if (typeof supabaseAdmin?.rpc !== 'function') return null
  try {
    const { data, error } = await supabaseAdmin.rpc('consume_checkout_budget', { p_buckets: buckets })
    if (error) {
      if (error.code === 'PGRST202' || error.code === '42883') {
        console.error('Tracking rate limit migration is not applied; continuing')
      } else {
        console.error('[tracking] rate limit unavailable:', error.message || error.code || 'unknown')
      }
      return null
    }
    if (data?.allowed === false) {
      const retryAfter = Math.max(1, ...(data.buckets || [])
        .filter(bucket => bucket.allowed === false)
        .map(bucket => Math.ceil(Number(bucket.retry_after) || 60)))
      return { allowed: false, retryAfter }
    }
    return { allowed: true, retryAfter: 0 }
  } catch (err) {
    console.error('[tracking] rate limit failed:', err?.message || 'unknown')
    return null
  }
}

const STATUS_STEPS = {
  'Pending': 0, 'InfoReceived': 1, 'InTransit': 3,
  'OutForDelivery': 3, 'AttemptFail': 3, 'Delivered': 4,
  'Exception': 3, 'Expired': 1,
}
const KNOWN_STATUS = status => typeof status === 'string' && Object.hasOwn(STATUS_STEPS, status)

const AFTERSHIP_SLUGS = new Map([
  ['royalmail', 'royal-mail'],
  ['dhl', 'dhl'],
  ['evri', 'hermes'],
  ['dpd', 'dpd-uk'],
  ['parcelforce', 'parcel-force'],
  ['ups', 'ups'],
  ['fedex', 'fedex'],
  ['chinapost', 'china-post'],
  ['yunexpress', 'yunexpress'],
  ['4px', '4px'],
  ['yanwen', 'yanwen'],
  ['sfexpress', 'sfb2c'],
  ['ems', 'china-ems'],
])

function safeExternalTrackingUrl(value) {
  if (typeof value !== 'string' || !/^https:\/\//i.test(value) || /[\s\\]/.test(value)) return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null
  } catch {
    return null
  }
}

function aftershipSlug(carrier) {
  if (!carrier || typeof carrier !== 'string') return null
  const trimmed = carrier.trim()
  if (!trimmed) return null
  const key = carrierKey(trimmed)
  if (key && AFTERSHIP_SLUGS.has(key)) return AFTERSHIP_SLUGS.get(key)
  const fallback = trimmed.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  return fallback || null
}

function safeIsoDate(value) {
  if (!value) return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

function displayDate(value) {
  const date = value ? new Date(value) : new Date()
  if (Number.isNaN(date.getTime())) return ''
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
    time: safeIsoDate(cp.checkpoint_time),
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
  const contentLength = Number(req?.headers?.get?.('content-length'))
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return reply({ error: 'Request is too large' }, { status: 413 })
  }
  let body
  try { body = await req.json() } catch { return reply({error:'Invalid request'},{status:400}) }
  const orderNumber = typeof body?.order==='string' ? body.order.trim() : ''
  const email = typeof body?.email==='string' ? body.email.trim() : ''

  // 光凭订单号就能查到收件人、城市和物流单号，所以必须同时验证下单邮箱
  // 才返回任何信息。当前订单号是 OSR-年份-UUID，但这道双因子校验仍然必要。
  if (!orderNumber || orderNumber.length>100 || !email || email.length>254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) {
    return reply({ error: 'Order number and email are required' }, { status: 400 })
  }

  const ipHash = await hashValue(clientIpKey(req))
  if (ipHash) {
    const ipBudget = await consumeBudget([{
      key: `tracking:ip:${ipHash}:1m`, limit: TRACKING_IP_LIMIT_PER_MINUTE, window_seconds: 60,
    }])
    if (ipBudget && !ipBudget.allowed) {
      return reply({ error: 'Too many tracking requests. Please wait a moment and try again.' }, {
        status: 429,
        headers: { 'Retry-After': String(ipBudget.retryAfter) },
      })
    }
  }

  try {
    const { data: order, error } = await supabaseAdmin
      .from('orders')
      .select('*')
      .eq('order_number', orderNumber)
      .maybeSingle()

    if (error) throw error

    // 邮箱不符和订单不存在返回完全相同的响应——否则这个接口就变成了
    // "订单号是否存在" 的探测器，仍然能被拿来枚举
    const emailMatches = order &&
      (order.customer_email || '').trim().toLowerCase() === email.trim().toLowerCase()

    let authorized = Boolean(emailMatches)
    if (!authorized && order?.user_id && typeof getAuthUser === 'function') {
      const authUser = await getAuthUser(req).catch(() => null)
      if (authUser?.id && authUser.id === order.user_id &&
          (authUser.email || '').trim().toLowerCase() === email.trim().toLowerCase()) {
        authorized = true
      }
    }

    if (!order || !authorized) {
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
    let stale = false
    let fromCache = false
    const cacheKey = `${order.id}|${shipmentCarrier || ''}|${shipmentNumber}`
    const carrierSlugForApi = aftershipSlug(shipmentCarrier)
    if (process.env.AFTERSHIP_API_KEY && carrierSlugForApi) {
      carrierChecked = true
      const orderBudget = await consumeBudget([{
        key: `tracking:order:${order.id}:1m`, limit: TRACKING_ORDER_LIMIT_PER_MINUTE, window_seconds: 60,
      }])
      const cached = carrierCache.get(cacheKey)
      const cacheFresh = Boolean(cached && cached.expiresAt > Date.now())
      if (orderBudget && orderBudget.allowed === false) stale = true
      if (cacheFresh) {
        tracking = cached.tracking
        fromCache = true
      } else if (orderBudget && orderBudget.allowed === false) {
        // Over the cooldown: answer from the local archive/order state instead
        // of spending another paid carrier lookup.
      } else {
        try {
          let aftershipRes = await fetch(
            `https://api.aftership.com/v4/trackings/${encodeURIComponent(carrierSlugForApi)}/${encodeURIComponent(shipmentNumber)}`,
            { headers: { 'aftership-api-key': process.env.AFTERSHIP_API_KEY }, signal: AbortSignal.timeout(8000) }
          )
          // If the parcel was dispatched before AfterShip auto-registration existed,
          // register it on demand once and use the created tracking record.
          if (aftershipRes.status === 404) {
            const createRes = await fetch('https://api.aftership.com/v4/trackings', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'aftership-api-key': process.env.AFTERSHIP_API_KEY,
              },
              body: JSON.stringify({
                tracking: {
                  slug: carrierSlugForApi,
                  tracking_number: shipmentNumber,
                  order_id: order.order_number,
                  title: order.order_number,
                },
              }),
              signal: AbortSignal.timeout(5000),
            })
            if (createRes.ok) aftershipRes = createRes
          }
          const aftershipData = await aftershipRes.json().catch(() => ({}))
          if (!aftershipRes.ok || aftershipData.data?.tracking == null) carrierUnavailable = true
          else tracking = aftershipData.data.tracking
        } catch (e) {
          carrierUnavailable = true
          console.error('AfterShip error:', e.message)
        }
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
    if (tracking && !fromCache) {
      carrierCache.set(cacheKey, { tracking, expiresAt: Date.now() + CARRIER_CACHE_TTL_MS })
      if (carrierCache.size > CARRIER_CACHE_MAX) {
        const now = Date.now()
        for (const [key, entry] of carrierCache) {
          if (entry.expiresAt <= now || carrierCache.size > CARRIER_CACHE_MAX) carrierCache.delete(key)
        }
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
            event_time: safeIsoDate(cp.checkpoint_time),
          }))
          .filter(event => event.event_time)
        if (events.length) {
          // Only archive checkpoints that are not already in the local history;
          // identity includes the parcel so another parcel's checkpoint never hides this one.
          const eventKey = (trackingNumber, carrier, time, message) =>
            `${trackingNumber || ''}|${carrier || ''}|${time.toISOString()}|${message || ''}`
          const knownEvents = new Set()
          for (const row of archived) {
            if (!row?.time) continue
            const time = new Date(row.time)
            if (Number.isNaN(time.getTime())) continue
            knownEvents.add(eventKey(row.trackingNumber, row.carrier, time, row.message || row.status || ''))
          }
          const freshEvents = events.filter(event =>
            !knownEvents.has(eventKey(
              event.tracking_number, event.carrier, new Date(event.event_time), event.message || event.status || ''
            )))
          if (freshEvents.length) {
            const { error: archiveInsertError } = await supabaseAdmin.rpc('archive_tracking_events', {
              p_order_id: order.id, p_events: freshEvents,
            })
            if (archiveInsertError) throw archiveInsertError
          }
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
      const deliveredAt = safeIsoDate(deliveredCp?.checkpoint_time) || new Date().toISOString()
      let update = supabaseAdmin.from('orders').update({
        status: 'delivered',
        delivered_at: currentOrder.delivered_at || deliveredAt,
      }).eq('id', order.id).in('status', ['paid', 'shipped']).eq('tracking_number', shipmentNumber)
      update = shipmentCarrier == null
        ? update.is('tracking_carrier', null)
        : update.eq('tracking_carrier', shipmentCarrier)
      const { data: updated, error: deliverError } = await update.select().maybeSingle()
      if (deliverError) console.error('[tracking] delivered status update failed:', deliverError.message)
      else if (updated) {
        currentOrder = updated
        if (updated.customer_email && updated.customer_email !== 'deleted-customer@invalid') {
          try {
            const emailMod = await import('@/lib/email')
            if (typeof emailMod?.sendDeliveryConfirmation === 'function') {
              await emailMod.sendDeliveryConfirmation({
                order: updated,
                reviewHref: `/account/orders/${encodeURIComponent(updated.id)}`,
                deliveryKey: `delivery/${updated.order_number}`,
              })
            }
          } catch { /* non-fatal */ }
        }
      } else {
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
      trackingUrl: safeExternalTrackingUrl(currentOrder.tracking_url),
      shippingName: maskedName,
      shippingCity: currentOrder.shipping_city,
      shippingCountry: currentOrder.shipping_country,
      estimatedDelivery: (() => {
        const expected = safeIsoDate(tracking?.expected_delivery)
        if (expected) return new Date(expected).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
        return delivered ? 'Delivered' : DELIVERY_ESTIMATE
      })(),
      ...(stale ? { stale: true } : {}),
      ...(carrierUnavailable && !closed && !delivered ? { degraded: true } : {}),
      events: events.map(event => ({
        date: displayDate(event.time), location: event.location, message: event.message,
      })),
    })
  } catch (err) {
    console.error('Tracking error:', err)
    return reply({ error: 'Tracking service unavailable' }, { status: 500 })
  }
}
