import { supabaseAdmin } from '@osr/core/lib/supabase'
import { verifyAdmin } from '@/admin/auth'
import { sendShippingNotification } from '@/lib/email'
import { NextResponse } from 'next/server'
import { errorResponse } from '@osr/core/lib/api-error'
import { CAN, statusLabel } from '@/admin/lib/status'
import { recordAdminAction } from '@/admin/lib/audit'
import { aftershipSlug } from '@/lib/tracking-parcels'

async function registerAftershipTracking({ trackingNumber, carrier, orderNumber }) {
  if (!process.env.AFTERSHIP_API_KEY) return false
  const slug = aftershipSlug(carrier)
  try {
    const res = await fetch('https://api.aftership.com/v4/trackings', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'aftership-api-key': process.env.AFTERSHIP_API_KEY,
      },
      body: JSON.stringify({
        tracking: {
          tracking_number: trackingNumber,
          ...(slug ? { slug } : {}),
          order_id: orderNumber,
          title: orderNumber,
        },
      }),
      signal: AbortSignal.timeout(5000),
    })
    return res.ok || res.status === 400
  } catch (err) {
    console.error('[ship] AfterShip registration failed (non-fatal):', err?.message || err)
    return false
  }
}

export async function POST(req) {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const body = await req.json()
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: '请填写有效的发货信息' }, { status: 400 })
    }
    const { orderNumber, trackingNumber, carrier } = Object.fromEntries(
      ['orderNumber', 'trackingNumber', 'carrier'].map(key => [key, typeof body[key] === 'string' ? body[key].trim() : ''])
    )
    const trackingUrl = typeof body.trackingUrl === 'string' ? body.trackingUrl.trim() : ''
    const skipEmail = body.skipEmail === true
    if (!orderNumber || orderNumber.length > 100 || !trackingNumber || trackingNumber.length > 200 || !carrier || carrier.length > 100 || trackingUrl.length > 2048 || (body.trackingUrl != null && typeof body.trackingUrl !== 'string')) {
      return NextResponse.json({ error: '请填写有效的订单号、快递公司和快递单号' }, { status: 400 })
    }
    if (trackingUrl) {
      let url
      try { url = new URL(trackingUrl) } catch {}
      if (!url || url.protocol !== 'https:' || url.username || url.password || /[\s\\]/.test(trackingUrl)) {
        return NextResponse.json({ error: '追踪链接须为有效的 HTTPS 网址' }, { status: 400 })
      }
    }

    const { data: order, error: readError } = await supabaseAdmin
      .from('orders')
      .select('*')
      .eq('order_number', orderNumber)
      .maybeSingle()

    if (readError) return errorResponse(readError, { tag: 'admin-ship-read' })
    if (!order) return NextResponse.json({ error: '未找到订单' }, { status: 404 })
    // 只有已付款（发货）和已发货（改快递信息）的订单能走这里。以前没付款的订单也能点"发货"
    if (!CAN.ship(order.status)) {
      return NextResponse.json({ error: `订单当前是「${statusLabel(order.status)}」，不能发货` }, { status: 409 })
    }

    const eventTime = new Date().toISOString()

    // A different parcel replaces the previous one. Its delivery timestamp (and
    // in-flight legacy state) must not make the new parcel look delivered.
    const parcelChanged = (order.tracking_number || '') !== trackingNumber ||
      (order.tracking_carrier || '') !== carrier
    const values = {
      status:           'shipped',
      tracking_number:  trackingNumber,
      tracking_carrier: carrier,
      tracking_url:     trackingUrl,
      shipped_at:       order.shipped_at || eventTime,
    }
    if (parcelChanged) values.delivered_at = null

    let update = supabaseAdmin.from('orders').update(values).eq('id', order.id).eq('status', order.status)
    // A refund/delivery or another operator's tracking edit must not be overwritten.
    for (const key of ['tracking_number', 'tracking_carrier', 'tracking_url', 'shipped_at']) {
      update = order[key] == null ? update.is(key, null) : update.eq(key, order[key])
    }
    const { data: saved, error: saveError } = await update.select().maybeSingle()
    if (saveError) return errorResponse(saveError, { tag: 'admin-ship-save' })
    if (!saved) return NextResponse.json({ error: '订单状态或快递信息已变化，请刷新后再操作' }, { status: 409 })

    // 落一条发货轨迹。仅首次发货或更换包裹（单号/承运商变化）时写入，
    // 避免仅修正追踪链接时重复插入多条 Dispatched 记录。
    let historySaved = true
    if (order.status !== 'shipped' || parcelChanged) {
      try {
        const { error: historyError } = await supabaseAdmin.from('tracking_events').insert({
          order_id:        order.id,
          tracking_number: trackingNumber,
          carrier,
          status:          'Dispatched',
          message:         'Order dispatched from the studio',
          location:        'One Silk Ribbon',
          event_time:      eventTime,
        })
        if (historyError) throw historyError
      } catch (err) {
        historySaved = false
        errorResponse(err, { tag: 'admin-ship-history' })
      }
    }

    // Best-effort AfterShip parcel registration so live tracking lookups find it.
    if (parcelChanged) {
      await registerAftershipTracking({ trackingNumber, carrier, orderNumber })
    }

    // 订单已保存；历史记录和邮件的失败分别反馈，避免误以为发货没成功而重复操作。
    // 已 GDPR 擦除的客户邮箱（deleted-customer@invalid）自动跳过发信，避免 Resend 报错污染告警。
    const canEmail = Boolean(saved?.customer_email && saved.customer_email !== 'deleted-customer@invalid')
    let emailSent = true
    let emailSkipped = null
    if (skipEmail) {
      emailSkipped = 'operator'
    } else if (!canEmail) {
      emailSent = false
      emailSkipped = 'erased'
    } else {
      try {
        await sendShippingNotification({ order: saved, trackingNumber, carrier, trackingUrl })
      } catch {
        emailSent = false
        console.error('[ship] 发货通知邮件发送失败（订单状态已更新）')
      }
    }

    await recordAdminAction(admin, 'order.ship', {
      targetType: 'order', targetId: orderNumber, detail: { carrier, skipEmail, ...(emailSkipped ? { emailSkipped } : {}) },
    })
    return NextResponse.json({ ok: true, emailSent, ...(emailSkipped ? { emailSkipped } : {}), historySaved })
  } catch (err) {
    return errorResponse(err, { tag: 'admin-ship-email' })
  }
}
