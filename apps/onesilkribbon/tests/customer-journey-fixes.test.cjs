const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

const root = path.resolve(__dirname, '..')
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8')
const stripImports = source => source
  .replace(/^import[\s\S]*?from\s+['"][^'"]+['"]\s*;?\s*$/gm, '')
  .replace(/^export\s+default\s+/gm, '')
  .replace(/^export\s+/gm, '')

function createStorage() {
  const map = new Map()
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: key => map.delete(key),
    _map: map,
  }
}

test('clearCheckoutRequestKey clears JSON-wrapped and legacy request keys, and draft isolates by userId', () => {
  const localStorage = createStorage()
  const sessionStorage = createStorage()
  const ctx = vm.createContext({ localStorage, sessionStorage, Date, JSON })
  vm.runInContext(stripImports(read('lib/checkout-browser.js')), ctx)

  const key = 'osr-checkout-request-abc'
  localStorage.setItem(key, JSON.stringify({ requestKey: 'req-123', expiresAt: Date.now() + 60_000 }))
  assert.equal(ctx.clearCheckoutRequestKey(key, 'wrong-key'), false)
  assert.ok(localStorage.getItem(key))
  assert.equal(ctx.clearCheckoutRequestKey(key, 'req-123'), true)
  assert.equal(localStorage.getItem(key), null)

  localStorage.setItem(key, 'legacy-req')
  assert.equal(ctx.clearCheckoutRequestKey(key, 'legacy-req'), true)
  assert.equal(localStorage.getItem(key), null)

  ctx.saveCheckoutDraft({ email: 'alice@example.com' }, 'user-a')
  assert.deepEqual(ctx.readCheckoutDraft('user-a'), { email: 'alice@example.com' })
  assert.equal(ctx.readCheckoutDraft('user-b'), null)
})

test('isUkVatIncluded and international postcode/phone rules handle UK thresholds and JP/DE/US/CA formats', async () => {
  const { isUkVatIncluded } = await import('../lib/markets.js')
  assert.equal(isUkVatIncluded('GB', 45), true)
  assert.equal(isUkVatIncluded('GB', 135), true)
  assert.equal(isUkVatIncluded('GB', 135.01), false)
  assert.equal(isUkVatIncluded('US', 45), false)
  assert.equal(isUkVatIncluded('DE', 45), false)

  const { checkoutCountry, checkoutPostcodeError } = await import('../lib/checkout-countries.js')
  assert.equal(checkoutPostcodeError('JP', '100-0001'), '')
  assert.equal(checkoutPostcodeError('JP', '1000001'), '')
  assert.ok(checkoutCountry('DE').phoneReg.test('015123456789'))
  assert.ok(checkoutCountry('US').phoneReg.test('12125550199'))
  assert.ok(checkoutCountry('CA').phoneReg.test('14165550199'))
})

test('selectInitialSku prefers first in-stock SKU when cheapest SKU is sold out', async () => {
  const { selectInitialSku } = await import('../lib/product-variants.js')
  const skus = [
    { id: 'sku-sold-out', stock_qty: 0 },
    { id: 'sku-in-stock', stock_qty: 5 },
  ]
  assert.equal(selectInitialSku(skus).id, 'sku-in-stock')
  assert.equal(selectInitialSku(skus, 'sku-sold-out').id, 'sku-sold-out')
  assert.equal(selectInitialSku([{ id: 'a', stock_qty: 0 }, { id: 'b', stock_qty: 0 }]).id, 'a')
  assert.equal(selectInitialSku([{ id: 'legacy' }]).id, 'legacy')
})

