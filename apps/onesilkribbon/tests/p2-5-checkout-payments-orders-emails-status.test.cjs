const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const crypto = require('node:crypto')
const { storefrontCopy } = require('../lib/storefront-copy.js')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const strip = source => source.replace(/^import .*$/gm, '').replace(/^export /gm, '')

function emailHarness(env = {}) {
  const sent = []
  const context = vm.createContext({
    storefrontCopy, URL, AbortSignal,
    process: { env: { RESEND_API_KEY: 'test-only', ...env } },
    logEmail: async () => {},
    fetch: async (_url, options) => {
      sent.push(JSON.parse(options.body))
      return { ok: true, json: async () => ({ id: 'mock-email' }) }
    },
  })
  vm.runInContext(read('../../packages/core/lib/escape-html.js').replace('export function', 'function'), context)
  vm.runInContext(strip(read('lib/pricing.js')), context)
  vm.runInContext(read('lib/email.js').replace(/^import .*$/gm, '').replace(/^export /gm, ''), context)
  return { context, sent }
}

const form = {
  firstName: 'Jane', lastName: 'Doe', line1: '1 Street', line2: '', city: 'London',
  postcode: 'A1 1AA', country: 'GB', email: 'jane@example.com', dialCode: '+44', phone: '07700900123',
}
const order = {
  order_number: 'OSR-1', created_at: '2026-12-01', shipping_name: 'Jane Doe',
  customer_email: 'jane@example.com',
}

test('order emails render two-decimal amounts and omit a zero discount', async () => {
  const { context, sent } = emailHarness()
  await context.sendOrderConfirmation({
    order, items: [{ name: 'Silk Ribbon', skuDesc: '7mm', qty: 1, price: 45 }], form,
    totals: { subtotal: 45, shipping: 12.5, total: 57.5, discount: 0, freeShipping: false },
  })
  await context.sendOwnerNotification({
    order, items: [{ name: 'Silk Ribbon', skuDesc: '7mm', qty: 1, price: 45 }], form,
    totals: { subtotal: 45, shipping: 12.5, total: 57.5, discount: 0, freeShipping: false },
  })
  const [customer, owner] = sent
  assert.match(customer.html, /Subtotal \(tax included\)<\/span><span>£45\.00<\/span>/)
  assert.match(customer.html, /Shipping<\/span><span>£12\.50<\/span>/)
  assert.match(customer.html, /Total<\/span><span>£57\.50<\/span>/)
  assert.doesNotMatch(customer.html, /<span>Discount<\/span>/)
  assert.doesNotMatch(owner.html, /<span>Discount<\/span>/)
  assert.match(owner.html, /Total<\/span><span>£57\.50<\/span>/)
  assert.equal(owner.subject, 'New Order £57.50 — OSR-1')
})

test('order emails still show a positive discount with two decimals', async () => {
  const { context, sent } = emailHarness()
  const totals = { subtotal: 45, shipping: 3.95, total: 43.95, discount: 5, freeShipping: false }
  await context.sendOrderConfirmation({
    order, items: [{ name: 'Silk Ribbon', skuDesc: '', qty: 1, price: 45 }], form, totals,
  })
  await context.sendOwnerNotification({
    order, items: [{ name: 'Silk Ribbon', skuDesc: '', qty: 1, price: 45 }], form, totals,
  })
  for (const email of sent) {
    assert.match(email.html, /<span>Discount<\/span><span>−£5\.00<\/span>/)
    assert.match(email.html, /Total<\/span><span>£43\.95<\/span>/)
  }
})

test('email links follow NEXT_PUBLIC_SITE_URL for preview deployments', async () => {
  const { context, sent } = emailHarness({ NEXT_PUBLIC_SITE_URL: 'https://preview.example/' })
  const totals = { subtotal: 20, shipping: 0, total: 20, discount: 0, freeShipping: true }
  await context.sendOrderConfirmation({
    order, items: [{ name: 'Silk', skuDesc: '', qty: 1, price: 20 }], form, totals,
  })
  await context.sendOwnerNotification({
    order, items: [{ name: 'Silk', skuDesc: '', qty: 1, price: 20 }], form, totals,
  })
  for (const email of sent) {
    assert.ok(!email.html.includes('https://onesilkribbon.com'), 'preview emails must not link to production')
    assert.ok(!email.html.includes('undefined'))
    assert.match(email.html, /href="https:\/\/preview\.example\/privacy"/)
    assert.match(email.html, /href="https:\/\/preview\.example\/terms"/)
  }
  assert.match(sent[0].html, /href="https:\/\/preview\.example\/track-order\?order=OSR-1"/)
  assert.match(sent[1].html, /href="https:\/\/preview\.example\/admin\/orders\/OSR-1"/)
})

