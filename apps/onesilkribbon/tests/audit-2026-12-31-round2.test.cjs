const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { PGlite } = require('@electric-sql/pglite')
const { NextRequest, NextResponse } = require('next/server')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const compile = (source, bindings, names) => new Function(
  ...Object.keys(bindings),
  source.replace(/^import .*$/gm, '').replace(/^export /gm, '') + `;return {${names}}`
)(...Object.values(bindings))

test('SQL migration round 2: GDPR review anonymization, refund_state_mismatches settlement currency, capturing close guard, and case-insensitive abandoned exclusions', async () => {
  const db = new PGlite()
  try {
    await db.exec('create role anon; create role authenticated; create role service_role;')
    await db.exec(`
      create table orders (
        id uuid primary key default gen_random_uuid(),
        order_number text unique not null,
        customer_email text,
        status text not null default 'pending',
        payment_method text not null default 'stripe',
        total_gbp numeric(10,2) not null default 20.00,
        settlement_currency text default 'GBP',
        settlement_total numeric(12,2),
        paid_at timestamptz,
        abandoned_reminder_sent_at timestamptz,
        refund_reason text,
        cancel_reason text,
        cancelled_at timestamptz,
        created_at timestamptz not null default now()
      );
      create table payment_receipts (provider text not null, payment_id text not null, order_number text not null, primary key (provider, payment_id));
      create table payment_refunds (provider text not null, refund_id text not null, order_number text not null, amount_pence bigint not null, primary key (provider, refund_id));
      create table checkout_reservations (order_number text primary key, state text not null);
      create table subscription_email_attempts (email text);
      create table product_reviews (
        id uuid primary key default gen_random_uuid(),
        author_name text,
        author_email text,
        author_location text,
        order_number text
      );
      create function order_effective_refund_pence(p_provider text, p_order_number text) returns bigint language sql as $$ select 10000::bigint $$;
      create function order_has_full_refund(p_provider text, p_order_number text, p_total numeric) returns boolean language sql as $$ select false $$;
      create function release_checkout_reservation(p_order_number text, p_reason text) returns jsonb language sql as $$ select '{}'::jsonb $$;
      create function admin_erase_customer_data(p_email text, p_account_ids uuid[], p_order_numbers text[])
      returns jsonb language plpgsql security definer set search_path = public as $$
      declare
        v_email text := lower(btrim(coalesce(p_email, '')));
        v_numbers text[] := coalesce(p_order_numbers, '{}'::text[]);
      begin
        delete from subscription_email_attempts where lower(email) = v_email;
        return jsonb_build_object('ok', true);
      end $$;
    `)
    await db.exec(read('supabase/migrations/2026-12-31-audit-round2-fixes.sql'))

    // 1. GDPR erasure anonymizes product_reviews by email OR order_number
    await db.exec(`
      insert into product_reviews (author_name, author_email, author_location, order_number) values
        ('Alice', 'Alice@Example.com', 'London', 'OSR-ERASE-1'),
        ('Alice Friend', null, 'Bath', 'OSR-ERASE-2'),
        ('Bob', 'bob@example.com', 'York', 'OSR-KEEP-1');
    `)
    await db.query("select admin_erase_customer_data('alice@example.com', '{}'::uuid[], array['OSR-ERASE-1','OSR-ERASE-2'])")
    const { rows: revRows } = await db.query('select author_name, author_email, author_location, order_number from product_reviews order by author_name')
    assert.deepEqual(revRows, [
      { author_name: 'Anonymous', author_email: null, author_location: null, order_number: null },
      { author_name: 'Anonymous', author_email: null, author_location: null, order_number: null },
      { author_name: 'Bob', author_email: 'bob@example.com', author_location: 'York', order_number: 'OSR-KEEP-1' },
    ])

    // 2. refund_state_mismatches returns settlement_currency & settlement_total
    await db.exec(`
      insert into orders (order_number, customer_email, status, payment_method, total_gbp, settlement_currency, settlement_total, refund_reason)
      values ('OSR-JPY-1', 'jp@example.com', 'refunded', 'stripe', 75.00, 'JPY', 15000, 'Partial');
      insert into payment_refunds (provider, refund_id, order_number, amount_pence)
      values ('stripe', 're_jpy', 'OSR-JPY-1', 10000);
    `)
    const { rows: mismatches } = await db.query('select * from refund_state_mismatches()')
    assert.equal(mismatches.length, 1)
    assert.equal(mismatches[0].settlement_currency, 'JPY')
    assert.equal(Number(mismatches[0].settlement_total), 15000)

    // 3. close_unpaid_order rejects 'capturing' reservation
    await db.exec(`
      insert into orders (order_number, customer_email, status, payment_method)
      values ('OSR-CAP-1', 'cap@example.com', 'pending', 'paypal');
      insert into checkout_reservations (order_number, state) values ('OSR-CAP-1', 'capturing');
    `)
    await assert.rejects(
      db.query("select close_unpaid_order('OSR-CAP-1', 'stale')"),
      /capture_in_progress/,
    )

    // 4. abandoned_checkout_exclusions matches case-insensitively
    await db.exec(`
      insert into orders (order_number, customer_email, status, paid_at)
      values ('OSR-PAID-CASE', 'Alice@Example.COM', 'paid', now());
      insert into orders (order_number, customer_email, status, abandoned_reminder_sent_at)
      values ('OSR-REM-CASE', 'CAROL@Example.com', 'cancelled', now());
    `)
    const { rows: [excl] } = await db.query(
      "select abandoned_checkout_exclusions(array['alice@example.com','carol@example.com'], now() - interval '48 hours', now() - interval '72 hours') as data"
    )
    assert.equal(excl.data.paidOrders.length, 1)
    assert.equal(excl.data.paidOrders[0].customer_email, 'Alice@Example.COM')
    assert.equal(excl.data.recentRemindedOrders.length, 1)
    assert.equal(excl.data.recentRemindedOrders[0].customer_email, 'CAROL@Example.com')

    // 5. All functions revoked from anon/authenticated
    for (const sig of [
      'refund_state_mismatches()',
      'close_unpaid_order(text,text)',
      'abandoned_checkout_exclusions(text[],timestamp with time zone,timestamp with time zone)',
    ]) {
      assert.equal((await db.query("select has_function_privilege('anon', $1, 'EXECUTE') as ok", [sig])).rows[0].ok, false, sig)
      assert.equal((await db.query("select has_function_privilege('authenticated', $1, 'EXECUTE') as ok", [sig])).rows[0].ok, false, sig)
    }
  } finally {
    await db.close()
  }
})

