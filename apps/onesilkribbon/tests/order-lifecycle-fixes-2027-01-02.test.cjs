const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const strip = source => source.replace(/^import .*$/gm, '').replace(/^export /gm, '')

test('1. SF Express (sfb2c) and EMS (china-ems) AfterShip slugs match carrierKey and currentShipment', () => {
  const parcels = new Function(strip(read('lib/tracking-parcels.js')) + ';return { carrierKey, aftershipSlug, currentShipment }')()
  assert.equal(parcels.aftershipSlug('SF Express'), 'sfb2c')
  assert.equal(parcels.carrierKey('sfb2c'), parcels.carrierKey('SF Express'))
  assert.equal(parcels.aftershipSlug('EMS'), 'china-ems')
  assert.equal(parcels.carrierKey('china-ems'), parcels.carrierKey('EMS'))

  const sfEvents = parcels.currentShipment([
    { tracking_number: 'SF123', carrier: 'sfb2c', status: 'InTransit' },
  ], 'SF123', 'SF Express')
  assert.equal(sfEvents.length, 1)

  const emsEvents = parcels.currentShipment([
    { tracking_number: 'EA123CN', carrier: 'china-ems', status: 'Delivered' },
  ], 'EA123CN', 'EMS')
  assert.equal(emsEvents.length, 1)
})

test('2. /api/tracking normalizes lowercase and #-prefixed order numbers while preserving legacy lowercase UUIDs', () => {
  const source = read('app/api/tracking/route.js')
  const match = /function normalizeTrackingOrderNumber\(raw\) \{[\s\S]*?\n\}/.exec(source)
  assert.ok(match, 'normalizeTrackingOrderNumber must exist')
  const normalize = new Function(`${match[0]}; return normalizeTrackingOrderNumber`)()

  assert.equal(normalize('osr-20270102-k7m3q9'), 'OSR-20270102-K7M3Q9')
  assert.equal(normalize(' #osr-20270102-k7m3q9 '), 'OSR-20270102-K7M3Q9')
  assert.equal(normalize('#OSR-2026-2822'), 'OSR-2026-2822')
  assert.equal(
    normalize('#osr-2027-72B0B43D-C23B-4E81-B765-2F13C88F4CF0'),
    'OSR-2027-72b0b43d-c23b-4e81-b765-2f13c88f4cf0',
  )
})

test('3. Admin refund separates internal Chinese reason from customer-facing English customerNote', () => {
  const refundRoute = read('app/api/admin/refund/route.js')
  assert.match(refundRoute, /const \{ orderId, manual = false, restock = false, reason, customerNote = '' \} = await req\.json\(\)/)
  assert.match(refundRoute, /reason: typeof customerNote === 'string' \? customerNote\.trim\(\)\.slice\(0, 500\) : ''/)
  const detailUi = read('admin/pages/orders/OrderDetail.jsx')
  assert.match(detailUi, /内部退款原因（可选，仅后台可见，不会发给顾客）/)
  assert.match(detailUi, /发给顾客的英文说明（可选，会显示在退款通知邮件中）/)
})

test('4. Fabric metre formatting avoids floating-point drift and separates batch picking cuts', () => {
  const detailUi = read('admin/pages/orders/OrderDetail.jsx')
  const summaryFns = new Function(
    detailUi.slice(detailUi.indexOf('function isMetreItem'), detailUi.indexOf('function formatRefundRecord')) +
    ';return { isMetreItem, formatQtyNum, itemsCountSummary }',
  )()
  assert.equal(
    summaryFns.itemsCountSummary([
      { quantity: 1.1, sku_description: '10# Ivory · continuous cut 1.1 m' },
      { quantity: 2.2, sku_description: '10# Ivory · continuous cut 2.2 m' },
    ]),
    '3.3 米',
  )
  assert.equal(
    summaryFns.itemsCountSummary([
      { quantity: 2, sku_description: 'Ivory · 10mm' },
      { quantity: 1.5, sku_description: '10# Ivory · continuous cut 1.5 m' },
    ]),
    '2 件 · 1.5 米',
  )

  const slips = read('admin/pages/orders/PrintSlips.jsx')
  assert.match(slips, /分剪 \$\{row\.cuts\.length\} 段/)
  assert.match(slips, /stripCutLength\(it\.sku_description\)/)

  const emailSrc = read('lib/email.js')
  assert.match(emailSrc, /const isMetreOrderItem =/)
  assert.match(emailSrc, /formatItemQty\(i\)/)
  assert.match(emailSrc, /formatItemQty\(item\)/)
})

