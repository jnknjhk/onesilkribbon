import { storefrontCopy } from './storefront-copy.js'
// ─── Email sender via Resend ──────────────────────────────────────────────────
import { logEmail } from '@/lib/email-log'
import { escapeHtml } from '@osr/core/lib/escape-html'
import { gbpToPence, lineSubtotalPence, penceToGBP } from '@/lib/pricing'

function emailCurrencyDecimals(code, provider = 'stripe') {
  if (provider === 'paypal') return (code === 'JPY' || code === 'TWD' || code === 'HUF') ? 0 : 2
  return (code === 'JPY' || code === 'KRW') ? 0 : 2
}

function formatEmailCurrency(value, currency = 'GBP', provider = 'stripe') {
  const code = String(currency || 'GBP').toUpperCase()
  const decimals = emailCurrencyDecimals(code, provider)
  const num = Number(value)
  const formatted = Number.isFinite(num) ? num.toFixed(decimals) : (decimals === 0 ? '0' : '0.00')
  return code === 'GBP' ? `£${formatted}` : `${code} ${formatted}`
}

function orderLineAmount(item, currency = 'GBP', fxRate = 1, provider = 'stripe') {
  try {
    const gbpPence = lineSubtotalPence(item)
    const code = String(currency || 'GBP').toUpperCase()
    if (code === 'GBP' || !(Number(fxRate) > 0)) return `£${penceToGBP(gbpPence)}`
    const scale = emailCurrencyDecimals(code, provider) === 0 ? 1 : 100
    const minor = Math.round((gbpPence / 100) * Number(fxRate) * scale)
    return formatEmailCurrency(minor / scale, code, provider)
  } catch { return '—' }
}

// Format order amounts (numbers or strings from jsonb/numeric columns) with two decimals.
function money(value) {
  try { return penceToGBP(gbpToPence(value)) } catch { return '0.00' }
}

function discountAmount(value) {
  try { return gbpToPence(value) > 0 ? money(value) : '' } catch { return '' }
}

// Preview/test deployments must not link customers back to the production site.
function siteBase() {
  try { return new URL(process.env.NEXT_PUBLIC_SITE_URL || 'https://onesilkribbon.com').origin }
  catch { return 'https://onesilkribbon.com' }
}

function safeTrackingUrl(value) {
  if (typeof value !== 'string' || !/^https:\/\//i.test(value) || /[\s\\]/.test(value)) return ''
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : ''
  } catch {
    return ''
  }
}

// Order emails receive either the checkout form (adminArea1) or an order built
// by orderMailDetails (shipping_state). Prefer the form when it has a value.
function deliveryAdminArea(form, order) {
  const fromForm = typeof form?.adminArea1 === 'string' ? form.adminArea1.trim() : ''
  const fromOrder = typeof order?.shipping_state === 'string' ? order.shipping_state.trim() : ''
  return fromForm || fromOrder
}

const RESEND_API = 'https://api.resend.com/emails'
const FROM       = `One Silk Ribbon <${process.env.EMAIL_FROM || 'song@onesilkribbon.com'}>`
export const OWNER_EMAIL = 'song@onesilkribbon.com'
const OWNER      = OWNER_EMAIL

// 营销邮件页脚：退订入口必须出现在正文里，不能只依赖邮件客户端的按钮。
export function unsubscribeFooter(url) {
  return `<p style="font-size:11px;color:#9A8878;line-height:1.8;margin-top:24px;">
    You are receiving this because you subscribed to One Silk Ribbon updates.
    <a href="${escapeHtml(url)}" style="color:#B89B6A;">Unsubscribe</a>.
  </p>`
}

