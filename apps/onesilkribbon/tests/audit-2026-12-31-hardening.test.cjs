const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { PGlite } = require('@electric-sql/pglite')
const { loadPaymentModule } = require('./helpers/load-payment-module.cjs')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const compile = (source, bindings, names) => new Function(
  ...Object.keys(bindings),
  source.replace(/^import .*$/gm, '').replace(/^export /gm, '') + `;return {${names}}`
)(...Object.values(bindings))

test('TWD settlement is provider-aware (PayPal integer vs Stripe 1/100) and KRW enforces Stripe minimum charge', async () => {
  const markets = await import(`file:///${path.join(root, 'lib/markets.js').replace(/\\/g, '/')}`)
  assert.equal(markets.currencyMinorUnits('TWD', 'stripe'), 2)
  assert.equal(markets.currencyMinorUnits('TWD', 'paypal'), 0)
  assert.equal(markets.currencyScale('TWD', 'stripe'), 100)
  assert.equal(markets.currencyScale('TWD', 'paypal'), 1)

  const ppTwd = markets.calculateSettlementTotals({
    linePenceList: [1000, 1500],
    subtotalGbp: 25,
    discountGbp: 0,
    shippingSettings: { shippingRate: '5.90', freeShippingEnabled: true, freeShippingThreshold: '49.00' },
    currency: 'TWD',
    rate: 40.25,
    provider: 'paypal',
  })
  assert.equal(ppTwd.minorUnits, 0)
  assert.equal(ppTwd.subtotalMinor, ppTwd.lineSettlementMinors.reduce((a, b) => a + b, 0))
  assert.equal(Number(ppTwd.settlementSubtotal) + Number(ppTwd.settlementShipping) - Number(ppTwd.settlementDiscount), Number(ppTwd.settlementTotal))
  assert.equal(ppTwd.totalMinor, Number(ppTwd.settlementTotal))

  // KRW with 100% coupon must clamp discount so net stays >= £0.50 equivalent (~900 KRW), not 50 KRW
  const stripeKrw = markets.calculateSettlementTotals({
    linePenceList: [1000],
    subtotalGbp: 10,
    discountGbp: 10,
    shippingSettings: { shippingRate: '0', freeShippingEnabled: true, freeShippingThreshold: '0' },
    currency: 'KRW',
    rate: 1800,
    provider: 'stripe',
  })
  assert.ok(stripeKrw.totalMinor >= 900, `expected KRW min charge >= 900, got ${stripeKrw.totalMinor}`)
})

