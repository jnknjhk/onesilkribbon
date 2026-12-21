const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { PGlite } = require('@electric-sql/pglite')
const fs = require('node:fs')
const path = require('node:path')

let db
const product = '20000000-0000-4000-8000-000000000001'
const sku = '20000000-0000-4000-8000-000000000002'
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
const migration = file => read(path.join('supabase/migrations', file))
const rows = async sql => (await db.query(sql)).rows

const item = (qty = 2) => ({
  skuId: sku, productId: product, name: 'Silk', skuDesc: '7mm', qty, price: 10,
})
const order = number => ({
  order_number: number,
  customer_email: 'customer@example.com',
  user_id: null,
  subtotal_gbp: '20',
  shipping_gbp: '0',
  discount_gbp: '0',
  total_gbp: '20',
  shipping_name: 'Test Customer',
  shipping_line1: '1 Street',
  shipping_line2: 'Flat 2',
  shipping_city: 'London',
  shipping_postcode: 'A1 2BC',
  shipping_country: 'GB',
  phone: '+44 7700 900000',
  payment_method: 'stripe',
  couponCode: '',
})
const prepare = (number, qty = 2) => db.query(
  'select prepare_payment_checkout($1::jsonb,$2::jsonb)',
  [JSON.stringify(order(number)), JSON.stringify([item(qty)])]
)
const stock = async () => (await rows(`select stock_qty from product_skus where id='${sku}'`))[0].stock_qty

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
  for (const file of [
    '2026-10-14-payment-reliability.sql',
    '2026-10-14-inventory-coupons.sql',
    '2026-10-14-subscription-safety.sql',
    '2026-11-06-pii-erasure-and-order-closing.sql',
    '2026-11-08-admin-backoffice.sql',
    '2026-12-15-erase-tracking-pii.sql',
  ]) {
    await db.exec(migration(file))
  }
  await db.exec(`
    insert into products(id,name,slug,collection) values('${product}','Silk','silk','fine-silk-ribbons');
    insert into product_skus(id,product_id,sku_code,colour,colour_hex,price_gbp,stock_qty,is_active)
      values('${sku}','${product}','silk-7mm','Ivory','#fff',10,100,true);
  `)
})

after(async () => { await db?.close() })