// 所有邮件（订单、订阅验证、欢迎券、联系表单、后台群发）都从这里发出：
// 统一超时、幂等键、Reply-To/CC 和 email_log 记录。
// kind / orderNumber 只用于写「邮件记录」，不影响邮件内容本身。
// 成功和失败都落库，后台才能看出"这封到底发出去没有"。
export async function sendEmail({
  to, subject, html, kind = 'other', orderNumber = null, deliveryKey,
  replyTo, cc, attachments, headers, timeoutMs = 20000,
} = {}) {
  try {
    if (!process.env.RESEND_API_KEY) throw new Error('Email service unavailable')
    const res = await fetch(RESEND_API, {
      method: 'POST',
      headers: {
        'Content-Type':  'application/json',
        'Authorization': `Bearer ${process.env.RESEND_API_KEY}`,
        ...(deliveryKey ? { 'Idempotency-Key': deliveryKey } : {}),
      },
      body: JSON.stringify({
        from: FROM,
        to,
        subject,
        html,
        ...(replyTo ? { reply_to: replyTo } : {}),
        ...(cc ? { cc } : {}),
        ...(attachments?.length ? { attachments } : {}),
        ...(headers && Object.keys(headers).length ? { headers } : {}),
      }),
      signal: AbortSignal.timeout(timeoutMs),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data.message || 'Email send failed')

    await logEmail({ kind, to, subject, orderNumber, status: 'sent', providerId: data.id })
    return data
  } catch (err) {
    await logEmail({ kind, to, subject, orderNumber, status: 'failed', error: err.message })
    throw err
  }
}

// ─── Brand styles ─────────────────────────────────────────────────────────────
const styles = `
  body { margin:0; padding:0; background:#F7F3EE; font-family:'Georgia',serif; }
  .wrapper { max-width:600px; margin:0 auto; background:#ffffff; }
  .header { background:#1C1714; padding:32px 40px; text-align:center; }
  .header h1 { color:#F7F3EE; font-size:22px; font-weight:300; letter-spacing:0.3em; margin:0; text-transform:uppercase; }
  .header p { color:#B89B6A; font-size:11px; letter-spacing:0.2em; margin:8px 0 0; text-transform:uppercase; }
  .body { padding:40px; }
  .greeting { font-size:24px; color:#1C1714; font-weight:300; font-style:italic; margin-bottom:16px; }
  .text { font-size:14px; color:#4a4039; line-height:1.8; margin-bottom:24px; }
  .order-box { background:#F7F3EE; border:1px solid #E8DDD0; padding:24px; margin-bottom:32px; }
  .order-box h3 { font-size:11px; letter-spacing:0.2em; text-transform:uppercase; color:#9A8878; margin:0 0 16px; }
  .order-number { font-size:20px; color:#1C1714; font-weight:300; margin:0 0 4px; }
  .item-row { display:flex; justify-content:space-between; padding:10px 0; border-bottom:1px solid #E8DDD0; font-size:13px; color:#4a4039; }
  .item-row:last-child { border-bottom:none; }
  .item-name { font-weight:400; }
  .item-price { color:#1C1714; }
  .totals { margin-top:16px; }
  .total-row { display:flex; justify-content:space-between; font-size:13px; color:#9A8878; padding:4px 0; }
  .total-row.grand { font-size:16px; color:#1C1714; border-top:1px solid #E8DDD0; padding-top:12px; margin-top:8px; }
  .address-box { background:#F7F3EE; border:1px solid #E8DDD0; padding:24px; margin-bottom:32px; }
  .address-box h3 { font-size:11px; letter-spacing:0.2em; text-transform:uppercase; color:#9A8878; margin:0 0 12px; }
  .address-box p { font-size:13px; color:#4a4039; line-height:1.8; margin:0; }
  .btn { display:inline-block; background:#1C1714; color:#F7F3EE !important; text-decoration:none; padding:14px 32px; font-size:11px; letter-spacing:0.2em; text-transform:uppercase; margin:8px 0 32px; }
  .divider { border:none; border-top:1px solid #E8DDD0; margin:32px 0; }
  .footer { background:#F7F3EE; padding:24px 40px; text-align:center; }
  .footer p { font-size:11px; color:#9A8878; line-height:1.8; margin:0; }
  .footer a { color:#B89B6A; text-decoration:none; }
  .gold { color:#B89B6A; }
`

const layout = (content) => {
  const site = siteBase()
  const host = new URL(site).host
  return `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>${styles}</style></head>
<body>
<div class="wrapper">
  <div class="header">
    <h1>One Silk Ribbon</h1>
    <p>Handcrafted Mulberry Silk</p>
  </div>
  <div class="body">${content}</div>
  <div class="footer">
    <p>
      <a href="${escapeHtml(site)}">${escapeHtml(host)}</a> &nbsp;·&nbsp;
      <a href="mailto:song@onesilkribbon.com">song@onesilkribbon.com</a>
    </p>
    <p style="margin-top:8px;">© ${new Date().getFullYear()} One Silk Ribbon. All rights reserved.</p>
    <p style="margin-top:4px;">One Silk Ribbon is a trading name of Jinan Yuanmi Trading Co., Ltd. &nbsp;·&nbsp; UK VAT No. GB511227635</p>
    <p style="margin-top:8px;">
      <a href="${escapeHtml(site)}/shipping-returns">Shipping &amp; Returns</a> &nbsp;·&nbsp;
      <a href="${escapeHtml(site)}/privacy">Privacy Policy</a> &nbsp;·&nbsp;
      <a href="${escapeHtml(site)}/terms">Terms of Service</a>
    </p>
  </div>
</div>
</body>
</html>
`
}

const isMetreOrderItem = item => {
  if (item?.unit === 'm') return true
  const desc = String(item?.skuDesc ?? item?.sku_description ?? '')
  if (/\bcontinuous cut\b/i.test(desc)) return true
  const q = Number(item?.qty ?? item?.quantity)
  return Number.isFinite(q) && !Number.isInteger(q)
}

const formatItemQty = item => {
  const n = Number(item?.qty ?? item?.quantity)
  const text = Number.isFinite(n) ? (Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100)) : String(item?.qty ?? item?.quantity ?? '')
  return isMetreOrderItem(item) ? `${text} m` : text
}

