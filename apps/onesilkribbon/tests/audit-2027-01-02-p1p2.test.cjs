const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { pathToFileURL } = require('node:url')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const strip = source => source.replace(/^import .*$/gm, '').replace(/^export /gm, '')

test('#3a Resend webhook syncs hard bounces and complaints to subscribers and legacy newsletter_subscribers', async () => {
  const ops = []
  const supabaseAdmin = {
    from(table) {
      return {
        upsert: async row => { ops.push({ op: 'upsert', table, row }); return { error: null } },
        update: patch => ({
          ilike: async (col, val) => { ops.push({ op: 'update', table, patch, col, val }); return { error: null } },
          eq: () => ({ eq: async () => ({ error: null }) }),
        }),
        delete: () => ({
          ilike: async (col, val) => { ops.push({ op: 'delete', table, col, val }); return { error: null } },
        }),
      }
    },
  }
  const secretRaw = crypto.randomBytes(24).toString('base64')
  const { POST } = new Function(
    'createHmac', 'timingSafeEqual', 'supabaseAdmin', 'process',
    `${strip(read('app/api/resend/webhook/route.js'))};return { POST }`,
  )(crypto.createHmac, crypto.timingSafeEqual, supabaseAdmin, { env: { RESEND_WEBHOOK_SECRET: `whsec_${secretRaw}` } })

  const ts = String(Math.floor(Date.now() / 1000))
  const raw = JSON.stringify({ type: 'email.complained', data: { to: ['complainer@example.com'] } })
  const sig = crypto.createHmac('sha256', Buffer.from(secretRaw, 'base64'))
    .update(`msg_comp.${ts}.${raw}`).digest('base64')
  const res = await POST({
    headers: new Headers({ 'svix-id': 'msg_comp', 'svix-timestamp': ts, 'svix-signature': `v1,${sig}` }),
    text: async () => raw,
  })
  assert.equal(res.status, 200)
  assert.ok(ops.some(o => o.table === 'email_suppressions' && o.op === 'upsert' && o.row.email === 'complainer@example.com'))
  assert.ok(ops.some(o => o.table === 'subscribers' && o.op === 'update' && o.patch.status === 'unsubscribed' && o.patch.verified === false))
  assert.ok(ops.some(o => o.table === 'newsletter_subscribers' && o.op === 'delete' && o.val === 'complainer@example.com'))
})

test('#3b Admin subscribers excludes suppressed emails from verified list and CSV exports', async () => {
  const rowsByTable = {
    subscribers: [
      { id: '1', email: 'good@example.com', source: 'welcome_popup', status: 'active', verified: true, created_at: '2027-01-01T00:00:00Z' },
      { id: '2', email: 'bounced@example.com', source: 'welcome_popup', status: 'active', verified: true, created_at: '2027-01-01T00:00:00Z' },
    ],
    newsletter_subscribers: [
      { email: 'legacy-complained@example.com', subscribed_at: '2026-12-01T00:00:00Z' },
    ],
    email_suppressions: [
      { email: 'bounced@example.com', reason: 'bounced' },
      { email: 'legacy-complained@example.com', reason: 'complained' },
    ],
  }
  const supabaseAdmin = {
    from(table) {
      const q = {
        select: () => q,
        order: () => q,
        ilike: () => q,
        range: async () => ({ data: rowsByTable[table] || [], error: null }),
      }
      return q
    },
  }
  const fetchAll = async makeQuery => {
    const res = await makeQuery().range(0, 999)
    return { data: res.data, error: res.error }
  }
  const { GET } = new Function(
    'supabaseAdmin', 'verifyAdmin', 'errorResponse', 'escapeLike', 'fetchAll', 'auditEmail', 'recordAdminAction', 'normalizeEmail',
    `${strip(read('admin/api/subscribers.js'))};return { GET }`,
  )(
    supabaseAdmin,
    async () => ({ email: 'admin@example.com' }),
    err => Response.json({ error: String(err) }, { status: 500 }),
    s => s,
    fetchAll,
    s => s,
    async () => {},
    s => String(s || '').trim().toLowerCase(),
  )

  const verifiedRes = await GET({ url: 'https://onesilkribbon.com/api/admin/subscribers?all=1&status=verified' })
  const verifiedBody = await verifiedRes.json()
  assert.deepEqual(verifiedBody.subscribers.map(s => s.email), ['good@example.com'])

  const unsubRes = await GET({ url: 'https://onesilkribbon.com/api/admin/subscribers?all=1&status=unsubscribed' })
  const unsubBody = await unsubRes.json()
  assert.deepEqual(unsubBody.subscribers.map(s => s.email).sort(), ['bounced@example.com', 'legacy-complained@example.com'])
})

