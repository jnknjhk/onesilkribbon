const { test } = require('node:test')
const assert = require('node:assert/strict')
const { PGlite } = require('@electric-sql/pglite')
const fs = require('node:fs')
const path = require('node:path')
const read = name => fs.readFileSync(path.join(__dirname, '../supabase', name), 'utf8')

test('v1 migration preserves data, isolates costs and captures only the first paid transition', async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth; create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb);
      create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
    `)
    await db.exec(read('schema.sql'))
    const row = async q => (await db.query(q)).rows[0]
    const { id } = await row("insert into products(name,slug,collection) values ('Fabric','sample','silk-fabric') returning id")
    const sku = (await row(`insert into product_skus(product_id,sku_code,colour,colour_hex,price_gbp) values ('${id}','R','Blue','#123456',15) returning id`)).id
    const legacy = JSON.stringify({ revision: 'original', model: { rate: '9', costs: { [sku]: '15.20' } } })
    await db.query("insert into settings(key,value) values ('admin_profit_v1',$1),('other','not-json')", [legacy])
    await db.exec(`insert into orders(order_number,customer_email,status,subtotal_gbp,total_gbp,shipping_name,shipping_line1,shipping_city,shipping_postcode,created_at)
      values ('old','a@example.org','paid',10,10,'A','A','A','A',now()-interval '10 days'),
             ('new','a@example.org','pending',20,20,'A','A','A','A',now()-interval '8 days');
      insert into order_items(order_id,sku_id,product_name,sku_description,quantity,unit_price_gbp,line_total_gbp)
        select id,'${sku}','Fabric','Blue',1,20,20 from orders where order_number='new';`)
    await db.exec(read('migrations/2026-12-13-admin-profit.sql'))
    assert.equal((await row("select value from settings where key='admin_profit_v1'")).value, legacy)
    assert.equal((await row('select admin_profit_model() as data')).data.model.costs[sku], '15.20')
    assert.equal((await row('select count(*) as n from admin_order_costs')).n, 0)
    assert.equal((await row("select has_table_privilege('anon','admin_order_costs','SELECT') as ok")).ok, false)
    assert.equal((await row("select has_function_privilege('authenticated','admin_profit_model()','EXECUTE') as ok")).ok, false)
    await db.exec("update orders set status='paid',paid_at=now() where order_number='new'")
    assert.equal((await row('select admin_paid_dashboard() as data')).data.sales.today.revenue, 20)
    await db.query("update settings set value=$1 where key='admin_profit_v1'", [legacy.replace('15.20','28.40')])
    assert.equal((await row('select admin_profit_model() as data')).data.model.costs[sku], '28.40')
    await db.exec("update orders set status='shipped' where order_number='new'; update orders set status='paid' where order_number='new'")
    assert.equal((await row('select snapshot from admin_order_costs')).snapshot.items[0].cost, '15.20')
    assert.equal((await row('select count(*) as n from admin_order_costs')).n, 1)
    await db.query("update settings set value=$1 where key='admin_profit_v1'", [JSON.stringify({ model: { costs: {} } })])
    assert.deepEqual((await row('select admin_profit_model() as data')).data.model.costs, {})
  } finally { await db.close() }
})
