const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { PGlite } = require('@electric-sql/pglite')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, 'supabase', file), 'utf8')
const manifest = [...read('migrations/MANIFEST.md')
  .matchAll(/^\|\s*\d+\s*\|\s*`([^`]+\.sql)`\s*\|/gm)].map(match => match[1])
const newMigrations = manifest.slice(manifest.indexOf('2026-12-15-admin-fabric-types.sql') + 1)

let db
const rows = async (sql, params) => (await db.query(sql, params)).rows
const row = async (sql, params) => (await rows(sql, params))[0]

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
  await db.exec(read('schema.sql'))
  for (const file of manifest) await db.exec(read(path.join('migrations', file)))
  // Every new migration must be safe to re-run after the full chain.
  for (const file of newMigrations) await db.exec(read(path.join('migrations', file)))
})

after(async () => { await db?.close() })

test('post-44 migrations are listed in order, transactional and rerunnable', () => {
  assert.equal(newMigrations.filter(file => file.startsWith('2026-12-16-')).length, 10)
  assert.ok(manifest.indexOf('2026-12-15-admin-fabric-types.sql') < manifest.indexOf(newMigrations[0]))
  for (const file of newMigrations) {
    assert.match(file, /^(?:2026-12-(?:1[6-9]|2\d|3[01])|202[7-9]-\d{2}-\d{2}|20[3-9]\d-\d{2}-\d{2})-.*\.sql$/)
    const sql = read(path.join('migrations', file))
    assert.match(sql, /\bbegin;/i)
    assert.match(sql, /\bcommit;/i)
    assert.match(sql, /notify\s+pgrst\s*,\s*'reload schema'/i)
  }
  // The product-save migration cleans negative stock before adding its constraint.
  assert.match(read('migrations/2026-12-16-product-save-safety.sql'),
    /update public\.product_skus set stock_qty = 0 where stock_qty < 0/i)
})

async function createProductWithSku(slug, sku = {}) {
  const product = {
    name: `Product ${slug}`,
    slug,
    description: 'Description',
    collection: 'fine-silk-ribbons',
    is_active: true,
    is_featured: false,
    sort_order: 1,
    images: ['/main.jpg'],
    attribute_config: [],
    specifications: [],
  }
  const payload = {
    attributes: { 颜色: 'Crimson', 宽度: '20', 长度: '30' },
    colour: 'Crimson',
    colour_hex: '#AA0000',
    width_mm: 20,
    length_m: 30,
    price_gbp: '12.34',
    stock_qty: 5,
    is_active: true,
    images: ['/sku.jpg'],
    ...sku,
  }
  const created = (await row(
    'select admin_save_product($1::jsonb,$2::jsonb,$3::jsonb) result',
    [JSON.stringify(product), JSON.stringify([payload]), '[]']
  )).result
  const saved = await row('select * from product_skus where product_id=$1', [created.id])
  return { id: created.id, sku: saved }
}

test('partial SKU updates keep omitted fields and inactive state in both stock branches', async () => {
  const { id, sku } = await createProductWithSku('p2-2b-partial')
  await db.query('update product_skus set is_active=false where id=$1', [sku.id])

  // Stock changed: only stock and price are submitted.
  await db.query(
    'select admin_save_product($1::jsonb,$2::jsonb)',
    [JSON.stringify({ id }), JSON.stringify([{ id: sku.id, loaded_stock_qty: 5, stock_qty: 7, price_gbp: '15.50' }])]
  )
  let updated = await row('select * from product_skus where id=$1', [sku.id])
  assert.equal(updated.colour, 'Crimson')
  assert.equal(updated.colour_hex, '#AA0000')
  assert.equal(updated.width_mm, 20)
  assert.equal(updated.length_m, 30)
  assert.deepEqual(updated.attributes, { 颜色: 'Crimson', 宽度: '20', 长度: '30' })
  assert.deepEqual(updated.images, ['/sku.jpg'])
  assert.equal(updated.is_active, false)
  assert.equal(Number(updated.stock_qty), 7)
  assert.equal(String(updated.price_gbp), '15.50')

  // Stock unchanged: explicit colour/images update, everything else omitted.
  await db.query(
    'select admin_save_product($1::jsonb,$2::jsonb)',
    [JSON.stringify({ id }), JSON.stringify([{
      id: sku.id, loaded_stock_qty: 7, stock_qty: 7, colour: 'Indigo', images: ['/indigo.jpg'],
    }])]
  )
  updated = await row('select * from product_skus where id=$1', [sku.id])
  assert.equal(updated.colour, 'Indigo')
  assert.equal(updated.colour_hex, '#AA0000')
  assert.equal(updated.width_mm, 20)
  assert.equal(updated.length_m, 30)
  assert.deepEqual(updated.attributes, { 颜色: 'Crimson', 宽度: '20', 长度: '30' })
  assert.deepEqual(updated.images, ['/indigo.jpg'])
  assert.equal(updated.is_active, false)
  assert.equal(String(updated.price_gbp), '15.50')
  assert.equal(Number(updated.stock_qty), 7)
})

test('admin_save_product acquires SKU locks in checkout-compatible sorted order', async () => {
  const def = (await row(
    "select pg_get_functiondef('public.admin_save_product(jsonb,jsonb,jsonb)'::regprocedure) as def"
  )).def
  assert.match(def, /order by affected\.sku_id::uuid/i)
  assert.match(def, /order by nullif\(value ->> 'id', ''\) nulls first/i)
  assert.match(def, /order by value/i)
})

test('negative stock is rejected by both save paths and the table constraint', async () => {
  const { id, sku } = await createProductWithSku('p2-2b-negative', { stock_qty: 2 })

  await assert.rejects(
    db.query('select admin_save_product($1::jsonb,$2::jsonb)',
      [JSON.stringify({ id }), JSON.stringify([{ id: sku.id, loaded_stock_qty: 2, stock_qty: -1 }])]),
    /invalid_stock/
  )
  assert.equal(Number((await row('select stock_qty from product_skus where id=$1', [sku.id])).stock_qty), 2)

  await assert.rejects(
    db.query('select admin_save_product($1::jsonb,$2::jsonb)',
      [JSON.stringify({ id }), JSON.stringify([{
        colour: 'Negative', colour_hex: '#000000', price_gbp: '5.00', stock_qty: -2, attributes: {}, images: [],
      }])]),
    /invalid_stock/
  )

  await assert.rejects(
    db.query('select admin_insert_sku($1,$2,$3::jsonb)', [id, 'p2-2b-negative', JSON.stringify({
      colour: 'Bad', colour_hex: '#000000', price_gbp: '5.00', stock_qty: -1, attributes: {}, images: [],
    })]),
    /invalid_stock/
  )
  const inserted = await row('select admin_insert_sku($1,$2,$3::jsonb) as id', [id, 'p2-2b-negative', JSON.stringify({
    colour: 'Good', colour_hex: '#FFFFFF', price_gbp: '5.00', stock_qty: 1, attributes: {}, images: [],
  })])
  assert.ok(inserted.id)

  const constraint = await row(`select pg_get_constraintdef(oid) as def from pg_constraint
    where conrelid='public.product_skus'::regclass and conname='stock_qty_nonnegative'`)
  assert.match(constraint.def, /stock_qty >=/)
  await assert.rejects(db.query('update product_skus set stock_qty=-2 where id=$1', [sku.id]), /stock_qty_nonnegative/)
})

test('prices with more than two decimals are rejected instead of silently rounded', async () => {
  const { id, sku } = await createProductWithSku('p2-2b-price', { price_gbp: '5.00' })

  await assert.rejects(
    db.query('select admin_save_product($1::jsonb,$2::jsonb)',
      [JSON.stringify({ id }), JSON.stringify([{ id: sku.id, loaded_stock_qty: 5, stock_qty: 5, price_gbp: '9.999' }])]),
    /invalid_price/
  )
  assert.equal(String((await row('select price_gbp from product_skus where id=$1', [sku.id])).price_gbp), '5.00')

  await assert.rejects(
    db.query('select admin_save_product($1::jsonb,$2::jsonb,$3::jsonb)', [
      JSON.stringify({ name: 'Bad price', slug: 'p2-2b-bad-price', collection: 'fine-silk-ribbons' }),
      JSON.stringify([{ colour: 'Red', colour_hex: '#FF0000', price_gbp: '9.999', stock_qty: 1, attributes: {}, images: [] }]),
      '[]',
    ]),
    /invalid_price/
  )
  assert.equal((await rows("select id from products where slug='p2-2b-bad-price'")).length, 0)

  await assert.rejects(
    db.query('select admin_insert_sku($1,$2,$3::jsonb)', [id, 'p2-2b-price', JSON.stringify({
      colour: 'Red', colour_hex: '#FF0000', price_gbp: '9.999', stock_qty: 1, attributes: {}, images: [],
    })]),
    /invalid_price/
  )
})

test('finish_order_refund returns fractional fabric restock counts without rounding', async () => {
  const product = await row(`insert into products(name,slug,collection) values('Refund Fabric','p2-2b-refund-fabric','silk-fabric') returning id`)
  const sku = await row(`insert into product_skus(product_id,sku_code,colour,colour_hex,price_gbp,stock_qty)
    values($1,'P2-2B-REFUND-FABRIC','Pink','#fff',10,10) returning id`, [product.id])
  const refundCase = async (suffix, quantity) => {
    const order = await row(`insert into orders(order_number,customer_email,status,subtotal_gbp,total_gbp,
      shipping_name,shipping_line1,shipping_city,shipping_postcode,paid_at)
      values($1,'refund-fabric@example.com','paid',$2,$2,'Fabric Customer','1 St','London','A1',now()) returning id`,
      [`p2-2b-refund-${suffix}`, quantity * 10])
    await db.query(`insert into order_items(order_id,product_id,sku_id,product_name,sku_description,
      quantity,unit_price_gbp,line_total_gbp) values($1,$2,$3,'Refund Fabric','Pink',$4,10,$5)`,
      [order.id, product.id, sku.id, quantity, quantity * 10])
    await db.query("insert into refund_requests(order_id,manual,restock,reason) values($1,true,true,'test')", [order.id])
    const result = (await row('select finish_order_refund($1) result', [order.id])).result
    return Number(result.restocked.ok)
  }
  assert.equal(await refundCase('15', 1.5), 1.5)
  assert.equal(await refundCase('04', 0.4), 0.4)
  assert.equal(await refundCase('25', 2.5), 2.5)
  assert.equal(Number((await row('select stock_qty from product_skus where id=$1', [sku.id])).stock_qty), 14.4)
})

test('catalog tables revoke write privileges and legacy public write policies', async () => {
  for (const role of ['anon', 'authenticated']) {
    for (const table of ['products', 'product_skus']) {
      assert.equal((await row('select has_table_privilege($1,$2,$3) as ok', [role, table, 'select'])).ok, true)
      for (const privilege of ['insert', 'update', 'delete', 'truncate']) {
        assert.equal((await row('select has_table_privilege($1,$2,$3) as ok', [role, table, privilege])).ok, false,
          `${role} must not have ${privilege} on ${table}`)
      }
    }
  }
  assert.equal((await row("select has_table_privilege('service_role','products','insert') as ok")).ok, true)

  await db.exec(`
    create policy "legacy write products" on public.products for update to anon using (true) with check (true);
    create policy "legacy all skus" on public.product_skus for all to public using (true) with check (true);
  `)
  await db.exec(read('migrations/2026-12-16-catalog-write-privileges.sql'))
  const remaining = await rows(`select policyname from pg_policies
    where schemaname='public' and tablename in ('products','product_skus')
      and cmd <> 'SELECT' and roles && array['public','anon','authenticated']::name[]`)
  assert.deepEqual(remaining, [])
  assert.equal((await rows(`select policyname from pg_policies
    where tablename='products' and policyname='Public read products'`)).length, 1)
  assert.equal((await rows(`select policyname from pg_policies
    where tablename='product_skus' and policyname='Public read skus'`)).length, 1)
})

test('orders_guest_email_idx matches the claim_guest_orders expression and is usable', async () => {
  const index = await row(`select indexdef from pg_indexes
    where schemaname='public' and tablename='orders' and indexname='orders_guest_email_idx'`)
  assert.match(index.indexdef, /lower\(btrim\(customer_email\)\)/i)
  assert.match(index.indexdef, /where \(user_id is null\)/i)

  await db.query(`insert into orders(order_number,customer_email,user_id,status,subtotal_gbp,total_gbp,
    shipping_name,shipping_line1,shipping_city,shipping_postcode)
    values('p2-2b-claim-1',' Guest@Example.com ',null,'paid',10,10,'Guest','1 St','London','A1')`)
  await db.exec('set enable_seqscan = off')
  try {
    const lines = await rows(`explain (costs off) select id from orders
      where user_id is null and lower(btrim(customer_email)) = lower(btrim('Guest@Example.com'))`)
    const plan = lines.map(line => line['QUERY PLAN']).join('\n')
    assert.match(plan, /orders_guest_email_idx/)
    assert.match(plan, /Index Cond/i)
    assert.match(plan, /lower\(btrim\(customer_email\)\)/i)
  } finally {
    await db.exec('reset enable_seqscan')
  }
  const claimed = await row("select claim_guest_orders($1,' Guest@Example.com ') as n",
    ['77777777-7777-4777-8777-777777777777'])
  assert.ok(Number(claimed.n) >= 1)
})

test('customer_summary revokes PUBLIC and public-role access', async () => {
  const privileges = () => row(`select
    has_table_privilege('anon','customer_summary','select') as anon,
    has_table_privilege('authenticated','customer_summary','select') as authenticated,
    has_table_privilege('service_role','customer_summary','select') as service`)

  assert.deepEqual(await privileges(), { anon: false, authenticated: false, service: true })
  await db.exec('grant select on public.customer_summary to public')
  assert.equal((await privileges()).anon, true)
  await db.exec(read('migrations/2026-12-16-customer-summary-privileges.sql'))
  assert.deepEqual(await privileges(), { anon: false, authenticated: false, service: true })
})

test('re-subscribing after unsubscribe reuses the existing welcome coupon claim', async () => {
  const email = 'p2-2b-reclaim@example.com'
  const firstToken = '1'.repeat(64)
  const secondToken = '2'.repeat(64)
  await db.query(`insert into subscribers(email,source,status,verified,verify_token,token_expires_at)
    values($1,'welcome_popup','pending',false,$2,now()+interval '1 hour')`, [email, firstToken])

  const first = (await row('select claim_welcome_coupon($1) result', [firstToken])).result
  assert.match(first.coupon_code, /^OSR-/)
  assert.equal(first.reused, undefined)
  const subscriber = await row('select id from subscribers where email=$1', [email])

  await db.query(`update subscribers set status='unsubscribed', verified=false,
    verify_token=null, token_expires_at=null where id=$1`, [subscriber.id])
  const prepared = (await row('select prepare_subscription_email($1,$2,$3) result',
    [email, 'welcome_popup', secondToken])).result
  assert.equal(prepared.verify_token, secondToken)

  const reclaimed = (await row('select claim_welcome_coupon($1) result', [secondToken])).result
  assert.equal(reclaimed.coupon_code, first.coupon_code)
  assert.equal(reclaimed.reused, true)
  const active = await row(`select verified, status, verify_token, token_expires_at, coupon_code
    from subscribers where id=$1`, [subscriber.id])
  assert.deepEqual(active, {
    verified: true,
    status: 'active',
    verify_token: null,
    token_expires_at: null,
    coupon_code: first.coupon_code,
  })
  assert.deepEqual(await row(`select
    (select count(*)::int from welcome_coupon_claims where subscriber_id=$1) as claims,
    (select count(*)::int from coupons where description=$2) as coupons`,
  [subscriber.id, 'Welcome discount for ' + email]), { claims: 1, coupons: 1 })

  const repeat = (await row('select claim_welcome_coupon($1) result', [secondToken])).result
  assert.equal(repeat.coupon_code, first.coupon_code)
})

test('payment evidence erasure removes notes copies and leaves internal email logs intact', async () => {
  const number = 'p2-2b-pii-notes'
  const email = 'p2-2b-customer@example.com'
  const order = await row(`insert into orders(order_number,customer_email,status,subtotal_gbp,total_gbp,
    shipping_name,shipping_line1,shipping_city,shipping_postcode,notes)
    values($1,$2,'paid',20,20,'Test Customer','1 St','London','A1','VIP customer@example.com') returning id`,
  [number, email])

  const orderObject = {
    id: order.id,
    customer_email: email,
    shipping_name: 'Test Customer',
    shipping_city: 'London',
    notes: 'VIP customer@example.com',
    total_gbp: 20,
  }
  await db.query('insert into payment_checkouts(order_number,snapshot) values($1,$2::jsonb)',
    [number, JSON.stringify({ order: orderObject, items: [{ name: 'Silk' }] })])
  await db.query('insert into payment_notifications(order_number,payload) values($1,$2::jsonb)',
    [number, JSON.stringify({ order: orderObject, items: [{ name: 'Silk' }] })])
  await db.exec(`
    insert into email_log(kind,to_email,subject,order_number,status) values
      ('order_confirmation','${email}','Order for Test Customer','${number}','sent'),
      ('shipping',' P2-2B-Customer@Example.com ','Shipped','${number}','sent'),
      ('owner_notification','song@onesilkribbon.com','New order for Test Customer','${number}','sent'),
      ('dispute_alert','song@onesilkribbon.com','Dispute alert','${number}','sent');
  `)

  const result = await row('select anonymize_customer_payment_evidence(array[$1]) as n', [number])
  assert.equal(result.n, 1)

  const snapshot = (await row('select snapshot from payment_checkouts where order_number=$1', [number])).snapshot
  assert.equal('notes' in snapshot.order, false)
  assert.equal(snapshot.order.customer_email, undefined)
  assert.equal(snapshot.order.shipping_name, undefined)
  assert.equal(Number(snapshot.order.total_gbp), 20)
  assert.equal(snapshot.items[0].name, 'Silk')

  const notification = (await row('select payload from payment_notifications where order_number=$1', [number])).payload
  assert.equal('notes' in notification.order, false)
  assert.equal(notification.order.customer_email, undefined)
  assert.equal(notification.items[0].name, 'Silk')

  assert.equal((await row('select notes from orders where order_number=$1', [number])).notes, null)

  const logs = Object.fromEntries((await rows(
    'select kind, to_email, subject from email_log where order_number=$1', [number]
  )).map(log => [log.kind, log]))
  assert.equal(logs.order_confirmation.to_email, 'deleted-customer@invalid')
  assert.equal(logs.order_confirmation.subject, null)
  assert.equal(logs.shipping.to_email, 'deleted-customer@invalid')
  assert.equal(logs.owner_notification.to_email, 'song@onesilkribbon.com')
  assert.equal(logs.owner_notification.subject, 'New order for Test Customer')
  assert.equal(logs.dispute_alert.to_email, 'song@onesilkribbon.com')
  assert.equal(logs.dispute_alert.subject, 'Dispute alert')
})

test('tracking archive skips malformed timestamps and applies status/location corrections', async () => {
  const order = await row(`insert into orders(order_number,customer_email,status,subtotal_gbp,total_gbp,
    shipping_name,shipping_line1,shipping_city,shipping_postcode)
    values('p2-2b-tracking','track@example.com','shipped',10,10,'Buyer','1 St','London','A1') returning id`)
  const base = {
    tracking_number: 'P2-2B-PARCEL',
    carrier: 'Royal Mail',
    status: 'InTransit',
    message: 'Departed hub',
    location: 'London',
    event_time: '2026-12-01T10:00:00Z',
  }
  const archive = events => row('select archive_tracking_events($1,$2::jsonb) as n',
    [order.id, JSON.stringify(events)])

  assert.equal((await archive([base, { ...base, tracking_number: 'BAD-TIME', event_time: 'not-a-date' }])).n, 1)
  assert.equal((await archive([{ ...base, tracking_number: 'BAD-TIME', event_time: 'not-a-date' }])).n, 0)
  assert.equal((await row('select count(*)::int as n from tracking_events where order_id=$1 and tracking_number=$2',
    [order.id, 'P2-2B-PARCEL'])).n, 1)
  assert.equal((await archive([base])).n, 0)

  assert.equal((await archive([{ ...base, status: 'Delivered', location: 'Bristol' }])).n, 1)
  assert.deepEqual(
    await row('select status, location from tracking_events where order_id=$1 and tracking_number=$2',
      [order.id, 'P2-2B-PARCEL']),
    { status: 'Delivered', location: 'Bristol' }
  )
  assert.equal((await row('select count(*)::int as n from tracking_events where order_id=$1 and tracking_number=$2',
    [order.id, 'P2-2B-PARCEL'])).n, 1)

  assert.equal((await archive([{ ...base, status: 'Delivered', location: null }])).n, 1)
  assert.deepEqual(
    await row('select status, location from tracking_events where order_id=$1 and tracking_number=$2',
      [order.id, 'P2-2B-PARCEL']),
    { status: 'Delivered', location: null }
  )
})

test('admin dashboards count only active in-stock-warning SKUs with a positive price', async () => {
  await db.query(`insert into settings(key,value) values('low_stock_threshold','3')
    on conflict (key) do update set value=excluded.value`)
  const snapshot = async () => row('select admin_dashboard() as base, admin_paid_dashboard() as paid')
  const before = await snapshot()

  const active = await row(`insert into products(name,slug,collection,is_active)
    values('Dashboard Active','p2-2b-dash-active','fine-silk-ribbons',true) returning id`)
  const hidden = await row(`insert into products(name,slug,collection,is_active)
    values('Dashboard Hidden','p2-2b-dash-hidden','fine-silk-ribbons',false) returning id`)
  await db.query(`insert into product_skus(product_id,sku_code,colour,colour_hex,price_gbp,stock_qty,is_active) values
    ($1,'P2-2B-DASH-ZERO','Zero','#fff',0,0,true),
    ($1,'P2-2B-DASH-OK','Ok','#fff',10,0,true),
    ($1,'P2-2B-DASH-OFF','Off','#fff',10,0,false),
    ($2,'P2-2B-DASH-HIDDEN','Hidden','#fff',10,0,true)`,
  [active.id, hidden.id])

  const after = await snapshot()
  assert.equal(after.base.todo.lowStock, before.base.todo.lowStock + 1)
  assert.equal(after.paid.todo.lowStock, before.paid.todo.lowStock + 1)
})