test('#4 Admin customers blocks uppercase/padded deleted-customer@invalid and unknown in GET and DELETE', async () => {
  let dbTouched = false
  const supabaseAdmin = { from: () => { dbTouched = true; throw new Error('should not query DB') } }
  const { GET, DELETE } = new Function(
    'supabaseAdmin', 'verifyAdmin', 'errorResponse', 'cleanSearch', 'escapeLike', 'pageRange', 'planErasure', 'eraseCustomer', 'ERASED_EMAIL', 'recordAdminAction', 'auditEmail',
    `${strip(read('admin/api/customers.js'))};return { GET, DELETE }`,
  )(
    supabaseAdmin,
    async () => ({ email: 'admin@example.com' }),
    err => Response.json({ error: String(err) }, { status: 500 }),
    s => s, s => s, () => ({ from: 0, to: 29, page: 1, pageSize: 30 }),
    async () => { dbTouched = true; return {} },
    async () => { dbTouched = true; return {} },
    'deleted-customer@invalid',
    async () => {},
    s => s,
  )

  const detailRes = await GET({ url: 'https://onesilkribbon.com/api/admin/customers?email=%20DELETED-CUSTOMER%40INVALID%20' })
  assert.equal(detailRes.status, 404)
  const previewRes = await GET({ url: 'https://onesilkribbon.com/api/admin/customers?email=DELETED-CUSTOMER%40INVALID&erase=preview' })
  assert.equal(previewRes.status, 400)
  const delRes1 = await DELETE({ json: async () => ({ email: ' DELETED-CUSTOMER@INVALID ' }) })
  assert.equal(delRes1.status, 400)
  const delRes2 = await DELETE({ json: async () => ({ email: 'UNKNOWN' }) })
  assert.equal(delRes2.status, 400)
  const delRes3 = await DELETE({ json: async () => ({ email: 12345 }) })
  assert.equal(delRes3.status, 400)
  assert.equal(dbTouched, false)
})

test('#5 Unsubscribe and customer-erase delete legacy newsletter_subscribers case-insensitively', async () => {
  const calls = []
  const supabaseAdmin = {
    from(table) {
      return {
        update: () => ({ eq: () => ({ select: async () => ({ data: [{ id: 1 }], error: null }) }) }),
        delete: () => ({
          ilike: async (col, pattern) => { calls.push({ table, col, pattern }); return { error: null } },
        }),
      }
    },
  }
  const { POST } = new Function(
    'supabaseAdmin', 'NextResponse', 'resolveUnsubscribeEmail', 'publicOrigin',
    `${strip(read('app/api/unsubscribe/route.js'))};return { POST }`,
  )(
    supabaseAdmin,
    { json: (b, i) => Response.json(b, i), redirect: (u, s) => Response.redirect(u, s) },
    async () => 'alice_test@example.com',
    () => 'https://onesilkribbon.com',
  )

  const res = await POST({
    url: 'https://onesilkribbon.com/api/unsubscribe?token=tok',
    headers: new Headers({ 'content-type': 'application/json' }),
    json: async () => ({ token: 'tok' }),
  })
  assert.equal(res.status, 200)
  assert.deepEqual(calls, [{ table: 'newsletter_subscribers', col: 'email', pattern: 'alice\\_test@example.com' }])
  assert.match(read('admin/api/customer-erase.js'), /legacyDel\.ilike\('email', escapeLike\(lower\)\)/)
})

