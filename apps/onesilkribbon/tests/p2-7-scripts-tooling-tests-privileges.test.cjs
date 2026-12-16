const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { PGlite } = require('@electric-sql/pglite')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, 'supabase', file), 'utf8')
const migrations = [...read('migrations/MANIFEST.md')
  .matchAll(/^\|\s*\d+\s*\|\s*`([^`]+\.sql)`\s*\|/gm)].map(match => match[1])

let db
const rows = async sql => (await db.query(sql)).rows

before(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema auth;
    create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb);
    create or replace function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
  `)
  await db.exec(read('schema.sql'))
  for (const file of migrations) {
    await db.exec(read(path.join('migrations', file)))
  }
})

after(async () => { await db?.close() })

test('customer views and admin RPCs are inaccessible to anonymous and authenticated clients', async () => {
  const result = await rows(`select
    has_table_privilege('anon','customer_summary','select') as anon_summary,
    has_table_privilege('authenticated','customer_summary','select') as user_summary,
    has_table_privilege('service_role','customer_summary','select') as server_summary,
    has_table_privilege('anon','customer_directory','select') as anon_directory,
    has_table_privilege('authenticated','customer_directory','select') as user_directory,
    has_table_privilege('service_role','customer_directory','select') as server_directory,
    has_function_privilege('anon','public.admin_dashboard()','execute') as anon_dashboard,
    has_function_privilege('authenticated','public.admin_dashboard()','execute') as user_dashboard,
    has_function_privilege('service_role','public.admin_dashboard()','execute') as server_dashboard,
    has_function_privilege('anon','public.admin_paid_dashboard()','execute') as anon_paid,
    has_function_privilege('authenticated','public.admin_paid_dashboard()','execute') as user_paid,
    has_function_privilege('service_role','public.admin_paid_dashboard()','execute') as server_paid,
    has_function_privilege('anon','public.archive_tracking_events(uuid,jsonb)','execute') as anon_archive,
    has_function_privilege('authenticated','public.archive_tracking_events(uuid,jsonb)','execute') as user_archive,
    has_function_privilege('service_role','public.archive_tracking_events(uuid,jsonb)','execute') as server_archive
  `)
  assert.deepEqual(result[0], {
    anon_summary: false, user_summary: false, server_summary: true,
    anon_directory: false, user_directory: false, server_directory: true,
    anon_dashboard: false, user_dashboard: false, server_dashboard: true,
    anon_paid: false, user_paid: false, server_paid: true,
    anon_archive: false, user_archive: false, server_archive: true,
  })
})

test('admin_paid_dashboard buckets paid revenue by paid_at rather than created_at', async () => {
  await db.exec(`
    insert into orders(order_number,customer_email,status,subtotal_gbp,total_gbp,payment_method,
      shipping_name,shipping_line1,shipping_city,shipping_postcode,created_at,paid_at) values
      ('PAID-RECENT','a@example.test','paid',11,11,'stripe','A','1 St','London','A1 1AA',now()-interval '20 days',now()-interval '2 days'),
      ('PAID-OLD','a@example.test','paid',22,22,'stripe','B','1 St','London','A1 1AA',now()-interval '1 day',now()-interval '10 days'),
      ('PENDING-NOW','a@example.test','pending',99,99,'stripe','C','1 St','London','A1 1AA',now(),null);
  `)
  const data = (await rows('select admin_paid_dashboard() as data'))[0].data
  assert.equal(data.salesBasis, 'paid')
  assert.deepEqual(data.sales.d7, { revenue: 11, orders: 1 })
  assert.deepEqual(data.sales.d30, { revenue: 33, orders: 2 })
  assert.deepEqual(data.sales.all, { revenue: 33, orders: 2 })
})

test('dashboard route prefers admin_paid_dashboard when the RPC exists', async () => {
  const payload = { todo: { toShip: 1 }, sales: { today: { revenue: 12, orders: 1 } }, salesBasis: 'paid', productsActive: 1, recent: [] }
  const calls = []
  const load = (file, bindings, name) => {
    const source = fs.readFileSync(path.join(root, file), 'utf8')
      .replace(/^import .*$/gm, '')
      .replace(/^export async function/gm, 'async function')
      .replace(/^export (?=const |function )/gm, '')
    return new Function(...Object.keys(bindings), source + `;return ${name}`)(...Object.values(bindings))
  }
  const GET = load('admin/api/dashboard.js', {
    isMissingRpc: error => error?.code === 'PGRST202',
    supabaseAdmin: {
      rpc: async name => {
        calls.push(name)
        if (name === 'admin_paid_dashboard') return { data: payload, error: null }
        throw new Error('must not fall back when admin_paid_dashboard succeeds')
      },
    },
    verifyAdmin: async () => ({ email: 'owner@example.test' }),
    errorResponse: (error, options) => Response.json({ error: error?.message || 'error', tag: options?.tag }, { status: 500 }),
  }, 'GET')
  const response = await GET()
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), payload)
  assert.deepEqual(calls, ['admin_paid_dashboard'])
})