test('Stripe TWD dispute alert divides by 100 while PayPal TWD stays zero-decimal', async () => {
  const sent = []
  const { sendDisputeAlert } = compile(read('lib/payment-disputes.js').replace(/^export \{.*$/gm, ''), {
    sendEmail: async payload => { sent.push(payload) },
    escapeHtml: v => String(v ?? ''),
    OWNER_EMAIL: 'owner@onesilkribbon.com',
    isResolvedDispute: () => false,
    supabaseAdmin: {},
  }, 'sendDisputeAlert')

  await sendDisputeAlert({ provider: 'stripe', disputeId: 'dp_twd', orderNumber: 'OSR-TWD-1', currency: 'TWD', amountPence: 63690 })
  await sendDisputeAlert({ provider: 'paypal', disputeId: 'pp_twd', orderNumber: 'OSR-TWD-2', currency: 'TWD', amountPence: 637 })
  assert.match(sent[0].html, /TWD 636\.90/)
  assert.match(sent[1].html, /TWD 637(?!\.)/)
})

test('abandoned checkout compares paid_at (not only created_at) and fails closed on exclusion errors', async () => {
  const mod = compile(read('lib/abandoned-checkout.js'), {
    supabaseAdmin: {
      from(table) {
        const q = {
          select: () => q,
          in: () => q,
          is: () => q,
          not: () => q,
          gte: () => q,
          lte: () => q,
          eq: () => q,
          order: () => q,
          limit: () => q,
          then(resolve) {
            if (table === 'subscribers') {
              return resolve({ data: null, error: { message: 'db timeout', code: '57014' } })
            }
            if (table === 'orders') {
              return resolve({
                data: [{
                  id: 'o-1', order_number: 'OSR-1', customer_email: 'buyer@example.com',
                  status: 'pending',
                  created_at: new Date(Date.now() - 4 * 3600000).toISOString(),
                }],
                error: null,
              })
            }
            return resolve({ data: [], error: null })
          },
        }
        return q
      },
    },
    sendAbandonedCheckoutEmail: async () => {},
    normalizeEmail: v => String(v || '').trim().toLowerCase(),
    prepareUnsubscribeLinks: async () => ({ pageUrl: '', headers: {} }),
  }, 'filterEligibleAbandonedOrders, findEligibleAbandonedCheckouts')

  // Checkout A created 10:00 -> Checkout B created 10:05 -> Checkout A paid 10:10
  const eligible = mod.filterEligibleAbandonedOrders({
    pendingOrders: [{ id: 'b', customer_email: 'a@example.com', created_at: '2026-12-30T10:05:00Z' }],
    paidOrders: [{ customer_email: 'a@example.com', created_at: '2026-12-30T10:00:00Z', paid_at: '2026-12-30T10:10:00Z' }],
  })
  assert.deepEqual(eligible, [], 'customer who paid an earlier checkout after abandoning a later one must be excluded')

  // Fail closed when subscribers query errors
  await assert.rejects(mod.findEligibleAbandonedCheckouts(), err => err?.message === 'db timeout')
})

test('PayPal webhook rejects untrusted cert URLs and stale timestamps before fetching OAuth tokens', async () => {
  let tokenCalls = 0
  const POST = loadPaymentModule('app/api/paypal/webhook/route.js', {
    supabaseAdmin: {},
    createHmac: require('node:crypto').createHmac,
    errorResponse: (err, opts) => Response.json({ error: err.message }, { status: opts.status }),
    recoverPayPal: async () => {},
    PAYPAL_BASE: 'https://api-m.sandbox.paypal.com',
    getPayPalToken: async () => { tokenCalls++; return 'tok' },
    recordExternalRefund: async () => {},
    mapPayPalDispute: () => ({}),
    recordAndNotifyDispute: async () => {},
    sharedClientIpKey: () => '203.0.113.1',
    process: { env: { PAYPAL_WEBHOOK_ID: 'wh_1' } },
  }, 'POST')

  const badCert = await POST(new Request('https://onesilkribbon.com/api/paypal/webhook', {
    method: 'POST',
    headers: {
      'paypal-auth-algo': 'SHA256withRSA',
      'paypal-cert-url': 'https://evil.example/cert.pem',
      'paypal-transmission-id': 'id-1',
      'paypal-transmission-sig': 'sig-1',
      'paypal-transmission-time': new Date().toISOString(),
    },
    body: '{}',
  }))
  assert.equal(badCert.status, 400)

  const stale = await POST(new Request('https://onesilkribbon.com/api/paypal/webhook', {
    method: 'POST',
    headers: {
      'paypal-auth-algo': 'SHA256withRSA',
      'paypal-cert-url': 'https://api.paypal.com/v1/notifications/certs/CERT-1',
      'paypal-transmission-id': 'id-2',
      'paypal-transmission-sig': 'sig-2',
      'paypal-transmission-time': '2020-01-01T00:00:00Z',
    },
    body: '{}',
  }))
  assert.equal(stale.status, 400)
  assert.equal(tokenCalls, 0, 'invalid webhook headers must never trigger outbound PayPal OAuth calls')
})

test('csvField neutralizes formula payloads preceded by control chars or spaces', () => {
  const { csvField } = compile(read('admin/lib/format.js'), {}, 'csvField')
  assert.equal(csvField('\n=HYPERLINK("http://evil")'), '"\' =HYPERLINK(""http://evil"")"')
  assert.equal(csvField('\u0000+1+1'), "' +1+1")
  assert.equal(csvField('  =SUM(A1:A2)'), "'  =SUM(A1:A2)")
  assert.equal(csvField('Plain Ribbon'), 'Plain Ribbon')
})

test('static invariants for tracking import, markets revalidation, review revalidation, CartDrawer VAT translations, and MarketSelector fallback', () => {
  assert.match(read('app/api/tracking/route.js'), /from '@osr\/core\/lib\/get-auth-user'/)
  assert.match(read('app/api/admin/markets/route.js'), /revalidateSettings\(\)/)
  assert.match(read('app/api/admin/reviews/route.js'), /revalidateProductDetails\(\)/)
  assert.doesNotMatch(read('app/api/admin/reviews/route.js'), /revalidateTag\(.*'max'\)/)
  assert.match(read('admin/pages/content/JournalEditor.jsx'), /const formKey = `\$\{post === 'new' \? 'new' : post\.id\}:\$\{version\}`/)
  assert.match(read('admin/api/audit-log.js'), /cleanSearch\(q\)/)
  assert.match(read('admin/api/subscribers.js'), /escapeLike\(search\)/)
  assert.match(read('next.config.js'), /\/api\/auth\/callback/)
  assert.match(read('next.config.js'), /\/api\/admin\/:path\*/)

  const catalog = read('lib/translation-catalog.js')
  const chrome = read('lib/chrome-translations.js')
  for (const s of [
    'UK VAT included',
    'UK VAT included · Charged in {currency}',
    'Local import duties or VAT may apply on delivery',
    'Charged in {currency} · Local import duties or VAT may apply on delivery',
  ]) {
    assert.ok(catalog.includes(`"${s}"`), `translation-catalog missing: ${s}`)
    assert.ok(chrome.includes(`'${s}'`), `chrome-translations missing: ${s}`)
  }

  // MarketSelector renders submit button in both data and !data branches
  const marketJsx = read('components/Market.jsx')
  assert.equal((marketJsx.match(/<button type="submit"/g) || []).length, 2)
})

test('SQL migration: reset_paypal_capture_reservation, begin_order_refund fallback, complete_payment_checkout receipt guard, and admin_media_usage review photos', async () => {
  const db = new PGlite()
  try {
    await db.exec('create role anon; create role authenticated; create role service_role;')
    await db.exec(`
      create table orders (
        id uuid primary key default gen_random_uuid(),
        order_number text unique not null,
        status text not null default 'pending',
        payment_method text not null default 'stripe',
        payment_intent_id text,
        total_gbp numeric(10,2) not null default 20.00,
        settlement_currency text default 'GBP',
        settlement_amount_minor bigint,
        paid_at timestamptz,
        refund_reason text,
        cancel_reason text,
        cancelled_at timestamptz
      );
      create table paypal_sessions (order_number text primary key, paypal_order_id text unique not null);
      create table checkout_reservations (order_number text primary key, state text not null, coupon_code text, released_at timestamptz);
      create table checkout_stock_reservations (order_number text not null, sku_id uuid not null, quantity numeric not null);
      create table payment_receipts (provider text not null, payment_id text not null, order_number text not null, amount_pence bigint not null, currency text not null, processed_at timestamptz, primary key (provider, payment_id));
      create table payment_checkouts (order_number text primary key, snapshot jsonb, completed_at timestamptz);
      create table payment_refunds (provider text not null, refund_id text not null, order_number text not null, amount_pence bigint not null, currency text not null, full_refund boolean default false, processed_at timestamptz, primary key (provider, refund_id));
      create table refund_requests (order_id uuid primary key, manual boolean not null, restock boolean not null, reason text, provider_id text, provider_status text, completed_at timestamptz);
      create table products (id uuid primary key default gen_random_uuid(), name text, images jsonb default '[]'::jsonb, attribute_config jsonb, specifications jsonb);
      create table product_skus (id uuid primary key default gen_random_uuid(), product_id uuid, images jsonb default '[]'::jsonb, stock_qty numeric default 10);
      create table site_images (key text primary key, url text);
      create table journal_posts (id uuid primary key default gen_random_uuid(), title text, cover_image text, sections jsonb);
      create table product_reviews (id uuid primary key default gen_random_uuid(), photos jsonb default '[]'::jsonb);
      create table coupons (code text primary key);
      create table order_items (id uuid primary key default gen_random_uuid(), order_id uuid, sku_id uuid, quantity numeric);
      create function order_has_full_refund(text, text, numeric) returns boolean language sql as $$ select true $$;
      create function complete_payment_checkout_v1(text, text) returns jsonb language sql as $$ select '{}'::jsonb $$;
    `)
    await db.exec(read('supabase/migrations/2026-12-31-audit-hardening-fixes.sql'))

    // 1. reset_paypal_capture_reservation resets capturing -> active when no receipt exists
    await db.exec(`
      insert into orders (order_number, status, payment_method) values ('OSR-PP-1', 'pending', 'paypal');
      insert into paypal_sessions (order_number, paypal_order_id) values ('OSR-PP-1', 'PP-ORD-1');
      insert into checkout_reservations (order_number, state) values ('OSR-PP-1', 'capturing');
    `)
    const resetRes = await db.query("select reset_paypal_capture_reservation('PP-ORD-1') as ok")
    assert.equal(resetRes.rows[0].ok, true)
    assert.equal((await db.query("select state from checkout_reservations where order_number='OSR-PP-1'")).rows[0].state, 'active')

    // 2. begin_order_refund allows manual=false -> manual=true when provider_id IS NULL and completed_at IS NULL
    const { rows: [paidOrder] } = await db.query("insert into orders (order_number, status, payment_method) values ('OSR-REF-1', 'paid', 'stripe') returning id")
    await db.query("select begin_order_refund($1, false, true, 'auto')", [paidOrder.id])
    const { rows: [fallback] } = await db.query("select begin_order_refund($1, true, false, 'manual fallback') as req", [paidOrder.id])
    assert.equal(fallback.req.manual, true)
    assert.equal(fallback.req.restock, false)

    // 3. complete_payment_checkout rejects mismatched currency/amount BEFORE full-refund branch
    await db.exec(`
      insert into orders (order_number, status, payment_method, total_gbp, settlement_currency, settlement_amount_minor)
      values ('OSR-MISMATCH', 'pending', 'stripe', 20.00, 'GBP', 2000);
      insert into payment_receipts (provider, payment_id, order_number, amount_pence, currency)
      values ('stripe', 'pi_bad', 'OSR-MISMATCH', 100, 'USD');
    `)
    await assert.rejects(
      db.query("select complete_payment_checkout('stripe', 'pi_bad')"),
      /Payment receipt does not match order/,
    )

    // 4. admin_media_usage detects URLs referenced in product_reviews.photos
    const reviewImg = 'https://onesilkribbon.com/storage/v1/object/public/media/reviews/r1.jpg'
    await db.query("insert into product_reviews (photos) values ($1::jsonb)", [JSON.stringify([reviewImg])])
    const { rows: [usage] } = await db.query('select admin_media_usage($1) as labels', [reviewImg])
    assert.deepEqual(usage.labels, ['商品评价'])

    // 5. All new/updated functions are revoked from anon/authenticated
    for (const sig of [
      'reset_paypal_capture_reservation(text)',
      'begin_order_refund(uuid,boolean,boolean,text)',
      'complete_payment_checkout(text,text)',
      'admin_media_usage(text)',
    ]) {
      assert.equal((await db.query("select has_function_privilege('anon', $1, 'EXECUTE') as ok", [sig])).rows[0].ok, false, sig)
      assert.equal((await db.query("select has_function_privilege('authenticated', $1, 'EXECUTE') as ok", [sig])).rows[0].ok, false, sig)
    }
  } finally {
    await db.close()
  }
})
