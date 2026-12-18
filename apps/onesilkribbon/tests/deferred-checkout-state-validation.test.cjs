const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { loadPaymentModule } = require('./helpers/load-payment-module.cjs')
const { storefrontCopy } = require('../lib/storefront-copy.js')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const load = (file, bindings, exported) => {
  const source = read(file).replace(/^import .*$/gm, '').replace(/^export (?=const |function |async function)/gm, '')
  return new Function(...Object.keys(bindings), source + `;return ${exported}`)(...Object.values(bindings))
}

const countries = load('lib/checkout-countries.js', {},
  '({ CHECKOUT_COUNTRIES, CHECKOUT_DIAL_CODES, checkoutCountry, isCheckoutCountry, checkoutPostcodeError, checkoutAdminAreaError })')
const phone = load('lib/checkout-phone.js', {}, '({ splitCheckoutPhone, hasCheckoutTrunkZero })')
const checkoutForm = load('lib/checkout-form.js', { ...countries, ...phone }, 'checkoutForm')
const { mergeCheckoutAutofill } = load('lib/checkout-autofill.js', {}, '({ mergeCheckoutAutofill })')

const base = {
  email: 'buyer@example.org', firstName: 'Test', lastName: 'Buyer',
  line1: '1 Main Street', city: 'Los Angeles', postcode: '90001', country: 'US',
  dialCode: '+44', phone: '07700900123',
}

test('US, CA and AU require state/province/territory metadata while other destinations stay compatible', () => {
  const expected = {
    US: { adminAreaRequired: true, adminAreaLabel: 'State' },
    CA: { adminAreaRequired: true, adminAreaLabel: 'Province' },
    AU: { adminAreaRequired: true, adminAreaLabel: 'State or Territory' },
  }
  for (const [code, meta] of Object.entries(expected)) {
    const country = countries.checkoutCountry(code)
    assert.equal(country.adminAreaRequired, true, code)
    assert.equal(country.adminAreaLabel, meta.adminAreaLabel, code)
    assert.ok(country.adminAreaReg instanceof RegExp, code)
    assert.equal(countries.checkoutAdminAreaError(code, ''), 'Required', code)
    assert.equal(countries.checkoutAdminAreaError(code, '   '), 'Required', code)
    for (const value of [country.adminAreaTip, { US: 'California', CA: 'Ontario', AU: 'New South Wales' }[code]]) {
      assert.equal(countries.checkoutAdminAreaError(code, value), '', `${code} ${value}`)
    }
    for (const value of ['1', 'A1', 'x'.repeat(51), 'CA<script>']) {
      assert.match(countries.checkoutAdminAreaError(code, value), /^Invalid /, `${code} ${value}`)
    }
  }
  for (const country of countries.CHECKOUT_COUNTRIES.filter(country => !expected[country.code])) {
    assert.ok(!country.adminAreaRequired, country.code)
    assert.equal(countries.checkoutAdminAreaError(country.code, ''), '', country.code)
  }
})

test('server validation requires and trims adminArea1 for US/CA/AU but keeps legacy other-country payloads working', () => {
  for (const [country, postcode, adminArea1] of [
    ['US', '90001', 'CA'], ['CA', 'K1A 0B1', 'ON'], ['AU', '2000', 'NSW'],
  ]) {
    assert.throws(() => checkoutForm({ ...base, country, postcode }), { code: 'INVALID_CHECKOUT_FORM' })
    assert.throws(() => checkoutForm({ ...base, country, postcode, adminArea1: '' }), { code: 'INVALID_CHECKOUT_FORM' })
    assert.throws(() => checkoutForm({ ...base, country, postcode, adminArea1: '12' }), { code: 'INVALID_CHECKOUT_FORM' })
    const parsed = checkoutForm({ ...base, country, postcode, adminArea1: `  ${adminArea1}  ` })
    assert.equal(parsed.adminArea1, adminArea1)
    assert.equal(parsed.country, country)
  }
  for (const value of [null, {}, [], 'x'.repeat(51), 'CA\u0000', 'C\nA']) {
    assert.throws(() => checkoutForm({ ...base, adminArea1: value }), { code: 'INVALID_CHECKOUT_FORM' })
  }
  // Existing non-US/CA/AU clients do not send adminArea1 at all.
  const legacy = checkoutForm({
    email: 'buyer@example.org', firstName: 'Test', lastName: 'Buyer',
    line1: '1 Street', city: 'London', postcode: 'SW1A 2AA', country: 'GB',
    dialCode: '+44', phone: '07700900123',
  })
  assert.equal(legacy.adminArea1, '')
  assert.equal(legacy.country, 'GB')
})

