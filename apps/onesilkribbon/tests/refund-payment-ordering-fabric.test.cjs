const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { PGlite } = require('@electric-sql/pglite')
const fs = require('node:fs')
const path = require('node:path')

let db
const product = 'b0000000-0000-4000-8000-000000000001'
const sku = 'b0000000-0000-4000-8000-000000000002'
const read = file => fs.readFileSync(path.join(__dirname, '..', 'supabase', file), 'utf8')
const order = number => ({
  order_number: number, customer_email: 'fabric@example.com',
  subtotal_gbp: '25', shipping_gbp: '0', discount_gbp: '0', total_gbp: '25',
  shipping_name: 'Fabric Customer', shipping_line1: '1 Street', shipping_city: 'London',
  shipping_postcode: 'A1 1AA', shipping_country: 'GB', payment_method: 'stripe',
})
const item = { skuId: sku, productId: product, name: 'Silk fabric', skuDesc: 'Pink', qty: 2.5, price: 10 }
const stock = async () => Number((await db.query('select stock_qty from product_skus where id=$1', [sku])).rows[0].stock_qty)

before(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb);
    create or replace function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
  `)
  for (const file of [
    'schema.sql',
    'migrations/2026-09-30-security-and-atomicity.sql',
    'migrations/2026-10-14-payment-reliability.sql',
    'migrations/2026-10-14-inventory-coupons.sql',
    'migrations/2026-11-06-product-save-atomic.sql',
    'migrations/2026-11-07-payment-refunds.sql',
    'migrations/2026-11-20-payment-recovery-fixes.sql',
    'migrations/2026-11-21-checkout-requests.sql',
    'migrations/20261130074929_fabric_decimal_metres.sql',
    'migrations/2026-11-30-payment-refund-ordering.sql',
    'migrations/2026-12-01-refund-evidence-dedup.sql',
    'migrations/2026-12-01-refund-zero-total-guard.sql',
  ]) {
    await db.exec(read(file))
  }
  await db.exec(`
    insert into products(id,name,slug,collection,is_active) values('${product}','Silk fabric','silk-fabric','silk-fabric',true);
    insert into product_skus(id,product_id,sku_code,colour,colour_hex,price_gbp,stock_qty,is_active)
      values('${sku}','${product}','FABRIC-ID','Pink','#fff',10,100.0,true);
  `)
})
after(async () => { await db?.close() })

test('a fractional fabric payment still completes and deducts exactly 2.5 metres', async () => {
  await db.query('select prepare_payment_checkout($1::jsonb,$2::jsonb)',
    [JSON.stringify(order('fabric-paid')), JSON.stringify([item])])
  assert.equal(await stock(), 97.5)
  await db.query("insert into payment_receipts(provider,payment_id,order_number,amount_pence,currency,evidence) values('stripe','pi_fabric_paid','fabric-paid',2500,'GBP','{}')")
  await db.query("select complete_payment_checkout('stripe','pi_fabric_paid')")
  assert.equal((await db.query("select status from orders where order_number='fabric-paid'")).rows[0].status, 'paid')
  assert.equal(await stock(), 97.5)
})

test('a fractional fabric refund first still returns all 2.5 metres and never fulfills', async () => {
  await db.query('select prepare_payment_checkout($1::jsonb,$2::jsonb)',
    [JSON.stringify(order('fabric-refund')), JSON.stringify([item])])
  assert.equal(await stock(), 95.0)
  await db.query("insert into payment_receipts(provider,payment_id,order_number,amount_pence,currency,evidence) values('stripe','pi_fabric_refund','fabric-refund',2500,'GBP','{}')")
  await db.query("select record_external_refund('stripe','re_fabric','fabric-refund','pi_fabric_refund',2500,'GBP',true)")
  await db.query("select complete_payment_checkout('stripe','pi_fabric_refund')")
  assert.equal((await db.query("select status from orders where order_number='fabric-refund'")).rows[0].status, 'refunded')
  assert.equal(await stock(), 97.5, 'only the 2.5m reservation is returned; the earlier paid order remains deducted')
  assert.equal((await db.query("select count(*)::int n from payment_notifications where order_number='fabric-refund'")).rows[0].n, 0)
})

test('the final production refund guard never treats a zero-total fabric order as fully refunded', async () => {
  await db.query(`
    insert into orders(order_number,customer_email,status,subtotal_gbp,total_gbp,payment_method,
      shipping_name,shipping_line1,shipping_city,shipping_postcode)
    values('fabric-free','fabric@example.com','paid',0,0,'stripe','Fabric Customer','1 Street','London','A1 1AA')
  `)
  const result = (await db.query("select order_has_full_refund('stripe','fabric-free',0) as v")).rows[0]
  assert.equal(result.v, false)
})