test('storefrontCopy translates internal Chinese studio messages and carriers include China couriers', async () => {
  const { storefrontCopy } = await import('../lib/storefront-copy.js')
  assert.equal(storefrontCopy('包裹已从工作室发出'), 'Order dispatched from the studio')
  assert.equal(storefrontCopy('已确认送达（后台手动标记）'), 'Delivered (confirmed by studio)')

  const carriers = vm.runInNewContext(stripImports(read('admin/lib/carriers.js')) + ';({ CARRIERS, trackingUrlFor })')
  for (const name of ['YunExpress', '4PX', 'Yanwen', 'China Post', 'EMS', 'SF Express']) {
    assert.match(carriers.trackingUrlFor(name, 'YT123456789'), /^https:\/\//, `${name} should produce an HTTPS tracking URL`)
  }
})

test('order, shipping, delivery, and refund emails handle KRW, non-UK tax notes, reply_to, and fallback tracking links', async () => {
  const sent = []
  const pricing = await import('../lib/pricing.js')
  const { storefrontCopy } = await import('../lib/storefront-copy.js')
  const escapeHtml = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const ctx = vm.createContext({
    ...pricing,
    storefrontCopy,
    escapeHtml,
    logEmail: async () => {},
    process: { env: { RESEND_API_KEY: 'test', NEXT_PUBLIC_SITE_URL: 'https://onesilkribbon.com' } },
    AbortSignal,
    URL,
    Date,
    fetch: async (_, options) => {
      sent.push(JSON.parse(options.body))
      return { ok: true, json: async () => ({ id: 'msg-1' }) }
    },
  })
  vm.runInContext(stripImports(read('lib/email.js')), ctx)

  await ctx.sendOrderConfirmation({
    order: { order_number: 'OSR-KR-1', created_at: '2026-12-30', shipping_country: 'KR', settlement_currency: 'KRW', settlement_subtotal: '85000', settlement_shipping: '0', settlement_total: '85000', fx_rate_snapshot: 1700 },
    items: [{ name: 'Silk Ribbon', skuDesc: 'China Red · 7mm', qty: 1, price: 50 }],
    form: { firstName: 'Min', lastName: 'Kim', line1: '10 Gangnam', line2: '', city: 'Seoul', postcode: '04524', country: 'KR', email: 'min@example.com' },
    totals: { subtotal: 50, shipping: 0, total: 50, discount: 0, freeShipping: true, settlementCurrency: 'KRW', settlementSubtotal: '85000', settlementShipping: '0', settlementTotal: '85000', fxRate: 1700 },
  })
  const krOrderMail = sent.at(-1)
  assert.equal(krOrderMail.reply_to, 'song@onesilkribbon.com')
  assert.match(krOrderMail.html, /KRW 85000/)
  assert.doesNotMatch(krOrderMail.html, /KRW 85000\.00/)
  assert.match(krOrderMail.html, /Classic Red/)
  assert.doesNotMatch(krOrderMail.html, /China Red/)
  assert.doesNotMatch(krOrderMail.html, /Subtotal \(tax included\)/)
  assert.match(krOrderMail.html, /local import VAT, customs duties/)

  await ctx.sendShippingNotification({
    order: { order_number: 'OSR-KR-1', shipping_name: 'Min Kim', customer_email: 'min@example.com' },
    trackingNumber: 'YT999',
    carrier: 'Custom Courier',
    trackingUrl: '',
  })
  const shipMail = sent.at(-1)
  assert.equal(shipMail.reply_to, 'song@onesilkribbon.com')
  assert.match(shipMail.html, /View Order Status/)
  assert.match(shipMail.html, /\/track-order\?order=OSR-KR-1/)
  assert.match(shipMail.html, /7–15 business days/)

  await ctx.sendDeliveryConfirmation({
    order: { order_number: 'OSR-KR-1', shipping_name: 'Min Kim', customer_email: 'min@example.com' },
    reviewHref: '/account/orders/ord-1',
  })
  const delivMail = sent.at(-1)
  assert.equal(delivMail.reply_to, 'song@onesilkribbon.com')
  assert.match(delivMail.html, /Your parcel has been delivered/)
  assert.match(delivMail.html, /Share a Review/)

  await ctx.sendRefundNotification({
    order: { order_number: 'OSR-KR-1', shipping_name: 'Min Kim', customer_email: 'min@example.com', settlement_currency: 'KRW', settlement_total: '85000', total_gbp: 50 },
    reason: 'Returned unused',
  })
  const refundMail = sent.at(-1)
  assert.equal(refundMail.reply_to, 'song@onesilkribbon.com')
  assert.match(refundMail.html, /KRW 85000/)
  assert.match(refundMail.html, /Returned unused/)
})

test('mapPayPalDispute preserves zero-decimal currencies without multiplying by 100', async () => {
  const { mapPayPalDispute } = await import('../lib/dispute-shapes.js')
  const jpy = mapPayPalDispute({
    dispute_id: 'PP-D-JPY',
    status: 'OPEN',
    dispute_amount: { value: '12500', currency_code: 'JPY' },
  })
  assert.equal(jpy.amountPence, 12500)
  assert.equal(jpy.currency, 'JPY')
  const gbp = mapPayPalDispute({
    dispute_id: 'PP-D-GBP',
    status: 'OPEN',
    dispute_amount: { value: '45.50', currency_code: 'GBP' },
  })
  assert.equal(gbp.amountPence, 4550)
})

test('verifyPurchaseForOrder checks both matching customer email and product_id in order_items', async () => {
  const pid = '11111111-1111-4111-8111-111111111111'
  const otherPid = '22222222-2222-4222-8222-222222222222'
  const makeDb = (hasItem) => ({
    from(table) {
      const filters = {}
      const q = {
        select: () => q,
        eq: (k, v) => { filters[k] = v; return q },
        in: () => q,
        limit: () => q,
        maybeSingle: async () => {
          if (table === 'orders') {
            return { data: { id: 'ord-1', status: 'delivered', customer_email: 'buyer@example.com' }, error: null }
          }
          if (table === 'order_items') {
            return { data: hasItem && filters.product_id === pid ? { id: 'item-1' } : null, error: null }
          }
          return { data: null, error: null }
        },
      }
      return q
    },
  })
  const ctx = vm.createContext({ supabaseAdmin: makeDb(true) })
  vm.runInContext(stripImports(read('lib/reviews.js')), ctx)

  assert.equal(await ctx.verifyPurchaseForOrder('OSR-1', '', pid, makeDb(true)), false)
  assert.equal(await ctx.verifyPurchaseForOrder('OSR-1', 'wrong@example.com', pid, makeDb(true)), false)
  assert.equal(await ctx.verifyPurchaseForOrder('OSR-1', 'buyer@example.com', otherPid, makeDb(true)), false)
  assert.equal(await ctx.verifyPurchaseForOrder('OSR-1', 'buyer@example.com', pid, makeDb(true)), true)
})

test('RibbonCalculator distinguishes hand-frayed 114cm/140cm spools from 5-yard vintage crinkle spools', () => {
  const src = read('components/RibbonCalculator.jsx')
  assert.match(src, /handFrayed114Spools\s*=\s*Math\.ceil\(totalMetres \/ 1\.12\)/)
  assert.match(src, /handFrayed140Spools\s*=\s*Math\.ceil\(totalMetres \/ 1\.38\)/)
  assert.match(src, /5 yd spool.*vintage crinkle/)
  assert.match(src, /114cm.*140cm.*hand-frayed/)
})

test('POST /api/user/orders confirms delivery only for the customer’s own shipped order', async () => {
  const insertedEvents = []
  const db = {
    from(table) {
      if (table === 'orders') {
        const filters = {}
        const q = {
          update: () => q,
          eq: (k, v) => { filters[k] = v; return q },
          select: () => q,
          maybeSingle: async () => ({
            data: filters.id === 'ord-shipped' && filters.user_id === 'u-1' && filters.status === 'shipped'
              ? { id: 'ord-shipped', order_number: 'OSR-1', status: 'delivered', tracking_number: 'TRK1', tracking_carrier: 'DHL', shipping_city: 'London' }
              : null,
            error: null,
          }),
        }
        return q
      }
      if (table === 'tracking_events') {
        return {
          insert: async row => { insertedEvents.push(row); return { error: null } },
        }
      }
      throw new Error(`Unexpected table ${table}`)
    },
  }
  const fn = new Function(
    'supabaseAdmin', 'getUser', 'errorResponse', 'claimGuestOrders', 'currentShipment', 'Response', 'URL',
    stripImports(read('app/api/user/orders/route.js')) + ';return { POST }'
  )
  const { POST } = fn(db, async () => ({ id: 'u-1' }), () => Response.json({ error: 'err' }, { status: 500 }), async () => 0, rows => rows, Response, URL)

  const ok = await POST(new Request('https://onesilkribbon.com/api/user/orders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderId: 'ord-shipped', action: 'confirm_delivery' }),
  }))
  assert.equal(ok.status, 200)
  assert.equal((await ok.json()).order.status, 'delivered')
  assert.equal(insertedEvents.length, 1)
  assert.equal(insertedEvents[0].message, 'Delivery confirmed by customer')

  const bad = await POST(new Request('https://onesilkribbon.com/api/user/orders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderId: 'ord-paid', action: 'confirm_delivery' }),
  }))
  assert.equal(bad.status, 409)
})