// ─── 1. Order Confirmation ────────────────────────────────────────────────────
export async function sendOrderConfirmation({ order, items, form, totals, deliveryKey }) {
  const state = deliveryAdminArea(form, order)
  const provider = order?.payment_method === 'paypal' ? 'paypal' : 'stripe'
  const currency = String(totals?.settlementCurrency || order?.settlement_currency || 'GBP').toUpperCase()
  const fxRate = Number(totals?.fxRate || order?.fx_rate_snapshot || 1)
  const useSettled = currency !== 'GBP' && (totals?.settlementTotal != null || order?.settlement_total != null)
  const dispSubtotal = useSettled ? formatEmailCurrency(totals.settlementSubtotal ?? order.settlement_subtotal ?? totals.subtotal, currency, provider) : `£${money(totals.subtotal ?? totals.subtotalExVat)}`
  const rawDiscount = useSettled ? (totals.settlementDiscount ?? order.settlement_discount ?? 0) : totals.discount
  const dispDiscount = Number(rawDiscount) > 0 ? formatEmailCurrency(rawDiscount, useSettled ? currency : 'GBP', provider) : ''
  const dispShipping = totals.freeShipping ? 'Free' : (useSettled ? formatEmailCurrency(totals.settlementShipping ?? order.settlement_shipping ?? 0, currency, provider) : `£${money(totals.shipping)}`)
  const dispTotal = useSettled ? formatEmailCurrency(totals.settlementTotal ?? order.settlement_total ?? totals.total, currency, provider) : `£${money(totals.total)}`
  const destCountry = String(form?.country || order?.shipping_country || '').trim().toUpperCase()
  const subtotalNum = Number(totals?.subtotal ?? totals?.subtotalExVat ?? order?.subtotal_gbp ?? 0)
  const ukVatIncluded = destCountry === 'GB' && Number.isFinite(subtotalNum) && subtotalNum <= 135

  const itemsHtml = items.map(i => `
    <div class="item-row">
      <span class="item-name">${escapeHtml(storefrontCopy(i.name))} <span style="color:#9A8878;font-size:12px;">× ${escapeHtml(formatItemQty(i))}</span><br>
        <span style="font-size:11px;color:#9A8878;">${escapeHtml(storefrontCopy(i.skuDesc || ''))}</span>
      </span>
      <span class="item-price">${escapeHtml(orderLineAmount(i, useSettled ? currency : 'GBP', fxRate, provider))}</span>
    </div>
  `).join('')

  const html = layout(`
    <p class="greeting">Thank you for your order</p>
    <p class="text">
      Dear ${escapeHtml(form.firstName)},<br><br>
      We've received your order and it's being lovingly prepared.
      You'll receive a shipping notification once your order is on its way.
    </p>

    <div class="order-box">
      <h3>Order Details</h3>
      <p class="order-number">${escapeHtml(order.order_number)}</p>
      <p style="font-size:12px;color:#9A8878;margin:0 0 16px;">Placed on ${escapeHtml(new Date(order.created_at || Date.now()).toLocaleDateString('en-GB', { day:'numeric', month:'long', year:'numeric' }))}</p>
      ${itemsHtml}
      <div class="totals">
        <div class="total-row"><span>${ukVatIncluded ? 'Subtotal (tax included)' : 'Subtotal'}</span><span>${escapeHtml(dispSubtotal)}</span></div>
        ${dispDiscount ? `<div class="total-row"><span>Discount</span><span>−${escapeHtml(dispDiscount)}</span></div>` : ''}
        <div class="total-row"><span>Shipping</span><span>${escapeHtml(dispShipping)}</span></div>
        <div class="total-row grand"><span>Total</span><span>${escapeHtml(dispTotal)}</span></div>
      </div>
      ${!ukVatIncluded ? '<p style="font-size:11px;color:#9A8878;margin:12px 0 0;line-height:1.6;">Orders delivered outside the UK (or UK orders over £135) may be subject to local import VAT, customs duties or handling fees upon arrival.</p>' : ''}
    </div>

    <div class="address-box">
      <h3>Delivering To</h3>
      <p>
        ${escapeHtml(form.firstName)} ${escapeHtml(form.lastName)}<br>
        ${escapeHtml(form.line1)}${form.line2 ? '<br>' + escapeHtml(form.line2) : ''}<br>
        ${escapeHtml(form.city)}${state ? ', ' + escapeHtml(state) : ''}${form.postcode ? ', ' + escapeHtml(form.postcode) : ''}<br>
        ${escapeHtml(form.country)}
      </p>
    </div>

    <a href="${escapeHtml(siteBase())}/track-order?order=${escapeHtml(encodeURIComponent(order.order_number))}" class="btn">Track Your Order</a>

    <hr class="divider">
    <p class="text" style="font-size:13px;">
      Questions about your order? Reply to this email or contact us at 
      <a href="mailto:song@onesilkribbon.com" class="gold">song@onesilkribbon.com</a>
    </p>
  `)

  await sendEmail({
    to: form.email,
    subject: `Order Confirmed — ${order.order_number} | One Silk Ribbon`,
    html,
    kind: 'order_confirmation',
    deliveryKey,
    orderNumber: order.order_number,
    replyTo: OWNER,
  })
}

