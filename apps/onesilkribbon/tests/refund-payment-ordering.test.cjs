const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { PGlite } = require('@electric-sql/pglite')
const fs = require('node:fs')
const path = require('node:path')

let db
const product = '50000000-0000-4000-8000-000000000001'
const sku = '50000000-0000-4000-8000-000000000002'
const item = { skuId: sku, productId: product, name: 'Silk', skuDesc: '7mm', qty: 2, price: 10 }
const order = (number, paymentMethod = 'stripe') => ({
  order_number: number, customer_email: 'refund@example.com',
  subtotal_gbp: '20', shipping_gbp: '0', discount_gbp: '0', total_gbp: '20',
  shipping_name: 'Refund Customer', shipping_line1: '1 Street', shipping_city: 'London',
  shipping_postcode: 'A1 1AA', shipping_country: 'GB', payment_method: paymentMethod,
})
const prepare = (number, paymentMethod = 'stripe') => db.query(
  'select prepare_payment_checkout($1::jsonb,$2::jsonb)',
  [JSON.stringify(order(number, paymentMethod)), JSON.stringify([item])],
)
const receipt = (number, id, amount = 2000, provider = 'stripe') => db.query(
  "insert into payment_receipts(provider,payment_id,order_number,amount_pence,currency,evidence) values($1,$2,$3,$4,'GBP','{}')",
  [provider, id, number, amount],
)
const refund = (provider, refundId, number, paymentId, amount, full = false) => db.query(
  "select record_external_refund($1,$2,$3,$4,$5,'GBP',$6) result",
  [provider, refundId, number, paymentId, amount, full],
)
const complete = (number, id, provider = 'stripe') => db.query(
  "select complete_payment_checkout($1,$2) result", [provider, id],
)
const stock = async () => (await db.query('select stock_qty from product_skus where id=$1', [sku])).rows[0].stock_qty
const status = async number => (await db.query('select status,refund_reason from orders where order_number=$1', [number])).rows[0]
const rows = async sql => (await db.query(sql)).rows