test('customer erasure strips payment evidence PII but keeps money, IDs and rows', async () => {
  await prepare('privacy')

  const payload = {
    order: order('privacy'),
    items: [{ name: 'Silk', skuDesc: '7mm', qty: 2, price: 10 }],
  }
  await db.query(
    "insert into payment_notifications(order_number,payload) values('privacy',$1::jsonb)",
    [JSON.stringify(payload)]
  )
  await db.query(`insert into payment_receipts(provider,payment_id,order_number,amount_pence,currency,evidence)
    values('stripe','pi_privacy','privacy',2000,'GBP',$1::jsonb)`, [JSON.stringify({
    data: { object: { customer_details: { email: 'customer@example.com', name: 'Test Customer' } } },
  })])
  await db.query(`insert into paypal_sessions(order_number,paypal_order_id,items,form,totals,user_id,expires_at)
    values('privacy','PP1',$1,$2,$3,'30000000-0000-4000-8000-000000000001',now()+interval '1 hour')`, [
    JSON.stringify([item()]),
    JSON.stringify({ email: 'customer@example.com', firstName: 'Test', lastName: 'Customer' }),
    JSON.stringify({ total: '20.00' }),
  ])
  await db.query("update orders set notes='VIP customer@example.com' where order_number='privacy'")
  await db.query(`insert into refund_requests(order_id,manual,restock,reason)
    select id,true,true,'Customer asked for a refund: customer@example.com' from orders where order_number='privacy'`)
  await db.query(`insert into email_log(kind,to_email,subject,order_number,status)
    values('order_confirmation','customer@example.com','Order for Test Customer','privacy','sent')`)
  await db.query(`insert into tracking_events(order_id,tracking_number,carrier,status,message,location,event_time)
    select id,'TN-PRIVACY','Royal Mail','In transit','Delivered to Test Customer, 1 Street','London',now()
      from orders where order_number='privacy'`)

  const { rows: result } = await db.query("select anonymize_customer_payment_evidence(array['privacy']) as n")
  assert.equal(result[0].n, 1)

  const checkout = (await rows("select snapshot from payment_checkouts where order_number='privacy'"))[0].snapshot
  assert.equal(checkout.order.customer_email, undefined)
  assert.equal(checkout.order.shipping_name, undefined)
  assert.equal(checkout.order.shipping_line1, undefined)
  assert.equal(checkout.order.shipping_city, undefined)
  assert.equal(checkout.order.shipping_postcode, undefined)
  assert.equal(checkout.order.phone, undefined)
  assert.equal(Number(checkout.order.total_gbp), 20)
  assert.equal(checkout.items[0].name, 'Silk')
  assert.equal(checkout.items[0].qty, 2)

  const notification = (await rows("select payload from payment_notifications where order_number='privacy'"))[0].payload
  assert.equal(notification.order.customer_email, undefined)
  assert.equal(notification.order.shipping_name, undefined)
  assert.equal(notification.items[0].name, 'Silk')

  const receipt = (await rows("select amount_pence, currency, payment_id, evidence from payment_receipts where order_number='privacy'"))[0]
  assert.equal(receipt.amount_pence, 2000)
  assert.equal(receipt.currency, 'GBP')
  assert.equal(receipt.payment_id, 'pi_privacy')
  assert.equal(receipt.evidence.anonymized, true)

  const session = (await rows("select form, user_id, items, totals from paypal_sessions where order_number='privacy'"))[0]
  assert.equal(JSON.parse(session.form).anonymized, true)
  assert.equal(session.user_id, null)
  assert.equal(session.items, JSON.stringify([item()]))
  assert.equal(session.totals, JSON.stringify({ total: '20.00' }))

  assert.equal((await rows("select notes from orders where order_number='privacy'"))[0].notes, null)
  assert.equal((await rows("select reason from refund_requests where order_id=(select id from orders where order_number='privacy')"))[0].reason, '[redacted]')
  const email = (await rows("select to_email, subject from email_log where order_number='privacy'"))[0]
  assert.equal(email.to_email, 'deleted-customer@invalid')
  assert.equal(email.subject, null)

  // 只脱敏，不删除任何一条业务/支付记录。
  for (const table of ['orders', 'order_items', 'payment_checkouts', 'payment_notifications', 'payment_receipts', 'paypal_sessions', 'refund_requests', 'email_log', 'tracking_events']) {
    const { n } = (await rows(`select count(*)::int n from ${table}`))[0]
    assert.ok(n > 0, `${table} should still have rows`)
  }
})

test('closing an unpaid order releases stock without deleting the order', async () => {
  await prepare('abandoned')
  assert.equal(await stock(), 96)

  await db.query("select close_unpaid_order('abandoned','test cleanup')")
  assert.equal(await stock(), 98)
  assert.equal((await rows("select status from orders where order_number='abandoned'"))[0].status, 'cancelled')
  assert.equal((await rows("select state from checkout_reservations where order_number='abandoned'"))[0].state, 'released')
  assert.equal((await rows("select count(*)::int n from order_items where order_id=(select id from orders where order_number='abandoned')"))[0].n, 1)
  assert.equal((await rows("select count(*)::int n from payment_checkouts where order_number='abandoned'"))[0].n, 1)

  // 幂等：第二次不会重复释放库存，也不会改动已取消订单。
  await db.query("select close_unpaid_order('abandoned','test cleanup')")
  assert.equal(await stock(), 98)
})