// ─── Owner Notification ───────────────────────────────────────────────────────
export async function sendOwnerNotification({ order, items, form, totals, deliveryKey }) {
  const itemsText = items.map(i => `${escapeHtml(storefrontCopy(i.name))}${i.skuDesc ? ' · ' + escapeHtml(i.skuDesc) : ''} × ${escapeHtml(formatItemQty(i))} · £${escapeHtml(Number(i.price).toFixed(2))}${isMetreOrderItem(i) ? '/m' : ''} — ${escapeHtml(orderLineAmount(i))}`).join('<br>')
  const discount = discountAmount(totals.discount)
  const state = deliveryAdminArea(form, order)
  const provider = order?.payment_method === 'paypal' ? 'paypal' : 'stripe'
  const currency = String(totals?.settlementCurrency || order?.settlement_currency || 'GBP').toUpperCase()
  const settledTotal = currency !== 'GBP' && (totals?.settlementTotal != null || order?.settlement_total != null)
    ? formatEmailCurrency(totals?.settlementTotal ?? order?.settlement_total, currency, provider)
    : ''
  const ownerTotalDisplay = settledTotal ? `${settledTotal} (£${money(totals.total)})` : `£${money(totals.total)}`

  const html = layout(`
    <p class="greeting">New Order Received 🎉</p>
    <div class="order-box">
      <h3>Order</h3>
      <p class="order-number">${escapeHtml(order.order_number)}</p>
      <p style="font-size:13px;color:#4a4039;margin:8px 0;">${itemsText}</p>
      <div class="totals">
        ${discount ? `<div class="total-row"><span>Discount</span><span>−£${escapeHtml(discount)}</span></div>` : ''}
        <div class="total-row grand"><span>Total</span><span>${escapeHtml(ownerTotalDisplay)}</span></div>
      </div>
    </div>
    <div class="address-box">
      <h3>Customer</h3>
      <p>
        ${escapeHtml(form.firstName)} ${escapeHtml(form.lastName)}<br>
        <a href="mailto:${escapeHtml(form.email)}">${escapeHtml(form.email)}</a><br>
        ${escapeHtml(form.dialCode || '')} ${escapeHtml(form.phone || '')}<br><br>
        ${escapeHtml(form.line1)}${form.line2 ? ', ' + escapeHtml(form.line2) : ''}, ${escapeHtml(form.city)}${state ? ', ' + escapeHtml(state) : ''}${form.postcode ? ', ' + escapeHtml(form.postcode) : ''}, ${escapeHtml(form.country)}
      </p>
    </div>
    <a href="${escapeHtml(siteBase())}/admin/orders/${escapeHtml(encodeURIComponent(order.order_number))}" class="btn">View in Admin</a>
  `)

  await sendEmail({
    to: OWNER,
    subject: `New Order ${ownerTotalDisplay} — ${order.order_number}`,
    html,
    kind: 'owner_notification',
    deliveryKey,
    orderNumber: order.order_number,
  })
}