test('checkout autofill treats adminArea1 as an address field and never mixes it with edited addresses', () => {
  const previous = { line1: '', city: '', adminArea1: '', postcode: '', country: 'GB', firstName: '' }
  const filled = mergeCheckoutAutofill(previous, {
    line1: '1 Saved St', city: 'Toronto', adminArea1: 'ON', postcode: 'M5V 1A1', country: 'CA', firstName: 'Saved',
  }, new Set())
  assert.equal(filled.adminArea1, 'ON')
  assert.equal(filled.country, 'CA')

  const edited = mergeCheckoutAutofill({ ...previous, line1: 'New delivery address' }, {
    line1: 'Old address', city: 'Toronto', adminArea1: 'ON', postcode: 'M5V 1A1', country: 'CA', firstName: 'Saved',
  }, new Set(['line1']))
  assert.equal(edited.line1, 'New delivery address')
  assert.equal(edited.adminArea1, '')
  assert.equal(edited.country, 'GB')
})

test('checkout page collects adminArea1 with label, autocomplete, required semantics and validation', () => {
  const page = read('app/checkout/page.jsx')
  assert.match(page, /checkoutAdminAreaError/)
  assert.match(page, /adminArea1:''/)
  assert.match(page, /country\.adminAreaRequired && \(/)
  assert.match(page, /<T>\{country\.adminAreaLabel\}<\/T>/)
  assert.match(page, /<DeliveryInput id="adminArea1" delivery=\{delivery\} autoComplete="address-level1" required/)
  assert.match(page, /required=\{required\}/)
  assert.match(page, /aria-required=\{required \|\| undefined\}/)
  assert.match(page, /if \(field === 'adminArea1'\) err = checkoutAdminAreaError\(c\.code, value\)/)
  assert.match(page, /handleCountryChange[\s\S]*adminArea1:''/)
  assert.match(page, /form\.adminArea1 \? `, \$\{form\.adminArea1\}` : ''/)

  // The validated field list includes adminArea1 only for required countries.
  const section = page.split('  const validate = () => {')[1].split('\n  const applyCoupon')[0]
  const runValidate = (country, failing) => {
    const checked = [], focused = [], scrolled = []
    const validate = new Function('form', 'setTouched', 'getCountry', 'validateField', 'document',
      `const validate = () => {${section};return validate`)(
      { country }, () => {}, code => countries.checkoutCountry(code),
      field => { checked.push(field); return field !== failing },
      { getElementById: id => ({ focus: () => focused.push(id), scrollIntoView: () => scrolled.push(id) }) },
    )
    return { ok: validate(), checked, focused, scrolled }
  }
  const us = runValidate('US', 'adminArea1')
  assert.equal(us.ok, false)
  assert.ok(us.checked.includes('adminArea1'))
  assert.equal(us.checked.length, 8)
  assert.deepEqual(us.focused, ['checkout-adminArea1'])
  const gb = runValidate('GB', 'phone')
  assert.equal(gb.ok, false)
  assert.equal(gb.checked.length, 7)
  assert.ok(!gb.checked.includes('adminArea1'))
})

test('checkout request payload carries adminArea1 and drafts preserve it', async () => {
  const page = read('app/checkout/page.jsx')
  const section = page.split('  const preparePaymentRequest = async () => {')[1]
    .split('\n  const handlePayment =')[0]
  const form = {
    email: 'buyer@example.org', firstName: 'Test', lastName: 'Buyer',
    line1: '1 Main Street', line2: '', city: 'Los Angeles', adminArea1: 'CA',
    postcode: '90001', country: 'US', dialCode: '+1', phone: '2125551234',
  }
  const preparePaymentRequest = new Function(
    'form', 'items', 'totals', 'currency', 'coupon', 'paymentMethod', 'user',
    'splitCheckoutPhone', 'dialCodes', 'checkoutRequestKey', 'fallbackRequest',
    `const preparePaymentRequest = async () => {${section};return preparePaymentRequest`,
  )(
    form, [{ skuId: 'sku', qty: 1 }], { total: '20.00' }, 'GBP', null, 'paypal', null,
    phone.splitCheckoutPhone, countries.CHECKOUT_DIAL_CODES.map(c => c.dialCode),
    async () => ({ requestKey: 'request-key' }), { current: null },
  )
  const request = await preparePaymentRequest()
  const body = JSON.parse(request.body)
  assert.equal(body.form.adminArea1, 'CA')
  assert.equal(body.form.country, 'US')

  const draftSource = read('lib/checkout-browser.js')
    .replace(/^import .*$/gm, '').replace(/^export (?=const |function |async function)/gm, '')
  const store = new Map()
  const sessionStorage = {
    getItem: key => store.has(key) ? store.get(key) : null,
    setItem: (key, value) => store.set(key, value),
    removeItem: key => store.delete(key),
  }
  const browser = new Function('sessionStorage', draftSource + ';return { saveCheckoutDraft, takeCheckoutDraft }')(sessionStorage)
  browser.saveCheckoutDraft(form)
  assert.equal(browser.takeCheckoutDraft().adminArea1, 'CA')
})

test('PayPal create-order sends admin_area_1 only when adminArea1 is present', async () => {
  const captured = []
  let createdBody = null
  const POST = loadPaymentModule('app/api/paypal/create-order/route.js', {
    supabaseAdmin: { from(table) {
      if (table === 'orders') {
        const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: { status: 'pending' }, error: null }) }
        return q
      }
      if (table === 'paypal_sessions') return { insert: async () => ({ error: null }) }
      const q = { insert: async () => ({ error: null }), update: () => q, eq: () => q, select: () => q, is: () => q,
        single: async () => ({ data: { id: 'x' }, error: null }),
        then: (resolve, reject) => Promise.resolve({ error: null }).then(resolve, reject) }
      return q
    } },
    computeAuthoritativeOrder: async () => ({
      ok: true, lineItems: [{ skuId: 'sku', name: 'Silk', qty: 1, price: '10.00' }],
      totals: { subtotal: '10.00', shipping: '0.00', discount: '0.00', total: '10.00', couponCode: '' },
    }),
    checkoutPriceChange: () => null,
    checkoutPricingFailure: () => Response.json({ error: 'pricing' }, { status: 409 }),
    getAuthUser: async () => null,
    errorResponse: (err, options) => Response.json({ error: err.message }, { status: options?.status || 503 }),
    newOrderNumber: () => 'OSR-STATE',
    orderRecord: args => { captured.push(args.form); return {} },
    prepareOrder: async () => {},
    saveCheckoutDetailsToAccount: async () => {},
    checkoutForm: value => value,
    createCancelProof: () => 'proof',
    releaseFailedPayPalCreation: async () => {},
    recoverPayPalCheckout: async () => ({ status: 'unknown' }),
    refreshCheckoutReservations: async () => {},
    claimCheckout: async () => ({ key: 'claim' }),
    assertCheckoutClaim: async () => true,
    saveCheckoutReply: async () => {},
    discardUnusedCheckoutClaim: async () => {},
    lineSubtotalPence: () => 1000,
    penceToGBP: () => '10.00',
    publicOrigin: () => 'https://www.onesilkribbon.com/',
    fetch: async (url, options) => {
      if (String(url).endsWith('/v1/oauth2/token')) return Response.json({ access_token: 'token' })
      createdBody = JSON.parse(options.body)
      return Response.json({ id: 'PPNEW', links: [{ rel: 'approve', href: 'https://paypal.test/approve' }] })
    },
  }, 'POST')
  const request = form => ({ json: async () => ({
    items: [{ skuId: 'sku', qty: 1 }], form, coupon: null, totals: {}, requestKey: 'req',
  }), headers: new Headers() })
  const address = () => createdBody.purchase_units[0].shipping.address

  const withState = await POST(request({
    email: 'buyer@example.com', firstName: 'Test', lastName: 'Buyer',
    line1: '1 Main Street', line2: '', city: 'Los Angeles', adminArea1: ' CA ', postcode: '90001', country: 'US',
  }))
  assert.equal(withState.status, 200)
  assert.equal(address().admin_area_1, 'CA')
  assert.equal(address().admin_area_2, 'Los Angeles')
  assert.equal(captured[0].adminArea1, ' CA ')

  const withoutState = await POST(request({
    email: 'buyer@example.com', firstName: 'Test', lastName: 'Buyer',
    line1: '1 Street', line2: '', city: 'London', postcode: 'SW1A 2AA', country: 'GB',
  }))
  assert.equal(withoutState.status, 200)
  assert.equal(Object.hasOwn(address(), 'admin_area_1'), false)

  const blankState = await POST(request({ ...base, adminArea1: '   ' }))
  assert.equal(blankState.status, 200)
  assert.equal(Object.hasOwn(address(), 'admin_area_1'), false)
})