test('abandoned checkout excludes manually cancelled orders while keeping naturally expired ones', () => {
  const { isEligibleAbandonedStatus } = compile(read('lib/abandoned-checkout.js'), {
    supabaseAdmin: {}, sendAbandonedCheckoutEmail: async () => {}, normalizeEmail: v => String(v || '').toLowerCase(),
    prepareUnsubscribeLinks: async () => ({}),
  }, 'isEligibleAbandonedStatus')

  assert.equal(isEligibleAbandonedStatus({ status: 'pending', cancel_reason: null }), true)
  assert.equal(isEligibleAbandonedStatus({ status: 'cancelled', cancel_reason: 'Stripe 付款会话已过期' }), true)
  assert.equal(isEligibleAbandonedStatus({ status: 'cancelled', cancel_reason: 'PayPal 付款等待已过期' }), true)
  assert.equal(isEligibleAbandonedStatus({ status: 'cancelled', cancel_reason: '顾客要求取消' }), false)
  assert.equal(isEligibleAbandonedStatus({ status: 'cancelled', cancel_reason: '后台手动取消' }), false)
})

test('fabricSpecRows reads camelCase careInstructions from slimFabricProduct', async () => {
  const fabric = await import(`file:///${path.join(root, 'lib/fabric.js').replace(/\\/g, '/')}`)
  const rows = fabric.fabricSpecRows({ careInstructions: 'Dry clean only for stretch silk' }, { type: 'Silk Satin' })
  assert.ok(rows.some(([label, val]) => label === 'Care' && val === 'Dry clean only for stretch silk'))
})

