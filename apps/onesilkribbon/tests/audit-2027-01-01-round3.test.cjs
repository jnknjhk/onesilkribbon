const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { pathToFileURL } = require('node:url')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const strip = source => source.replace(/^import .*$/gm, '').replace(/^export /gm, '')

test('Sentry v11 dataCollection is explicitly disabled across all runtimes and OTel span PII is scrubbed', async () => {
  const privacySource = read('lib/telemetry-privacy.js')
  const { telemetryPrivacyHooks } = await import(
    'data:text/javascript;base64,' + Buffer.from(privacySource).toString('base64')
  )

  for (const file of ['instrumentation-client.js', 'sentry.server.config.js', 'sentry.edge.config.js']) {
    let options
    const context = vm.createContext({
      Sentry: {
        init(value) { options = value },
        requestDataIntegration: value => value,
        captureRouterTransitionStart: () => {},
      },
      telemetryPrivacyHooks,
      resolveSentryDsn: value => value,
      process: { env: { NODE_ENV: 'production', NEXT_PUBLIC_SENTRY_DSN: 'https://abc@o1.ingest.us.sentry.io/1' } },
    })
    vm.runInContext(strip(read(file)), context)
    assert.deepEqual(JSON.parse(JSON.stringify(options.dataCollection)), {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      databaseQueryData: false,
    }, file)
  }

  const scrubbed = telemetryPrivacyHooks.beforeSendSpan({
    span_id: 'a'.repeat(16),
    attributes: {
      'http.request.header.x-forwarded-for': '203.0.113.10',
      'http.request.header.x-real-ip': '203.0.113.10',
      'http.request.header.stripe-signature': 't=123,v1=secret',
      'http.request.header.svix-signature': 'v1,secret',
      'http.request.header.user-agent': 'Mozilla/5.0 Secret',
      'http.request.header.content-type': 'application/json',
      'http.request.header.referer': 'https://onesilkribbon.com/checkout?token=SECRET',
      'url.query': 'order=OSR-123&code=SECRET',
      'http.query': 'email=buyer@example.com',
      'db.statement': 'SELECT * FROM orders WHERE customer_email = $1',
      'client.address': '203.0.113.10',
      'http.response.status_code': 200,
    },
  })
  assert.deepEqual(scrubbed.attributes, {
    'http.request.header.content-type': 'application/json',
    'http.request.header.referer': 'https://onesilkribbon.com/checkout',
    'http.response.status_code': 200,
  })
  assert.doesNotMatch(JSON.stringify(scrubbed), /203\.0\.113|secret|SECRET|OSR-123|SELECT|Mozilla/)
})

test('CSP connect-src allows US Sentry ingest and rewrites legacy EU DSN via resolveSentryDsn', async () => {
  const { buildContentSecurityPolicy, createCspNonce } = await import(pathToFileURL(path.join(root, 'lib/csp.js')).href)
  const legacyEuDsn = 'https://' + 'a'.repeat(32) + '@o4511030004613120.ingest.de.sentry.io/4511030021259344'
  const policy = buildContentSecurityPolicy({ nonce: createCspNonce(), sentryDsn: legacyEuDsn })
  assert.match(policy, /connect-src [^;]*https:\/\/\*\.ingest\.us\.sentry\.io/)
  assert.match(policy, /connect-src [^;]*https:\/\/o4511030004613120\.ingest\.us\.sentry\.io/)
})

test('catalogueSearchSpellings caps multi-alias Cartesian expansion while preserving single aliases', () => {
  const { catalogueSearchSpellings } = require('../lib/storefront-copy.js')
  const multi = catalogueSearchSpellings('crepe buttonhole vivid blossoms china red')
  assert.ok(multi.length <= 12, `expected <= 12 terms, got ${multi.length}`)
  assert.ok(catalogueSearchSpellings('Cr&ecirc;pe').includes('Crêpe'))
  assert.ok(catalogueSearchSpellings('China Red').includes('Classic Red'))
  assert.ok(catalogueSearchSpellings('Vivid Blossoms').includes('Chazi Yanhong'))
  assert.ok(catalogueSearchSpellings('Buttonhole').includes('Boutonnière'))
})

test('localized and admin catch-all routes trigger nested 404 boundaries', () => {
  for (const file of ['app/[lang]/[...slug]/page.jsx', 'app/admin/[...slug]/page.jsx']) {
    const src = read(file)
    assert.match(src, /from 'next\/navigation'/)
    assert.match(src, /\bnotFound\(\)/)
  }
})