test('closing refuses an order that already has payment evidence', async () => {
  await prepare('paid-evidence')
  await db.query(`insert into payment_receipts(provider,payment_id,order_number,amount_pence,currency,evidence)
    values('stripe','pi_paid_evidence','paid-evidence',2000,'GBP','{}'::jsonb)`)
  await assert.rejects(
    db.query("select close_unpaid_order('paid-evidence','test cleanup')"),
    /payment_evidence_exists/
  )
  assert.equal((await rows("select status from orders where order_number='paid-evidence'"))[0].status, 'pending')
  assert.equal((await rows("select state from checkout_reservations where order_number='paid-evidence'"))[0].state, 'active')
})

test('closing refuses a capture already in progress', async () => {
  await prepare('capturing')
  await db.query("select begin_paypal_capture('capturing')")
  await assert.rejects(
    db.query("select close_unpaid_order('capturing','test cleanup')"),
    /Capture in progress/
  )
  assert.equal((await rows("select state from checkout_reservations where order_number='capturing'"))[0].state, 'capturing')
})

test('admin erasure and maintenance call the non-destructive database functions', () => {
  const erase = read('admin/api/customer-erase.js')
  const maintenance = read('admin/api/maintenance.js')
  assert.match(erase, /close_unpaid_order/)
  assert.match(erase, /anonymize_customer_payment_evidence/)
  assert.match(erase, /admin_erase_customer_data/)
  assert.match(erase, /from\('tracking_events'\)/)
  assert.match(erase, /location: null/)
  assert.doesNotMatch(erase, /from\('orders'\)\s*\.delete/)
  assert.match(maintenance, /close_unpaid_order/)
  assert.doesNotMatch(maintenance, /from\('orders'\)\s*\.delete/)
})

test('admin_erase_customer_data removes accounts and subscriptions but keeps anonymized orders', async () => {
  const uid = '40000000-0000-4000-8000-000000000001'
  const email = 'erase@example.com'
  await prepare('erase-me')
  await db.query(`update orders set user_id=$1, customer_email=$2 where order_number='erase-me'`, [uid, email])
  await db.query(`insert into user_profiles(id,email,first_name) values($1,$2,'Test')`, [uid, email])
  await db.query(`insert into user_addresses(user_id,line1,city,postcode) values($1,'1 Street','London','A1 2BC')`, [uid])
  await db.query(`insert into subscribers(email,status,verified) values($1,'active',true)`, [email])
  await db.query(`insert into newsletter_subscribers(email) values($1)`, [email])
  await db.query(`insert into customers(email,first_name) values($1,'Test')`, [email])
  await db.query(`insert into coupons(code,discount_type,discount_value,description)
    values('ERASE10','percent',10,'Welcome discount for ' || $1)`, [email])
  await db.query(`insert into email_log(kind,to_email,subject,order_number,status)
    values('contact',$1,'Hello','erase-me','sent')`, [email])
  await db.query(`insert into tracking_events(order_id,tracking_number,carrier,status,message,location,event_time)
    select id,'TN-ERASE','Royal Mail','In transit','Delivered to Test Customer, 1 Street, London','London',now()
      from orders where order_number='erase-me'`)

  const { rows: result } = await db.query(
    `select admin_erase_customer_data($1, array[$2]::uuid[], array['erase-me']) as r`,
    [email, uid]
  )
  assert.equal(result[0].r.closedOrders, 1)
  assert.equal(result[0].r.anonymizedOrders, 1)
  assert.equal(result[0].r.trackingEvents, 1)

  const order = (await rows("select customer_email, shipping_name, user_id, phone, status from orders where order_number='erase-me'"))[0]
  assert.equal(order.customer_email, 'deleted-customer@invalid')
  assert.equal(order.shipping_name, '已删除的客户')
  assert.equal(order.user_id, null)
  assert.equal(order.phone, null)
  assert.equal(order.status, 'cancelled')

  assert.equal((await rows(`select count(*)::int n from user_profiles where id='${uid}'`))[0].n, 0)
  assert.equal((await rows(`select count(*)::int n from user_addresses where user_id='${uid}'`))[0].n, 0)
  assert.equal((await rows(`select count(*)::int n from subscribers where email='${email}'`))[0].n, 0)
  assert.equal((await rows(`select count(*)::int n from newsletter_subscribers where email='${email}'`))[0].n, 0)
  assert.equal((await rows(`select count(*)::int n from customers where email='${email}'`))[0].n, 0)
  assert.equal((await rows("select description from coupons where code='ERASE10'"))[0].description, 'Welcome discount（客户已删除）')
  assert.equal((await rows("select to_email from email_log where order_number='erase-me'"))[0].to_email, 'deleted-customer@invalid')

  // 订单本身和商品明细保留（财务记录），只是个人信息被替换。
  assert.equal((await rows("select count(*)::int n from order_items where order_id=(select id from orders where order_number='erase-me')"))[0].n, 1)

  // 物流轨迹保留状态/时间/单号，但清掉自由文本里的姓名地址与地点。
  const tracked = (await rows(`select t.status, t.message, t.location from tracking_events t
    join orders o on o.id = t.order_id where o.order_number='erase-me'`))[0]
  assert.equal(tracked.status, 'In transit')
  assert.match(tracked.message, /^客户已删除 /)
  assert.doesNotMatch(tracked.message, /Test Customer|1 Street|London/)
  assert.equal(tracked.location, null)
})