test('classifyImageSource normalizes VPS loopback storage URLs and backfill script uses publicMediaUrl', async () => {
  const { classifyImageSource } = await import(`file:///${path.join(root, 'scripts/display-image-sources.mjs').replace(/\\/g, '/')}`)
  const result = classifyImageSource('http://127.0.0.1:8100/storage/v1/object/public/media/products/silk.jpg', {
    host: 'http://127.0.0.1:8100',
    buckets: new Set(['media']),
    externalHosts: new Set(),
  })
  assert.equal(result.key, '/storage/v1/object/public/media/products/silk.jpg')
  assert.match(read('scripts/backfill-display-images.mjs'), /publicMediaUrl\(objectBase\)/)
})

test('admin format helpers distinguish PayPal zero-decimal TWD from Stripe 1/100 TWD', async () => {
  const format = await import(`file:///${path.join(root, 'admin/lib/format.js').replace(/\\/g, '/')}`)
  assert.match(format.minorCurrencyMoney(1500, 'TWD', 'paypal'), /1,500(?!\.)/)
  assert.match(format.minorCurrencyMoney(150000, 'TWD', 'stripe'), /1,500\.00/)
})

test('proxy rejects unsolicited Next-Action probes with 400 without forwarding', () => {
  let middlewareCalls = 0
  const { proxy } = compile(read('proxy.js'), {
    NextResponse,
    adminMiddleware: () => { middlewareCalls++; return NextResponse.next() },
    localeFromPathname: () => '',
    createCspNonce: () => 'nonce',
    buildCspRequestHeaders: () => new Headers(),
    cspHeaderName: () => 'Content-Security-Policy-Report-Only',
    buildBaselineContentSecurityPolicy: () => '',
    shouldEmitNonceCspReportOnly: () => false,
    publicOrigin: () => 'https://onesilkribbon.com',
  }, 'proxy')

  const res = proxy(new NextRequest('https://onesilkribbon.com/', {
    method: 'POST',
    headers: { 'next-action': 'af95c9f4930c4035' },
  }))
  assert.equal(res.status, 400)
  assert.equal(middlewareCalls, 0)
})

test('static invariants for LCP ID check, WelcomePopup cleanup, FreeShippingProgress, /order-confirmed i18n, avatars, confirm receipt, ship erased guard, enquiry replies, markets/settings normalization, and reviews pager', () => {
  assert.match(read('components/fabric/FabricTypePageView.jsx'), /product\.id === page\.featured\.id/)
  assert.match(read('components/fabric/FabricTypePageView.jsx'), /translateSpecValue\(t, value\)/)
  assert.match(read('components/WelcomePopup.jsx'), /cleanPopupUrl\(\{ promo: Boolean\(promo\), verified: true \}\)/)
  assert.match(read('components/ProductPurchaseExtras.jsx'), /projectedSettlement\.amountToFreeShippingMinor/)
  assert.match(read('components/Language.jsx'), /contentPath === '\/order-confirmed'/)
  assert.match(read('components/Navbar.jsx'), /referrerPolicy="no-referrer"/)
  assert.match(read('components/Navbar.jsx'), /onBlur=\{handleAccountBlur\}/)
  assert.match(read('app/account/profile/page.jsx'), /referrerPolicy="no-referrer"/)
  assert.match(read('app/account/orders/[id]/page.jsx'), /accountRequest\('\/api\/user\/orders'/)
  assert.match(read('app/api/user/orders/route.js'), /const \{ error: eventError \} = await supabaseAdmin\.from\('tracking_events'\)\.insert/)
  assert.match(read('app/api/admin/ship/route.js'), /deleted-customer@invalid/)
  assert.match(read('admin/pages/marketing/ComposeTab.jsx'), /replyToEnquiry: !orderNumber && replyToEnquiry/)
  assert.match(read('admin/pages/customers/CustomersPage.jsx'), /&enquiry=1/)
  assert.match(read('admin/pages/MarketsPage.jsx'), /validRateValue = value => \/\^\\d\{1,5\}/)
  assert.match(read('admin/pages/ReviewsPage.jsx'), /<Pager /)
  assert.match(read('components/fabric/FabricProductClient.jsx'), /useBodyScrollLock\(lightboxVisible\)/)
  assert.match(read('components/fabric/FabricProductClient.jsx'), /loopTabFocus\(/)
  assert.match(read('lib/localized-seo.js'), /t: \(source, values\) => translate\(allWords, source, values\)/)
})