test('notification emails normalize a zero discount to null and keep real discounts', async () => {
  const loadPayment = (order, items) => {
    const calls = []
    const job = { order_number: 'OSR-1', payload: { order, items } }
    const source = strip(read('lib/payment-orders.js'))
    const api = new Function('formatCheckoutPhone', 'randomUUID', 'supabaseAdmin',
      'sendOrderConfirmation', 'sendOwnerNotification', 'orderMailDetails',
      source + ';return { deliverNotifications }')(
      value => value, crypto.randomUUID,
      { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: job, error: null }) }) }),
        update: () => ({ eq: async () => ({ error: null }) }) }) },
      async payload => calls.push(payload), async payload => calls.push(payload),
      require('../lib/order-mail-details.js').orderMailDetails,
    )
    return { api, calls }
  }
  for (const [discount, expected] of [['0.00', null], [0, null], ['5.00', '5.00']]) {
    const { api, calls } = loadPayment({
      order_number: 'OSR-1', shipping_name: 'Jane Doe', shipping_gbp: 0, discount_gbp: discount,
      subtotal_gbp: 20, total_gbp: 15, customer_email: 'jane@example.com',
    }, [])
    await api.deliverNotifications('OSR-1')
    assert.equal(calls.length, 2)
    for (const payload of calls) assert.equal(payload.totals.discount, expected)
  }
})

test('order status reports refunded and cancelled distinctly instead of not-confirmed', async () => {
  process.env.SUPABASE_SERVICE_KEY = 'p2-5-status-secret'
  const proofs = new Function(...Object.keys(crypto),
    strip(read('lib/payment-proof.js')) + ';return { createPaymentProof, confirmationCookieName, paymentProofDetails, readConfirmationCookie }'
  )(...Object.values(crypto))
  let order = { status: 'refunded', payment_method: 'stripe', payment_intent_id: 'pi_test' }
  const supabaseAdmin = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: order, error: null }) }) }) }) }
  const { GET } = new Function('supabaseAdmin', 'paymentProofDetails', 'readConfirmationCookie',
    strip(read('app/api/order-status/route.js')) + ';return { GET }')(
    supabaseAdmin, proofs.paymentProofDetails, proofs.readConfirmationCookie)
  const request = () => new Request('https://example.com/api/order-status?order=OSR-1', {
    headers: { cookie: `${proofs.confirmationCookieName('OSR-1')}=${proofs.createPaymentProof('OSR-1')}` },
  })
  assert.deepEqual(await (await GET(request())).json(), { status: 'refunded' })
  order = { ...order, status: 'cancelled' }
  assert.deepEqual(await (await GET(request())).json(), { status: 'cancelled' })
  order = { ...order, status: 'paid' }
  assert.deepEqual(await (await GET(request())).json(), { status: 'confirmed' })
  order = { ...order, status: 'pending' }
  assert.deepEqual(await (await GET(request())).json(), { status: 'pending' })
})

test('account order detail renders a discount line for discounted orders', () => {
  const page = read('app/account/orders/[id]/page.jsx')
  assert.match(page, /parseFloat\(order\.discount_gbp\) > 0/)
  assert.match(page, />Discount<\/p>/)
  assert.match(page, /−\{fmt(?:GBP|Order)\([^)]*order\.discount_gbp\)\}/)
})

test('shipping fields regenerate auto tracking links but keep custom URLs', () => {
  const carriersSource = strip(read('admin/lib/carriers.js'))
  const carriers = new Function(carriersSource + ';return { CARRIERS, OTHER_CARRIER, findCarrier, trackingUrlFor }')()
  const fieldsSource = read('admin/pages/orders/ShipFields.jsx')
  const logic = fieldsSource.slice(0, fieldsSource.indexOf('export function CarrierSelect'))
    .replace(/^import .*$/gm, '').replace(/^export /gm, '')
  const { initialShipValue } = new Function('CARRIERS', 'OTHER_CARRIER', 'findCarrier', 'trackingUrlFor',
    logic + ';return { initialShipValue }')(carriers.CARRIERS, carriers.OTHER_CARRIER, carriers.findCarrier, carriers.trackingUrlFor)
  const number = 'AB123456789GB'
  const autoUrl = carriers.trackingUrlFor('Royal Mail', number)
  const auto = initialShipValue({ tracking_carrier: 'Royal Mail', tracking_number: number, tracking_url: autoUrl })
  assert.equal(auto.urlTouched, false, 'saved auto link should follow tracking number edits')
  assert.equal(auto.trackingUrl, autoUrl)
  const custom = initialShipValue({
    tracking_carrier: 'Royal Mail', tracking_number: number, tracking_url: 'https://example.test/custom',
  })
  assert.equal(custom.urlTouched, true)
  assert.equal(custom.trackingUrl, 'https://example.test/custom')
  const other = initialShipValue({
    tracking_carrier: 'Yodel', tracking_number: number, tracking_url: 'https://yodel.example/track',
  })
  assert.equal(other.urlTouched, true)
  assert.equal(other.carrierChoice, carriers.OTHER_CARRIER)
})