// ─── 2. Shipping Notification ─────────────────────────────────────────────────
export async function sendShippingNotification({ order, trackingNumber, carrier, trackingUrl }) {
  const trackingHref = safeTrackingUrl(trackingUrl)
  const orderTrackPage = `${siteBase()}/track-order?order=${encodeURIComponent(order.order_number)}`
  const html = layout(`
    <p class="greeting">Your order is on its way</p>
    <p class="text">
      Dear ${escapeHtml(order.shipping_name?.split(' ')[0] || 'Customer')},<br><br>
      Your One Silk Ribbon order has been carefully packaged and handed to our courier. 
      We hope you love your pieces as much as we loved crafting them.
    </p>

    <div class="order-box">
      <h3>Tracking Information</h3>
      <p style="font-size:13px;color:#9A8878;margin:0 0 4px;">Order</p>
      <p class="order-number" style="font-size:16px;">${escapeHtml(order.order_number)}</p>
      <p style="font-size:13px;color:#9A8878;margin:16px 0 4px;">Carrier</p>
      <p style="font-size:14px;color:#1C1714;margin:0;">${escapeHtml(carrier)}</p>
      <p style="font-size:13px;color:#9A8878;margin:16px 0 4px;">Tracking Number</p>
      <p style="font-size:14px;color:#1C1714;margin:0;">${escapeHtml(trackingNumber)}</p>
    </div>

    ${trackingHref
      ? `<a href="${escapeHtml(trackingHref)}" class="btn">Track Your Parcel</a>
         <p style="font-size:12px;color:#9A8878;margin:-16px 0 28px;">Or <a href="${escapeHtml(orderTrackPage)}" class="gold">view order status on One Silk Ribbon</a>.</p>`
      : `<a href="${escapeHtml(orderTrackPage)}" class="btn">View Order Status</a>`}

    <hr class="divider">
    <p class="text" style="font-size:13px;">
      Orders are shipped by air and typically arrive within 7–15 business days of dispatch.
      If you have any questions, reply to this email or contact us at 
      <a href="mailto:song@onesilkribbon.com" class="gold">song@onesilkribbon.com</a>
    </p>
  `)

  await sendEmail({
    to: order.customer_email,
    subject: `Your order is on its way — ${order.order_number} | One Silk Ribbon`,
    html,
    kind: 'shipping',
    orderNumber: order.order_number,
    replyTo: OWNER,
  })
}