test('5. Stripe unpaid cancellation forwards operator reason to reconcileStripeReservation', async () => {
  let received = null
  const { cancelUnpaidOrder } = new Function(
    'reconcileStripeReservation', 'supabaseAdmin', 'getPayPalOrder',
    `${strip(read('lib/checkout-cancel.js'))};return { cancelUnpaidOrder }`,
  )(
    async (orderNumber, opts) => { received = { orderNumber, ...opts }; return { status: 'cancelled' } },
    { from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: { status: 'cancelled', cancel_reason: '顾客改单' }, error: null }) }) }) }) },
    async () => null,
  )
  await cancelUnpaidOrder({ order_number: 'OSR-20270102-K7M3Q9', status: 'pending', payment_method: 'stripe' }, '顾客改单')
  assert.deepEqual(received, { orderNumber: 'OSR-20270102-K7M3Q9', cancel: true, reason: '顾客改单' })
  assert.match(read('lib/stripe-reservations.js'), /cleanReason \|\| 'Stripe 平台已确认未付款链接关闭'/)
})

test('6. Customer print receipt hides site chrome/sidebar and only displays UK VAT number for GB orders', () => {
  const css = read('app/components.css')
  assert.match(css, /\.print-only\s*\{\s*display:\s*none;\s*\}/)
  assert.match(css, /@media print[\s\S]*\.site-nav[\s\S]*\.site-footer[\s\S]*\.cookie-banner/)
  assert.match(css, /@media print[\s\S]*\.account-grid/)

  const layout = fs.readFileSync(path.resolve(root, '../../packages/core/components/AccountLayout.jsx'), 'utf8')
  assert.match(layout, /<aside className="no-print"/)

  const accountOrder = read('app/account/orders/[id]/page.jsx')
  assert.match(accountOrder, /const isUkOrder = String\(order\?\.shipping_country \|\| ''\)\.trim\(\)\.toUpperCase\(\) === 'GB'/)
  assert.match(accountOrder, /\{isUkOrder && \(\s*<p[^>]*>\s*UK VAT No\. GB511227635/)
})

test('7. Refund history/timeline, ship route dedupe/erased feedback, and PayPal zero-decimal TWD formatting are wired', async () => {
  const markets = await import(pathToFileURL(path.join(root, 'lib/markets.js')).href)
  assert.equal(markets.formatMajorCurrency(1520, 'TWD', 'en-GB', 'paypal'), 'TWD\u00a01,520')
  assert.equal(markets.formatMajorCurrency(1520, 'TWD', 'en-GB', 'stripe'), 'TWD\u00a01,520.00')

  assert.match(read('app/api/order-status/route.js'), /provider = order\.payment_method === 'paypal' \? 'paypal' : 'stripe'/)
  assert.match(read('app/order-confirmed/OrderConfirmedClient.jsx'), /conversion\.provider \|\| 'stripe'/)
  assert.match(read('app/api/user/orders/route.js'), /status, payment_method, discount_gbp/)
  assert.match(read('app/account/orders/[id]/page.jsx'), /const orderProvider = order\?\.payment_method === 'paypal' \? 'paypal' : 'stripe'/)

  const adminOrdersApi = read('admin/api/orders.js')
  assert.match(adminOrdersApi, /from\('payment_refunds'\)/)
  assert.match(adminOrdersApi, /from\('refund_requests'\)/)

  const shipRoute = read('app/api/admin/ship/route.js')
  assert.match(shipRoute, /if \(order\.status !== 'shipped' \|\| parcelChanged\)/)
  assert.match(shipRoute, /emailSkipped = 'erased'/)
})