test('orderRecord persists adminArea1 as shipping_state for both providers and tolerates legacy forms', () => {
  const { orderRecord } = load('lib/payment-orders.js', {
    formatCheckoutPhone: ({ phone, dialCode }) => phone ? `${dialCode} ${phone}` : null,
    randomUUID: () => 'test-id', supabaseAdmin: {}, sendOrderConfirmation: async () => {},
    sendOwnerNotification: async () => {}, orderMailDetails: () => ({}),
  }, '({ orderRecord })')
  const totals = { subtotal: '10.00', shipping: '0.00', discount: '0.00', total: '10.00' }
  const us = orderRecord({ orderNumber: 'OSR-1', provider: 'paypal', userId: null, totals,
    form: { ...base, adminArea1: 'CA' } })
  assert.equal(us.shipping_state, 'CA')
  const legacy = orderRecord({ orderNumber: 'OSR-2', provider: 'stripe', userId: null, totals,
    form: { email: 'legacy@example.org', firstName: 'A', lastName: 'B', line1: '1 St', city: 'London',
      postcode: 'SW1A 2AA', country: 'GB' } })
  assert.equal(legacy.shipping_state, null)
})

function emailHarness() {
  const sent = []
  const context = vm.createContext({
    storefrontCopy, URL, AbortSignal,
    process: { env: { RESEND_API_KEY: 'test-only' } },
    logEmail: async () => {},
    fetch: async (_url, options) => {
      sent.push(JSON.parse(options.body))
      return { ok: true, json: async () => ({ id: 'mock-email' }) }
    },
  })
  vm.runInContext(read('../../packages/core/lib/escape-html.js').replace('export function', 'function'), context)
  vm.runInContext(read('lib/pricing.js').replace(/^import .*$/gm, '').replace(/^export /gm, ''), context)
  vm.runInContext(read('lib/email.js').replace(/^import .*$/gm, '').replace(/^export /gm, ''), context)
  return { context, sent }
}