test('splitProductChoices sorts SKUs with orderProductSkus and omits undefined variant keys', async () => {
  const { storefrontCopy } = require('../lib/storefront-copy.js')
  const fabric = new Function('storefrontCopy', `${strip(read('lib/fabric.js'))};return {
    FABRIC_COLLECTION, FABRIC_METRE_STEP, fabricColourDisplayName, fabricQuantityError, fabricSkuColour
  }`)(storefrontCopy)
  const variants = new Function(
    'FABRIC_COLLECTION', 'FABRIC_METRE_STEP', 'fabricColourDisplayName', 'fabricQuantityError', 'fabricSkuColour', 'toPlainParagraphs',
    `${strip(read('lib/product-variants.js'))};return { validSkus, variantUrl, orderProductSkus, merchantVariantAttributes, variantImage }`,
  )(fabric.FABRIC_COLLECTION, fabric.FABRIC_METRE_STEP, fabric.fabricColourDisplayName, fabric.fabricQuantityError, fabric.fabricSkuColour, () => [])

  const { splitProductChoices } = new Function(
    'orderProductSkus', 'validSkus', 'variantUrl',
    `${strip(read('lib/product-splits.js'))};return { splitProductChoices }`,
  )(variants.orderProductSkus, variants.validSkus, variants.variantUrl)

  const db = {
    from: () => ({
      select: () => ({
        eq: () => ({ eq: () => ({ eq: () => ({ in: () => ({ order: () => ({ order: async () => ({
          data: [{
            id: 'p1',
            slug: 'ivory-ribbon',
            images: ['/img.jpg'],
            attribute_config: [{ name: 'Width', options: ['10mm', '25mm'] }],
            product_skus: [
              { id: 'sku-expensive', price_gbp: 20, is_active: true, width_mm: 25, attributes: { Width: '25mm' } },
              { id: 'sku-cheap', price_gbp: 10, is_active: true, width_mm: 10, attributes: { Width: '10mm' } },
            ],
          }],
          error: null,
        }) }) }) }) }) }),
      }),
    }),
  }

  const choices = await splitProductChoices(db, { collection: 'fine-silk-ribbons', members: 'colours' }, { colours: { p1: 'Ivory' } }, {
    columns: 'id',
    failure: 'fail',
    choice: (_p, skus, name) => ({ name, firstInOrder: skus[0].id }),
  })
  assert.equal(choices[0].firstSkuId, 'sku-cheap')
  assert.equal(choices[0].firstInOrder, 'sku-cheap')
  assert.match(read('lib/fine-silk-ribbons.js'), /sku_code/)
  assert.match(read('lib/wooden-spools.js'), /sku_code/)
  assert.doesNotMatch(read('lib/fine-silk-ribbons.js'), /Object\.fromEntries/)
  assert.doesNotMatch(read('lib/wooden-spools.js'), /Object\.fromEntries/)
})

test('variantImage resolves normalized silk-fabric colour photos from legacy colour/attributes keys', () => {
  const { storefrontCopy } = require('../lib/storefront-copy.js')
  const fabric = new Function('storefrontCopy', `${strip(read('lib/fabric.js'))};return {
    FABRIC_COLLECTION, FABRIC_METRE_STEP, fabricColourDisplayName, fabricQuantityError, fabricSkuColour
  }`)(storefrontCopy)
  const { variantImage } = new Function(
    'FABRIC_COLLECTION', 'FABRIC_METRE_STEP', 'fabricColourDisplayName', 'fabricQuantityError', 'fabricSkuColour', 'toPlainParagraphs',
    `${strip(read('lib/product-variants.js'))};return { variantImage }`,
  )(fabric.FABRIC_COLLECTION, fabric.FABRIC_METRE_STEP, fabric.fabricColourDisplayName, fabric.fabricQuantityError, fabric.fabricSkuColour, () => [])

  const product = {
    collection: 'silk-fabric',
    images: ['https://onesilkribbon.com/fallback.jpg'],
    attribute_config: [{
      name: 'Colour',
      options: [
        { value: '37# Sage', image: 'https://onesilkribbon.com/sage.jpg' },
        { value: '12# Ivory', image: 'https://onesilkribbon.com/ivory.jpg' },
      ],
    }],
  }
  // Full-width hash NFKC normalization + Chinese attribute key fallback
  assert.equal(
    variantImage(product, { attributes: { 颜色: '37＃ sage ' }, colour: null, images: [] }),
    'https://onesilkribbon.com/sage.jpg',
  )
  // Legacy sku.colour fallback when attributes is empty
  assert.equal(
    variantImage(product, { attributes: {}, colour: '12# ivory', images: [] }),
    'https://onesilkribbon.com/ivory.jpg',
  )
  // Unknown colour still returns null when colour photos exist on silk-fabric
  assert.equal(
    variantImage(product, { attributes: { Colour: '99# Unknown' }, colour: '99# Unknown', images: [] }),
    null,
  )
})