test('abandoned-checkout scheduler runs every 30 min in production Node and vercel.json defines matching cron', async () => {
  const vercel = JSON.parse(read('vercel.json'))
  assert.ok(Array.isArray(vercel.crons))
  assert.deepEqual(vercel.crons, [{ path: '/api/cron/abandoned-checkout', schedule: '*/30 * * * *' }])

  const h = vm.runInNewContext(
    stripImports(read('lib/node-scheduler.js')) + '\n'
    + stripImports(read('lib/abandoned-checkout-scheduler.js')) + `;({
      ABANDONED_SCHEDULER_INTERVAL_MS, ABANDONED_SCHEDULER_INITIAL_DELAY_MS,
      shouldStartAbandonedCheckoutScheduler, startAbandonedCheckoutScheduler, stopAbandonedCheckoutScheduler,
    })`
  )
  assert.equal(h.ABANDONED_SCHEDULER_INTERVAL_MS, 30 * 60 * 1000)
  assert.equal(h.shouldStartAbandonedCheckoutScheduler({ NEXT_RUNTIME: 'nodejs', NODE_ENV: 'production' }), true)
  assert.equal(h.shouldStartAbandonedCheckoutScheduler({ NEXT_RUNTIME: 'nodejs', NODE_ENV: 'development' }), false)
  assert.equal(h.shouldStartAbandonedCheckoutScheduler({ NEXT_RUNTIME: 'nodejs', NODE_ENV: 'production', OSR_ABANDONED_SCHEDULER: 'off' }), false)

  const timers = []
  let runs = 0
  const scheduler = h.startAbandonedCheckoutScheduler({
    env: { NEXT_RUNTIME: 'nodejs', NODE_ENV: 'production' },
    run: async () => ({ sent: ++runs }),
    setTimer: (fn, delay) => {
      const t = { fn, delay, unrefed: false, unref() { this.unrefed = true } }
      timers.push(t)
      return t
    },
    clearTimer: () => {},
  })
  assert.ok(scheduler)
  assert.equal(timers.length, 1)
  assert.equal(timers[0].delay, h.ABANDONED_SCHEDULER_INITIAL_DELAY_MS)
  assert.equal(timers[0].unrefed, true)
  const res = await timers[0].fn()
  assert.equal(res.ok, true)
  assert.equal(runs, 1)
  assert.equal(timers.length, 2)
  assert.equal(timers[1].delay, 30 * 60 * 1000)
  scheduler.stop()
})

test('GalleryHero caption and alt match vintage crinkle wooden-spool hero photo with 6-language translations', () => {
  const hero = read('components/home/GalleryHero.jsx')
  assert.match(hero, /Vintage Crinkle Silk/)
  assert.match(hero, /Hand-crinkled mulberry silk on wooden spools, 10mm/)
  assert.match(hero, /alt="Rows of vintage crinkle mulberry silk ribbons wound on wooden spools/)

  const catalog = read('lib/translation-catalog.js')
  assert.match(catalog, /"Vintage Crinkle Silk"/)
  assert.match(catalog, /"Hand-crinkled mulberry silk on wooden spools, 10mm"/)
})

