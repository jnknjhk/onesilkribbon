const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { PGlite } = require('@electric-sql/pglite')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')
const migrationFile = '2026-12-18-orders-shipping-state.sql'

let db
const rows = async (sql, params) => (await db.query(sql, params)).rows
const row = async (sql, params) => (await rows(sql, params))[0]

const orderPayload = overrides => ({
  order_number: 'STATE-1',
  customer_email: 'buyer@example.test',
  subtotal_gbp: '10.00', shipping_gbp: '0.00', discount_gbp: '0.00', total_gbp: '10.00',
  shipping_name: 'Test Buyer', shipping_line1: '1 Main Street', shipping_line2: null,
  shipping_city: 'Los Angeles', shipping_postcode: '90001', shipping_country: 'US',
  shipping_state: 'CA', phone: '+1 2125551234', payment_method: 'paypal',
  ...overrides,
})

before(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema auth;
    create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb);
    create or replace function auth.jwt() returns jsonb language sql stable as $$
      select '{}'::jsonb
    $$;
  `)
  await db.exec(read('supabase/schema.sql'))
  const manifest = [...read('supabase/migrations/MANIFEST.md')
    .matchAll(/^\|\s*\d+\s*\|\s*`([^`]+\.sql)`\s*\|/gm)].map(match => match[1])
  // Simulate a production database that has applied migrations 1-60.
  for (const file of manifest) await db.exec(read(path.join('supabase/migrations', file)))
})

after(async () => { await db?.close() })

test('shipping-state migration upgrades historical orders in place and is safe to re-run', async () => {
  await db.query(`insert into orders(order_number,customer_email,status,subtotal_gbp,total_gbp,payment_method,
    shipping_name,shipping_line1,shipping_city,shipping_postcode,shipping_country)
    values('LEGACY-1','legacy@example.test','paid',10,10,'stripe','Legacy Buyer','1 Old St','London','SW1A 2AA','GB')`)

  const migration = read(path.join('supabase/migrations', migrationFile))
  assert.match(migration, /\bbegin;/i)
  assert.match(migration, /\bcommit;/i)
  assert.match(migration, /notify\s+pgrst\s*,\s*'reload schema'/i)
  await db.exec(migration)
  await db.exec(migration)

  const column = await row(`select data_type from information_schema.columns
    where table_schema='public' and table_name='orders' and column_name='shipping_state'`)
  assert.deepEqual(column, { data_type: 'text' })
  const legacy = await row("select shipping_city, shipping_state from orders where order_number='LEGACY-1'")
  assert.deepEqual(legacy, { shipping_city: 'London', shipping_state: null })
})

test('prepare_payment_checkout persists shipping_state through the deployed wrapper', async () => {
  const product = await row("insert into products(name,slug,collection) values('State Silk','state-silk','fine-silk-ribbons') returning id")
  const sku = await row(`insert into product_skus(product_id,sku_code,colour,colour_hex,price_gbp,stock_qty)
    values($1,'state-silk-1','Ivory','#ffffff',10,100) returning id`, [product.id])
  const items = [{ skuId: sku.id, productId: product.id, name: 'State Silk', skuDesc: '', qty: 1, price: 10 }]
  const prepared = await row('select prepare_payment_checkout($1::jsonb,$2::jsonb) as order',
    [JSON.stringify(orderPayload({})), JSON.stringify(items)])
  assert.equal(prepared.order.shipping_state, 'CA')
  const stored = await row("select shipping_state, shipping_country from orders where order_number='STATE-1'")
  assert.deepEqual(stored, { shipping_state: 'CA', shipping_country: 'US' })

  const withoutState = await row('select prepare_payment_checkout($1::jsonb,$2::jsonb) as order',
    [JSON.stringify(orderPayload({ order_number: 'STATE-2', shipping_country: 'GB', shipping_state: null })),
      JSON.stringify(items)])
  assert.equal(withoutState.order.shipping_state, null)
})

test('customer erasure removes shipping_state from snapshots and retained orders', async () => {
  const snapshot = await row("select snapshot from payment_checkouts where order_number='STATE-1'")
  assert.equal(snapshot.snapshot.order.shipping_state, 'CA')
  await db.query('select anonymize_customer_payment_evidence($1::text[])', [['STATE-1']])
  const redacted = await row("select snapshot from payment_checkouts where order_number='STATE-1'")
  assert.equal(redacted.snapshot.order.shipping_state, undefined)
  assert.equal(redacted.snapshot.order.shipping_city, undefined)

  await db.query("update orders set status='paid', paid_at=now() where order_number='STATE-1'")
  await db.query("select admin_erase_customer_data($1, array[]::uuid[], array['STATE-1'])", ['buyer@example.test'])
  const erased = await row("select shipping_state, shipping_postcode from orders where order_number='STATE-1'")
  assert.deepEqual(erased, { shipping_state: '—', shipping_postcode: '—' })
})