test('buildDuplicateBody handles long slugs, long names, null descriptions, and legacy non-array fields', () => {
  const { buildDuplicateBody } = new Function('api', `${strip(read('admin/pages/products/product-duplicate.js'))};return { buildDuplicateBody }`)(async () => ({}))
  const longSlug = '10mm-vintage-crinkle-silk-ribbon-on-wooden-spool-100-pure-mulberry-silk'
  const longName = 'A'.repeat(210)
  const body = buildDuplicateBody(
    {
      id: '11111111-1111-4111-8111-111111111111',
      name: longName,
      slug: longSlug,
      description: null,
      collection: 'vintage-crinkle-silk-ribbons',
      specifications: { legacy: 'object' },
      attribute_config: null,
      images: null,
    },
    [{ attributes: null, colour: 'Ivory', price_gbp: 12, stock_qty: 5, is_active: true, images: null }],
    'abcd1234',
    '22222222-2222-4222-8222-222222222222',
  )
  assert.ok(body.product.slug.length <= 80, `slug too long: ${body.product.slug.length}`)
  assert.match(body.product.slug, /^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  assert.ok(body.product.slug.endsWith('-copy-abcd1234'))
  assert.ok(body.product.name.length <= 200)
  assert.equal(body.product.description, '')
  assert.deepEqual(body.product.specifications, [])
  assert.deepEqual(body.product.attribute_config, [])
  assert.deepEqual(body.product.images, [])
  assert.deepEqual(body.skus[0].attributes, {})
  assert.deepEqual(body.skus[0].images, [])
})

test('Resend webhook ignores transient soft bounces and suppresses permanent bounces', async () => {
  const crypto = require('node:crypto')
  const upserts = []
  const supabaseAdmin = {
    from(table) {
      return {
        upsert: async row => { upserts.push({ table, row }); return { error: null } },
        update: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }),
      }
    },
  }
  const secretRaw = crypto.randomBytes(24).toString('base64')
  const { POST } = new Function(
    'createHmac', 'timingSafeEqual', 'supabaseAdmin', 'process',
    `${strip(read('app/api/resend/webhook/route.js'))};return { POST }`,
  )(crypto.createHmac, crypto.timingSafeEqual, supabaseAdmin, { env: { RESEND_WEBHOOK_SECRET: `whsec_${secretRaw}` } })

  const sign = (id, payload) => {
    const ts = String(Math.floor(Date.now() / 1000))
    const raw = JSON.stringify(payload)
    const sig = crypto.createHmac('sha256', Buffer.from(secretRaw, 'base64'))
      .update(`${id}.${ts}.${raw}`).digest('base64')
    return {
      headers: new Headers({ 'svix-id': id, 'svix-timestamp': ts, 'svix-signature': `v1,${sig}` }),
      text: async () => raw,
    }
  }

  const transientRes = await POST(sign('msg_1', {
    type: 'email.bounced',
    data: { to: ['temp@example.com'], bounce: { type: 'Transient' } },
  }))
  assert.equal(transientRes.status, 200)
  assert.equal(upserts.length, 0)

  const permanentRes = await POST(sign('msg_2', {
    type: 'email.bounced',
    data: { to: ['hard@example.com'], bounce: { type: 'Permanent' } },
  }))
  assert.equal(permanentRes.status, 200)
  assert.equal(upserts.length, 1)
  assert.equal(upserts[0].row.email, 'hard@example.com')
})