// ─── 2b. Delivery Confirmation & Review Invitation ────────────────────────────
export async function sendDeliveryConfirmation({ order, reviewHref = '', deliveryKey }) {
  const firstName = String(order?.shipping_name || '').trim().split(/\s+/)[0] || 'Customer'
  const base = siteBase()
  const safeReviewPath = typeof reviewHref === 'string' && reviewHref.startsWith('/') ? `${base}${reviewHref}` : `${base}/account/orders`
  const html = layout(`
    <p class="greeting">Your parcel has been delivered</p>
    <p class="text">
      Dear ${escapeHtml(firstName)},<br><br>
      Your One Silk Ribbon order <strong>${escapeHtml(order.order_number)}</strong> has been marked as delivered.
      We hope your mulberry silk pieces bring beauty to your project.
    </p>

    <div class="order-box">
      <h3>Care &amp; Support</h3>
      <p style="font-size:13px;color:#4a4039;line-height:1.8;margin:0;">
        For handling, steaming and storage advice, visit our
        <a href="${escapeHtml(base)}/care-guide" class="gold">Silk Care Guide</a>.
        If anything arrived damaged or is not as expected, reply to this email within 14 days and we will put it right.
      </p>
    </div>

    <a href="${escapeHtml(safeReviewPath)}" class="btn">Share a Review</a>

    <hr class="divider">
    <p class="text" style="font-size:13px;">
      Questions or feedback? Reply directly to this email or write to
      <a href="mailto:${escapeHtml(OWNER)}" class="gold">${escapeHtml(OWNER)}</a>.
    </p>
  `)

  await sendEmail({
    to: order.customer_email,
    subject: `Delivered — ${order.order_number} | One Silk Ribbon`,
    html,
    kind: 'delivery_confirmation',
    orderNumber: order.order_number,
    deliveryKey: deliveryKey || `delivery/${order.order_number}`,
    replyTo: OWNER,
  })
}

// ─── 2c. Refund Confirmation ──────────────────────────────────────────────────
export async function sendRefundNotification({ order, amountMajor, currency, isPartial = false, reason = '', deliveryKey }) {
  const firstName = String(order?.shipping_name || '').trim().split(/\s+/)[0] || 'Customer'
  const provider = order?.payment_method === 'paypal' ? 'paypal' : 'stripe'
  const code = String(currency || order?.settlement_currency || 'GBP').toUpperCase()
  const displayAmount = amountMajor != null
    ? formatEmailCurrency(amountMajor, code, provider)
    : (code !== 'GBP' && order?.settlement_total != null
      ? formatEmailCurrency(order.settlement_total, code, provider)
      : `£${money(order?.total_gbp)}`)
  const heading = isPartial ? 'Your partial refund has been issued' : 'Your refund has been issued'
  const html = layout(`
    <p class="greeting">${escapeHtml(heading)}</p>
    <p class="text">
      Dear ${escapeHtml(firstName)},<br><br>
      We have processed a ${isPartial ? 'partial ' : ''}refund for your order <strong>${escapeHtml(order.order_number)}</strong>
      back to your original payment method.
    </p>

    <div class="order-box">
      <h3>Refund Summary</h3>
      <p style="font-size:13px;color:#9A8878;margin:0 0 4px;">Order</p>
      <p class="order-number" style="font-size:16px;">${escapeHtml(order.order_number)}</p>
      <p style="font-size:13px;color:#9A8878;margin:16px 0 4px;">Refund Amount</p>
      <p style="font-size:16px;color:#1C1714;margin:0;">${escapeHtml(displayAmount)}</p>
      ${reason ? `<p style="font-size:13px;color:#9A8878;margin:16px 0 4px;">Note</p><p style="font-size:13px;color:#4a4039;margin:0;">${escapeHtml(reason)}</p>` : ''}
    </div>

    <p class="text" style="font-size:13px;">
      Depending on your bank or card issuer, please allow 5–10 business days for the funds to appear on your statement.
    </p>

    <hr class="divider">
    <p class="text" style="font-size:13px;">
      Questions about your refund? Reply directly to this email or contact us at
      <a href="mailto:${escapeHtml(OWNER)}" class="gold">${escapeHtml(OWNER)}</a>.
    </p>
  `)

  await sendEmail({
    to: order.customer_email,
    subject: `${isPartial ? 'Partial Refund' : 'Refund'} Issued — ${order.order_number} | One Silk Ribbon`,
    html,
    kind: 'refund',
    orderNumber: order.order_number,
    deliveryKey: deliveryKey || `refund/${order.order_number}/${displayAmount}`,
    replyTo: OWNER,
  })
}