test('anonymize_customer_payment_evidence works when paypal_sessions.form is jsonb (production schema)', async () => {
  const jsonbDb = new PGlite()
  try {
    await jsonbDb.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create schema auth;
      create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb);
      create or replace function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
    `)
    await jsonbDb.exec(read('supabase/schema.sql'))
    for (const file of [
      '2026-10-14-payment-reliability.sql',
      '2026-10-14-inventory-coupons.sql',
      '2026-11-06-pii-erasure-and-order-closing.sql',
      '2026-11-08-admin-backoffice.sql',
      '2026-12-16-pii-erasure-evidence-fixes.sql',
      '2026-12-18-orders-shipping-state.sql',
      '2026-12-21-erasure-paypal-form-type.sql',
    ]) {
      await jsonbDb.exec(migration(file))
    }
    await jsonbDb.exec(`
      alter table public.paypal_sessions alter column form type jsonb using form::jsonb;
      insert into products(id,name,slug,collection) values('${product}','Silk','silk','fine-silk-ribbons');
      insert into product_skus(id,product_id,sku_code,colour,colour_hex,price_gbp,stock_qty,is_active)
        values('${sku}','${product}','silk-7mm','Ivory','#fff',10,100,true);
    `)
    await jsonbDb.query('select prepare_payment_checkout($1::jsonb,$2::jsonb)', [
      JSON.stringify({ ...order('pp-jsonb'), shipping_state: 'NY', shipping_country: 'US', payment_method: 'paypal' }),
      JSON.stringify([item(1)]),
    ])
    await jsonbDb.query(`insert into paypal_sessions(order_number,paypal_order_id,items,form,totals,user_id,expires_at)
      values('pp-jsonb','PP-JSONB-1',$1,$2::jsonb,$3,'30000000-0000-4000-8000-000000000002',now()+interval '1 hour')`, [
      JSON.stringify([item(1)]),
      JSON.stringify({ email: 'customer@example.com', firstName: 'Test' }),
      JSON.stringify({ total: '10.00' }),
    ])

    const { rows: res } = await jsonbDb.query("select anonymize_customer_payment_evidence(array['pp-jsonb']) as n")
    assert.equal(res[0].n, 1)

    const session = (await jsonbDb.query("select form, user_id from paypal_sessions where order_number='pp-jsonb'")).rows[0]
    assert.deepEqual(session.form, { anonymized: true, reason: 'customer_erasure' })
    assert.equal(session.user_id, null)

    const snap = (await jsonbDb.query("select snapshot from payment_checkouts where order_number='pp-jsonb'")).rows[0].snapshot
    assert.equal(snap.order.shipping_state, undefined)
    assert.equal(snap.order.customer_email, undefined)
  } finally {
    await jsonbDb.close()
  }
})