test('contact route enforces chunked byte cap, returns 400 on malformed/null JSON, and skips autoreply when suppressed', async () => {
  const crypto = require('node:crypto')
  const sent = []
  const supabaseAdmin = {
    rpc: async () => ({ data: { allowed: true, buckets: [] }, error: null }),
    from(table) {
      if (table === 'email_suppressions') {
        return {
          select: () => ({
            eq: (_col, val) => ({
              maybeSingle: async () => ({
                data: val === 'bounced@example.com' ? { email: val } : null,
                error: null,
              }),
            }),
          }),
        }
      }
      return { insert: async () => ({ error: null }) }
    },
  }
  const { POST } = new Function(
    'createHmac', 'sharedClientIpKey', 'supabaseAdmin', 'escapeHtml', 'sendEmail',
    `${strip(read('app/api/contact/route.js'))};return { POST }`,
  )(crypto.createHmac, () => '1.2.3.4', supabaseAdmin, s => String(s), async msg => { sent.push(msg) })

  // Oversized chunked request without Content-Length header
  const bigRes = await POST({
    headers: new Headers(),
    text: async () => JSON.stringify({ name: 'A', email: 'a@b.co', message: 'x'.repeat(70000) }),
  })
  assert.equal(bigRes.status, 413)

  // Malformed JSON -> 400 (not 500)
  const badJson = await POST({ headers: new Headers(), text: async () => '{bad' })
  assert.equal(badJson.status, 400)

  // Null JSON -> 400 (not 500)
  const nullJson = await POST({ headers: new Headers(), text: async () => 'null' })
  assert.equal(nullJson.status, 400)

  // Suppressed email -> sends owner enquiry, skips customer autoreply
  const supRes = await POST({
    headers: new Headers(),
    text: async () => JSON.stringify({ name: 'Jane', email: 'bounced@example.com', message: 'Hello' }),
  })
  assert.equal(supRes.status, 200)
  assert.deepEqual(sent.map(m => m.kind), ['contact'])
})

test('ProductStockEditor and products API treat < 1 m silk-fabric SKUs as sold out even when threshold is 0', () => {
  const stockEditor = read('admin/pages/products/ProductStockEditor.jsx')
  assert.match(stockEditor, /const soldOut = fabric \? qty < 1 : qty <= 0/)
  const productsApi = read('admin/api/products.js')
  assert.match(productsApi, /fabric && \(status === 'out' \|\| \(status === 'warning' && threshold < 1\)\)/)
  assert.match(productsApi, /filters\.status === 'warning' && filters\.threshold < 1/)
})

test('Round 3 SQL migration and manifest cleanup are consistent and secure', () => {
  const sql = read('supabase/migrations/2027-01-01-audit-round3-fixes.sql')
  const manifest = read('supabase/migrations/MANIFEST.md')
  assert.match(manifest, /2027-01-01-audit-round3-fixes\.sql/)
  assert.match(sql, /pg_trigger_depth\(\) > 1/)
  assert.match(sql, /'\{"revision":' \|\| to_jsonb\(gen_random_uuid\(\)::text\)::text/)
  assert.match(sql, /revoke all on function public\.admin_bump_profit_revision_from_sku_costs\(\) from public, anon, authenticated;/)
  assert.match(sql, /revoke all on function public\.admin_dashboard\(\) from public, anon, authenticated;/)
  assert.match(sql, /revoke all on function public\.admin_paid_dashboard\(\) from public, anon, authenticated;/)
  assert.match(sql, /create extension if not exists pg_trgm;/)
  assert.match(sql, /p\.collection = 'silk-fabric' and coalesce\(s\.stock_qty, 0\) < 1/)
  assert.doesNotMatch(read('lib/display-image-manifest.json'), /127\.0\.0\.1|localhost/)
})

test('newOrderNumber generates OSR-YYYYMMDD-XXXXXX with 6 unambiguous random characters', () => {
  const crypto = require('node:crypto')
  const { newOrderNumber } = new Function(
    'formatCheckoutPhone', 'randomInt', 'supabaseAdmin', 'sendOrderConfirmation', 'sendOwnerNotification', 'orderMailDetails',
    `${strip(read('lib/payment-orders.js'))};return { newOrderNumber }`,
  )(() => null, crypto.randomInt, {}, async () => {}, async () => {}, () => ({}))

  const fixed = new Date('2027-01-02T08:00:00Z')
  const seen = new Set()
  for (let i = 0; i < 30; i++) {
    const num = newOrderNumber(fixed)
    assert.match(num, /^OSR-20270102-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/)
    assert.equal(num.length, 19)
    assert.doesNotMatch(num.slice(-6), /[0O1IL]/)
    seen.add(num)
  }
  assert.equal(seen.size, 30)
})