test('#6 mergeCheckoutAutofill keeps phone and dialCode paired when address or dialCode is edited', () => {
  const { mergeCheckoutAutofill } = new Function(`${strip(read('lib/checkout-autofill.js'))};return { mergeCheckoutAutofill }`)()
  const base = { email: '', firstName: '', lastName: '', line1: '', line2: '', city: '', adminArea1: '', postcode: '', country: 'GB', dialCode: '+44', phone: '' }
  const saved = { firstName: 'Jane', line1: '1 US St', city: 'NYC', country: 'US', dialCode: '+1', phone: '4155551234' }

  // After switching destination country to GB, saved US national phone must NOT be grafted onto +44
  const afterCountry = mergeCheckoutAutofill(base, saved, new Set(['country']))
  assert.equal(afterCountry.dialCode, '+44')
  assert.equal(afterCountry.phone, '')
  assert.equal(afterCountry.firstName, 'Jane')

  // After editing dialCode manually, saved national phone must NOT overwrite
  const afterDial = mergeCheckoutAutofill({ ...base, dialCode: '+33' }, saved, new Set(['dialCode']))
  assert.equal(afterDial.dialCode, '+33')
  assert.equal(afterDial.phone, '')

  // When nothing is edited, both dialCode and phone fill cleanly together
  const untouched = mergeCheckoutAutofill(base, saved, new Set())
  assert.equal(untouched.dialCode, '+1')
  assert.equal(untouched.phone, '4155551234')
})

test('#7, #8, #12 Checkout guards market overwrite, uses quote free-shipping remainder, gates mobile summary, and passes paymentMethod', () => {
  const checkout = read('app/checkout/page.jsx')
  // #8: marketInfo.choose guarded by !hasEditedAddress
  assert.match(checkout, /const hasEditedAddress = \['line1', 'line2', 'city', 'adminArea1', 'postcode', 'country'\]\.some\(/)
  assert.match(checkout, /if \(!hasEditedAddress && savedCountry !== marketInfo\?\.country/)
  // #7: effectiveAmountToFreeShippingMinor derived from quote and gated > 0
  assert.match(checkout, /effectiveAmountToFreeShippingMinor = quote\?\.totals\?\.settlementAmountToFreeShipping != null/)
  assert.match(checkout, /!effectiveFreeShipping && shippingSettings\?\.freeShippingEnabled && effectiveAmountToFreeShippingMinor > 0/)
  assert.match(checkout, /amount:fmtSettled\(effectiveAmountToFreeShippingMinor\)/)
  // #12a: mobile <details> gates on pricingReady & marketReady
  assert.match(checkout, /\{pricingReady \? displayTotal : t\('Calculating…'\)\}/)
  assert.match(checkout, /\{!marketReady \? '…' : fmtSettled\(settlement\.lineSettlementMinors\[idx\]\)\}/)
  // #12b: paymentMethod passed to fmtSettled, quoteMinor, and quote cache key
  assert.match(checkout, /formatMinorCurrency\(minor, settledCurrency, locale, paymentMethod\)/)
  assert.match(checkout, /decimalToMinor\(value, settledCurrency, paymentMethod\)/)
  assert.match(checkout, /updatedQuote\.paymentMethod === paymentMethod/)
})

test('#9 MarketingPage clears enquiry and subject on tab switch and #10 AddressesPage passes mode.edit', () => {
  const marketing = read('admin/pages/marketing/MarketingPage.jsx')
  assert.match(marketing, /DEFAULTS = \{[^}]*enquiry: '', subject: ''/)
  assert.match(marketing, /set\(\{[^}]*enquiry: '', subject: ''/)

  const addresses = read('app/account/addresses/page.jsx')
  assert.match(addresses, /<AddressForm initial=\{mode\.edit\} onSave=\{saveAddress\}/)
  assert.doesNotMatch(addresses, /<AddressForm initial=\{addr\} onSave=\{saveAddress\}/)
})

test('#11 validateGifImage accepts real GIFs and rejects spoofed GIF89a payloads via sharp', async () => {
  const { validateGifImage } = await import(pathToFileURL(path.join(root, 'lib/encode-display-image.mjs')).href)
  // Minimal valid 1x1 GIF89a
  const validGif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')
  const meta = await validateGifImage(validGif)
  assert.equal(meta.format, 'gif')
  assert.equal(meta.width, 1)
  assert.equal(meta.height, 1)

  // Spoofed GIF89a prefix with corrupt body / script payload must be rejected
  const fakeGif = Buffer.from('GIF89a<script>alert(1)</script>')
  await assert.rejects(() => validateGifImage(fakeGif))
  assert.match(read('admin/api/media.js'), /await validateGifImage\(buffer\)/)
})