before(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table products(id uuid primary key, name text, is_active boolean);
    create table product_skus(id uuid primary key, product_id uuid, stock_qty int, price_gbp numeric, is_active boolean);
    create table orders(id uuid primary key default gen_random_uuid(), order_number text unique,
      customer_email text not null, user_id uuid, status text, subtotal_gbp numeric, vat_amount_gbp numeric,
      shipping_gbp numeric, discount_gbp numeric, total_gbp numeric, shipping_name text not null,
      shipping_line1 text not null, shipping_line2 text, shipping_city text, shipping_postcode text,
      shipping_country text, phone text, payment_method text, payment_intent_id text, paid_at timestamptz,
      cancel_reason text, cancelled_at timestamptz, refund_reason text, created_at timestamptz default now());
    create table order_items(id uuid primary key default gen_random_uuid(), order_id uuid references orders(id) on delete cascade,
      product_id uuid references products(id), sku_id uuid references product_skus(id), product_name text not null,
      sku_description text, quantity int, unit_price_gbp numeric, line_total_gbp numeric);
    create table coupons(code text primary key, description text, discount_type text, discount_value numeric,
      min_order_gbp numeric, max_uses int, uses_count int, active boolean, expires_at timestamptz);
    create table subscribers(id uuid primary key default gen_random_uuid(), email text unique, verify_token text unique,
      verified boolean default false, token_expires_at timestamptz, status text, coupon_code text, source text, subscribed_at timestamptz);
    create table customers(email text primary key);
    create table newsletter_subscribers(id uuid primary key default gen_random_uuid(), email text);
    create table paypal_sessions(id uuid primary key default gen_random_uuid(), order_number text, paypal_order_id text);
    insert into products values('${product}','Silk',true);
    insert into product_skus values('${sku}','${product}',100,10,true);
  `)
  for (const name of [
    '2026-10-14-payment-reliability.sql',
    '2026-10-14-inventory-coupons.sql',
    '2026-11-07-payment-refunds.sql',
    '2026-11-20-payment-recovery-fixes.sql',
    '2026-11-21-checkout-requests.sql',
    '2026-11-30-payment-refund-ordering.sql',
    '2026-12-01-refund-evidence-dedup.sql',
    '2026-12-01-refund-zero-total-guard.sql',
  ]) {
    await db.exec(fs.readFileSync(path.join(__dirname, '..', 'supabase', 'migrations', name), 'utf8'))
  }
})

after(async () => { await db?.close() })

test('a full refund confirmed before payment completion never becomes fulfillable', async () => {
  const initial = await stock()
  await prepare('refund-first')
  await receipt('refund-first', 'pi_refund_first')
  const recorded = (await refund('stripe', 're_refund_first', 'refund-first', 'pi_refund_first', 2000, true)).rows[0].result
  assert.equal(recorded.already, false)
  assert.equal(recorded.full_refund, true)
  assert.equal(recorded.order_status, 'pending')
  assert.equal((await status('refund-first')).status, 'pending')
  assert.equal((await rows("select count(*)::int n from refund_requests where order_id=(select id from orders where order_number='refund-first')"))[0].n, 1)

  const completed = (await complete('refund-first', 'pi_refund_first')).rows[0].result
  assert.equal(completed.status, 'refunded')
  assert.equal(completed.refund_reason, '支付平台退款（外部）')
  assert.equal(await stock(), initial, 'reserved stock is returned, not deducted for a refunded order')
  assert.equal((await rows("select count(*)::int n from payment_notifications where order_number='refund-first'"))[0].n, 0)
  assert.ok((await rows("select processed_at from payment_receipts where payment_id='pi_refund_first'"))[0].processed_at)
  assert.equal((await rows("select state from checkout_reservations where order_number='refund-first'"))[0].state, 'released')
  assert.ok((await rows("select completed_at from payment_checkouts where order_number='refund-first'"))[0].completed_at)
  const request = (await rows("select manual,restock,provider_status,completed_at from refund_requests where order_id=(select id from orders where order_number='refund-first')"))[0]
  assert.equal(request.manual, true)
  assert.equal(request.restock, false)
  assert.equal(request.provider_status, 'succeeded')
  assert.ok(request.completed_at)

  // Duplicate payment callbacks stay idempotent: no double stock, no email.
  await complete('refund-first', 'pi_refund_first')
  assert.equal(await stock(), initial)
  assert.equal((await rows("select count(*)::int n from payment_notifications where order_number='refund-first'"))[0].n, 0)
})

test('a full refund after a completed payment keeps the existing no-restock rule', async () => {
  const initial = await stock()
  await prepare('paid-first')
  await receipt('paid-first', 'pi_paid_first')
  await complete('paid-first', 'pi_paid_first')
  assert.equal((await status('paid-first')).status, 'paid')
  assert.equal(await stock(), initial - 2)
  assert.equal((await rows("select count(*)::int n from payment_notifications where order_number='paid-first'"))[0].n, 1)

  const recorded = (await refund('stripe', 're_paid_first', 'paid-first', 'pi_paid_first', 2000, true)).rows[0].result
  assert.equal(recorded.order_status, 'refunded')
  assert.equal((await status('paid-first')).status, 'refunded')
  assert.equal(await stock(), initial - 2, 'an external refund never silently restocks')
  assert.equal((await rows("select count(*)::int n from payment_notifications where order_number='paid-first'"))[0].n, 1)
})

test('several partial refunds that add up to the total are full in either order', async () => {
  for (const paymentFirst of [false, true]) {
    const number = paymentFirst ? 'partial-after' : 'partial-before'
    const paymentId = 'pi_' + number.replace('-', '_')
    const initial = await stock()
    await prepare(number)
    await receipt(number, paymentId)
    if (paymentFirst) await complete(number, paymentId)
    await refund('stripe', `re_${number}_a`, number, paymentId, 800, false)
    assert.equal((await status(number)).status, paymentFirst ? 'paid' : 'pending')
    await refund('stripe', `re_${number}_b`, number, paymentId, 1200, false)
    if (paymentFirst) {
      assert.equal((await status(number)).status, 'refunded')
      assert.equal(await stock(), initial - 2)
    } else {
      assert.equal((await status(number)).status, 'pending')
      await complete(number, paymentId)
      assert.equal((await status(number)).status, 'refunded')
      assert.equal(await stock(), initial)
    }
    assert.equal((await rows(`select count(*)::int n from payment_notifications where order_number='${number}'`))[0].n, paymentFirst ? 1 : 0)
  }
})

test('a partial refund alone does not block fulfillment', async () => {
  const initial = await stock()
  await prepare('partial-only')
  await receipt('partial-only', 'pi_partial_only')
  await refund('stripe', 're_partial_only', 'partial-only', 'pi_partial_only', 500, false)
  await complete('partial-only', 'pi_partial_only')
  assert.equal((await status('partial-only')).status, 'paid')
  assert.equal(await stock(), initial - 2)
  assert.equal((await rows("select count(*)::int n from refund_requests where order_id=(select id from orders where order_number='partial-only')"))[0].n, 0)
})

test('PayPal refund and duplicate refund callbacks before completion also win', async () => {
  const initial = await stock()
  await prepare('paypal-refund-first', 'paypal')
  await receipt('paypal-refund-first', 'CAP_REFUND', 2000, 'paypal')
  const first = (await refund('paypal', 'pp-refund-1', 'paypal-refund-first', 'CAP_REFUND', 2000, true)).rows[0].result
  assert.equal(first.full_refund, true)
  const duplicate = (await refund('paypal', 'pp-refund-1', 'paypal-refund-first', 'CAP_REFUND', 2000, true)).rows[0].result
  assert.equal(duplicate.already, true)
  assert.equal((await rows("select count(*)::int n from payment_refunds where refund_id='pp-refund-1'"))[0].n, 1)

  await complete('paypal-refund-first', 'CAP_REFUND', 'paypal')
  assert.equal((await status('paypal-refund-first')).status, 'refunded')
  assert.equal(await stock(), initial)
  assert.equal((await rows("select count(*)::int n from payment_notifications where order_number='paypal-refund-first'"))[0].n, 0)
  assert.equal((await rows("select count(*)::int n from refund_requests where order_id=(select id from orders where order_number='paypal-refund-first')"))[0].n, 1)
})

test('a zero-total order is never treated as fully refunded', async () => {
  await db.query(`insert into orders(order_number,customer_email,status,subtotal_gbp,total_gbp,
    shipping_name,shipping_line1,shipping_city,shipping_postcode,payment_method)
    values('zero-free','free@example.com','pending',0,0,'Free','1 St','London','A1 1AA','stripe')`)
  const result = (await db.query(`select
    order_has_full_refund('stripe','zero-free',0) as zero,
    order_has_full_refund('stripe','zero-free',0.00) as zero_pence,
    order_has_full_refund('stripe','zero-free',null) as unknown,
    order_has_full_refund('stripe','no-such-order',0) as missing
  `)).rows[0]
  assert.deepEqual(result, { zero: false, zero_pence: false, unknown: false, missing: false })
  assert.equal((await rows("select count(*)::int n from payment_refunds where order_number='zero-free'"))[0].n, 0)
})

test('a provider-asserted full refund is never downgraded by a duplicate callback', async () => {
  await prepare('no-downgrade')
  await receipt('no-downgrade', 'pi_no_downgrade')
  await refund('stripe', 're_no_downgrade', 'no-downgrade', 'pi_no_downgrade', 1500, true)
  const duplicate = (await refund('stripe', 're_no_downgrade', 'no-downgrade', 'pi_no_downgrade', 1500, false)).rows[0].result
  assert.equal(duplicate.full_refund, true)
  assert.equal((await rows("select full_refund from payment_refunds where refund_id='re_no_downgrade'"))[0].full_refund, true)
})
