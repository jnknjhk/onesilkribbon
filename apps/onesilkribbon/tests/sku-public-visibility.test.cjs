const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { PGlite } = require('@electric-sql/pglite')
const fs = require('node:fs')
const path = require('node:path')

let db
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
const visible = async role => {
  await db.exec(`set role ${role}`)
  try {
    return (await db.query('select sku_code from product_skus order by sku_code')).rows.map(row => row.sku_code)
  } finally {
    await db.exec('reset role')
  }
}

before(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb);
    create or replace function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
  `)
  await db.exec(read('supabase/schema.sql'))
  const migration = read('supabase/migrations/2026-11-30-sku-public-visibility.sql')
  await db.exec(migration)
  await db.exec(migration)
  await db.exec(`
    insert into products(id,name,slug,collection,is_active) values
      ('60000000-0000-4000-8000-000000000001','Active','active','fine-silk-ribbons',true),
      ('60000000-0000-4000-8000-000000000002','Hidden','hidden','fine-silk-ribbons',false);
    insert into product_skus(id,product_id,sku_code,colour,colour_hex,price_gbp,stock_qty,is_active) values
      ('61000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000001','ACTIVE-SKU','Pink','#fff',10,5,true),
      ('61000000-0000-4000-8000-000000000002','60000000-0000-4000-8000-000000000001','DISABLED-SKU','Pink','#fff',10,5,false),
      ('61000000-0000-4000-8000-000000000003','60000000-0000-4000-8000-000000000002','HIDDEN-PRODUCT-SKU','Pink','#fff',10,5,true);
  `)
})

after(async () => { await db?.close() })

test('anonymous catalogue reads exclude SKUs whose parent product is off sale', async () => {
  assert.deepEqual(await visible('anon'), ['ACTIVE-SKU'])
})

test('signed-in customers see the same public catalogue as anonymous visitors', async () => {
  assert.deepEqual(await visible('authenticated'), ['ACTIVE-SKU'])
})

test('the back office and service role retain full inventory history including hidden SKUs', async () => {
  assert.deepEqual(await visible('service_role'), ['ACTIVE-SKU', 'DISABLED-SKU', 'HIDDEN-PRODUCT-SKU'])
})

test('the public read policy is scoped to both anon and authenticated roles', async () => {
  const { rows } = await db.query(`select roles, qual from pg_policies
    where schemaname='public' and tablename='product_skus' and policyname='Public read skus'`)
  assert.equal(rows.length, 1)
  assert.deepEqual(rows[0].roles, ['anon', 'authenticated'])
  assert.match(rows[0].qual, /products/)
  assert.match(rows[0].qual, /is_active/)
})