// ─── 3. Abandoned Checkout Reminder ───────────────────────────────────────────
export async function sendAbandonedCheckoutEmail({ order, items = [], unsubscribeUrl, headers, resumeHref = '/collections' }) {
  const firstName = String(order?.shipping_name || '').trim().split(/\s+/)[0] || 'there'
  const provider = order?.payment_method === 'paypal' ? 'paypal' : 'stripe'
  const settleCurr = String(order?.settlement_currency || 'GBP').toUpperCase()
  const hasForeign = settleCurr !== 'GBP' && order?.settlement_total != null && Number.isFinite(Number(order.settlement_total))
  const fxRate = Number(order?.fx_rate_snapshot) || 1
  const totalDisplay = hasForeign
    ? formatEmailCurrency(order.settlement_total, settleCurr, provider)
    : `£${money(order?.total_gbp)}`
  const base = siteBase()
  const ctaUrl = /^https?:\/\//i.test(resumeHref) ? resumeHref : `${base}${resumeHref.startsWith('/') ? resumeHref : '/collections'}`

  const itemsRows = (items || []).map(item => `
    <div class="item-row">
      <span>
        <strong>${escapeHtml(storefrontCopy(item.product_name || 'Silk piece'))}</strong>
        ${item.sku_description ? `<br><span style="color:#9A8878;font-size:12px;">${escapeHtml(storefrontCopy(item.sku_description))}</span>` : ''}
        <span style="color:#9A8878;font-size:12px;"> × ${escapeHtml(formatItemQty(item))}</span>
      </span>
      <span style="white-space:nowrap;padding-left:16px;">${escapeHtml(orderLineAmount({ price: item.unit_price_gbp, qty: item.quantity }, hasForeign ? settleCurr : 'GBP', fxRate, provider))}</span>
    </div>
  `).join('')

  const html = layout(`
    <p class="greeting">Your silk selection is waiting</p>
    <p class="text">
      Dear ${escapeHtml(firstName)},<br><br>
      It looks like you paused before completing your One Silk Ribbon order.
      We have kept a note of the pieces you selected — if you had any questions about silk shades, momme weight, or delivery, simply reply to this email and our studio will be happy to help.
    </p>

    <div class="order-box">
      <h3>Your Saved Selection</h3>
      ${itemsRows || '<p style="font-size:13px;color:#4a4039;margin:8px 0;">Your selected silk pieces</p>'}
      <div class="totals">
        <div class="total-row grand"><span>Estimated Total</span><span>${escapeHtml(totalDisplay)}</span></div>
      </div>
    </div>

    <a href="${escapeHtml(ctaUrl)}" class="btn">Return to One Silk Ribbon</a>

    <hr class="divider">
    <p class="text" style="font-size:13px;">
      Need assistance with payment or choosing a shade? Reply directly to this email or write to
      <a href="mailto:${escapeHtml(OWNER)}" class="gold">${escapeHtml(OWNER)}</a>.
    </p>
    ${unsubscribeUrl ? unsubscribeFooter(unsubscribeUrl) : ''}
  `)

  await sendEmail({
    to: order.customer_email,
    subject: 'Your silk selection is still waiting — One Silk Ribbon',
    html,
    kind: 'abandoned_checkout',
    orderNumber: order.order_number,
    deliveryKey: `abandoned-checkout:${order.order_number}`,
    replyTo: OWNER,
    headers,
  })
}