test('order confirmation and owner emails include state after city and escape it', async () => {
  const { context, sent } = emailHarness()
  const form = {
    firstName: 'Jane', lastName: 'Doe', line1: '1 Main Street', line2: '', city: 'Los Angeles',
    adminArea1: 'CA', postcode: '90001', country: 'US', email: 'jane@example.com',
    dialCode: '+1', phone: '2125551234',
  }
  const order = {
    order_number: 'OSR-US-1', created_at: '2026-12-01', shipping_name: 'Jane Doe',
    shipping_state: 'CA', customer_email: 'jane@example.com',
  }
  const totals = { subtotal: 45, shipping: 0, total: 45, discount: 0, freeShipping: true }
  await context.sendOrderConfirmation({ order, items: [{ name: 'Silk Ribbon', skuDesc: '', qty: 1, price: 45 }], form, totals })
  await context.sendOwnerNotification({ order, items: [{ name: 'Silk Ribbon', skuDesc: '', qty: 1, price: 45 }], form, totals })
  assert.match(sent[0].html, /Los Angeles, CA, 90001/)
  assert.match(sent[1].html, /1 Main Street, Los Angeles, CA, 90001, US/)
  assert.ok(sent.every(email => email.to && !email.html.includes('undefined')))

  // Admin resend builds the form through orderMailDetails; order.shipping_state is enough.
  const formWithoutState = { ...form }
  delete formWithoutState.adminArea1
  await context.sendOrderConfirmation({ order, items: [{ name: 'Silk Ribbon', skuDesc: '', qty: 1, price: 45 }], form: formWithoutState, totals })
  assert.match(sent[2].html, /Los Angeles, CA, 90001/)

  const attack = '<img src=x onerror="alert(1)"> & CA'
  await context.sendOrderConfirmation({
    order: { ...order, shipping_state: '' }, items: [{ name: 'Silk Ribbon', skuDesc: '', qty: 1, price: 45 }],
    form: { ...form, adminArea1: attack }, totals,
  })
  assert.ok(!sent[3].html.includes(attack))
  assert.ok(sent[3].html.includes(context.escapeHtml(attack)))
})

test('admin order detail, packing slips, customer order API and account page expose shipping_state', () => {
  const detail = read('admin/pages/orders/OrderDetail.jsx')
  assert.match(detail, /\[order\.shipping_city, order\.shipping_state, order\.shipping_postcode\]/)
  const slips = read('admin/pages/orders/PrintSlips.jsx')
  assert.match(slips, /\[o\.shipping_city, o\.shipping_state, o\.shipping_postcode\]/)
  const list = read('admin/pages/orders/OrdersList.jsx')
  assert.match(list, /order\.shipping_state/)
  assert.match(list, /\[o\.shipping_city, o\.shipping_state, o\.shipping_country\]/)

  const customerOrders = read('app/api/user/orders/route.js')
  assert.match(customerOrders, /shipping_city,shipping_state,shipping_postcode/)
  const accountPage = read('app/account/orders/[id]/page.jsx')
  assert.match(accountPage, /order\.shipping_state \? `, \$\{order\.shipping_state\}` : ''/)
})
