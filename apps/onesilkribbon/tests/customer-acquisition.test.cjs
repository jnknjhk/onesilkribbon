const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { PGlite } = require('@electric-sql/pglite')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const migrations = [...read('supabase/migrations/MANIFEST.md')
  .matchAll(/^\|\s*\d+\s*\|\s*`([^`]+\.sql)`\s*\|/gm)].map(m => m[1])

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
  await db.exec(read('supabase/schema.sql'))
  for (const file of migrations) {
    await db.exec(read(path.join('supabase/migrations', file)))
  }
})

after(async () => { await db?.close() })

test('migration 70 is repeatable and locks new tables and RPC to service_role', async () => {
  await db.exec(read('supabase/migrations/2026-12-24-customer-acquisition-and-enquiries.sql'))

  const privs = (await rows(`select
    has_table_privilege('anon','contact_enquiries','select') as anon_enq,
    has_table_privilege('authenticated','contact_enquiries','select') as user_enq,
    has_table_privilege('service_role','contact_enquiries','insert') as srv_enq,
    has_table_privilege('anon','customer_acquisitions','select') as anon_acq,
    has_table_privilege('authenticated','customer_acquisitions','select') as user_acq,
    has_table_privilege('service_role','customer_acquisitions','insert') as srv_acq,
    has_table_privilege('anon','customer_directory','select') as anon_dir,
    has_table_privilege('authenticated','customer_directory','select') as user_dir,
    has_table_privilege('service_role','customer_directory','select') as srv_dir,
    has_function_privilege('anon','public.record_customer_acquisition(text,text,text,text,text,text,text,text,text,text,timestamptz)','execute') as anon_rpc,
    has_function_privilege('authenticated','public.record_customer_acquisition(text,text,text,text,text,text,text,text,text,text,timestamptz)','execute') as user_rpc,
    has_function_privilege('service_role','public.record_customer_acquisition(text,text,text,text,text,text,text,text,text,text,timestamptz)','execute') as srv_rpc
  `))[0]

  assert.deepEqual(privs, {
    anon_enq: false, user_enq: false, srv_enq: true,
    anon_acq: false, user_acq: false, srv_acq: true,
    anon_dir: false, user_dir: false, srv_dir: true,
    anon_rpc: false, user_rpc: false, srv_rpc: true,
  })
})

test('customer_directory computes earliest entry time, entry source, contact enquiries and traffic channel', async () => {
  await db.exec(`
    insert into subscribers(email, source, status, verified, created_at) values
      ('popup@example.test', 'welcome_popup', 'active', true, '2026-12-01T10:00:00Z'),
      ('home@example.test', 'home_newsletter', 'active', true, '2026-12-02T10:00:00Z');
    insert into orders(order_number, customer_email, status, subtotal_gbp, total_gbp,
      shipping_name, shipping_line1, shipping_city, shipping_postcode, shipping_country, phone, created_at, paid_at) values
      ('OSR-1001', 'popup@example.test', 'paid', 40, 40, 'Popup Buyer', '1 High St', 'London', 'SW1A 1AA', 'GB', '+447700900111', '2026-12-05T12:00:00Z', '2026-12-05T12:01:00Z'),
      ('OSR-1002', 'guest@example.test', 'paid', 25, 25, 'Guest Buyer', '2 High St', 'Bath', 'BA1 1AA', 'GB', '+447700900222', '2026-12-06T09:30:00Z', '2026-12-06T09:31:00Z');
    insert into contact_enquiries(email, name, subject, message, created_at) values
      ('enq@example.test', 'Studio Florist', 'Wholesale ribbons', 'Looking for 50mm silk ribbons', '2026-12-10T15:00:00Z');
  `)

  // Record direct first, then upgrade to external attribution while preserving first entry_source
  await db.query(
    `select record_customer_acquisition($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    ['popup@example.test', 'welcome_popup', 'direct', null, null, null, null, null, null, '/collections/silk-ribbons', '2026-12-01T10:00:00Z']
  )
  await db.query(
    `select record_customer_acquisition($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    ['popup@example.test', 'checkout', 'instagram', 'instagram', 'social', 'winter_launch', null, null, 'instagram.com', '/checkout', '2026-12-05T12:00:00Z']
  )
  // Subsequent external event must NOT overwrite instagram
  await db.query(
    `select record_customer_acquisition($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    ['popup@example.test', 'checkout', 'google', 'google', 'organic', null, null, null, 'google.co.uk', '/', '2026-12-08T12:00:00Z']
  )
  await db.query(
    `select record_customer_acquisition($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    ['enq@example.test', 'contact', 'google', null, null, null, null, null, 'google.co.uk', '/wholesale', '2026-12-10T15:00:00Z']
  )

  const list = Object.fromEntries((await rows(`
    select email, name, entry_source, traffic_channel, utm_campaign, referrer_host, landing_path,
           enquiries, orders, paid_orders, order_numbers, phone, first_seen_at
      from customer_directory
     where email in ('popup@example.test','home@example.test','guest@example.test','enq@example.test')
  `)).map(r => [r.email, r]))

  assert.equal(list['popup@example.test'].entry_source, 'welcome_popup')
  assert.equal(list['popup@example.test'].traffic_channel, 'instagram')
  assert.equal(list['popup@example.test'].utm_campaign, 'winter_launch')
  assert.equal(list['popup@example.test'].landing_path, '/collections/silk-ribbons')
  assert.equal(list['popup@example.test'].order_numbers, 'OSR-1001')
  assert.equal(list['popup@example.test'].phone, '+447700900111')
  assert.equal(new Date(list['popup@example.test'].first_seen_at).toISOString(), '2026-12-01T10:00:00.000Z')

  assert.equal(list['home@example.test'].entry_source, 'home_newsletter')
  assert.equal(list['home@example.test'].traffic_channel, null)

  assert.equal(list['guest@example.test'].entry_source, 'checkout')
  assert.equal(list['guest@example.test'].paid_orders, 1)

  assert.equal(list['enq@example.test'].entry_source, 'contact')
  assert.equal(list['enq@example.test'].name, 'Studio Florist')
  assert.equal(list['enq@example.test'].enquiries, 1)
  assert.equal(list['enq@example.test'].traffic_channel, 'google')
  assert.equal(list['enq@example.test'].referrer_host, 'google.co.uk')
})

test('GDPR erasure removes contact_enquiries and customer_acquisitions for the erased customer only', async () => {
  await db.query("select admin_erase_customer_data('ENQ@EXAMPLE.TEST', '{}'::uuid[], '{}'::text[])")

  const remainingEnq = await rows("select email from contact_enquiries order by email")
  assert.deepEqual(remainingEnq, [])

  const remainingAcq = await rows("select email from customer_acquisitions order by email")
  assert.deepEqual(remainingAcq, [{ email: 'popup@example.test' }])

  const dir = await rows("select email from customer_directory where email = 'enq@example.test'")
  assert.deepEqual(dir, [])
})

test('attribution helpers classify channels and strip private/self referrers and query strings', () => {
  const source = read('lib/attribution.js')
    .replace(/^import .*$/gm, '')
    .replace(/^export (?=const |function )/gm, '')
  const mod = new Function('hasConsented', source + ';return { deriveTrafficChannel, normalizeReferrerHost, normalizeLandingPath, sanitizeAttribution }')(() => false)

  assert.equal(mod.deriveTrafficChannel({ utm_source: 'google', utm_medium: 'cpc' }), 'google_ads')
  assert.equal(mod.deriveTrafficChannel({ referrer_host: 'www.google.co.uk' }), 'google')
  assert.equal(mod.deriveTrafficChannel({ referrer_host: 'https://l.instagram.com/p/abc?secret=1' }), 'instagram')
  assert.equal(mod.deriveTrafficChannel({ referrer_host: 'https://www.pinterest.co.uk/pin/123/' }), 'pinterest')
  assert.equal(mod.deriveTrafficChannel({ referrer_host: 'https://www.tiktok.com/@user' }), 'tiktok')
  assert.equal(mod.deriveTrafficChannel({ utm_medium: 'email' }), 'email')
  assert.equal(mod.deriveTrafficChannel({ referrer_host: 'https://bridalblog.co.uk/article' }), 'referral')
  assert.equal(mod.deriveTrafficChannel({ landing_path: '/collections/silk-ribbons' }), 'direct')

  assert.equal(mod.normalizeReferrerHost('https://www.onesilkribbon.com/about'), null)
  assert.equal(mod.normalizeReferrerHost('https://checkout.stripe.com/pay/cs_test'), null)
  assert.equal(mod.normalizeReferrerHost('https://accounts.google.com/o/oauth2'), null)
  assert.equal(mod.normalizeLandingPath('https://onesilkribbon.com/collections/silk-ribbons?utm_source=ig#top'), '/collections/silk-ribbons')
})

test('admin customers API supports entry/channel/date filters and contact-only customer detail', async () => {
  const filters = []
  const orders = []
  const supabaseAdmin = {
    from(table) {
      const q = {
        select: () => q,
        neq: () => q,
        or: () => q,
        not: () => q,
        is: (col, val) => { filters.push(['is', table, col, val]); return q },
        eq: (col, val) => { filters.push(['eq', table, col, val]); return q },
        gt: (col, val) => { filters.push(['gt', table, col, val]); return q },
        gte: (col, val) => { filters.push(['gte', table, col, val]); return q },
        lte: (col, val) => { filters.push(['lte', table, col, val]); return q },
        ilike: () => q,
        order: (col, opts) => { orders.push([table, col, opts]); return q },
        range: () => q,
        limit: () => q,
        maybeSingle: async () => {
          if (table === 'customer_acquisitions') {
            return {
              data: {
                entry_source: 'contact', channel: 'pinterest', referrer_host: 'pinterest.com',
                landing_path: '/wholesale', captured_at: '2026-12-24T10:00:00Z',
              },
              error: null,
            }
          }
          return { data: null, error: null }
        },
        then: (resolve, reject) => {
          let data = []
          if (table === 'customer_directory') {
            data = [{
              email: 'studio@example.test', name: 'Florist', orders: 0, paid_orders: 0, spent: '0',
              user_id: null, has_account: false, subscribed: false, enquiries: 1,
              first_seen_at: '2026-12-24T10:00:00Z', entry_source: 'contact', traffic_channel: 'pinterest',
            }]
          } else if (table === 'contact_enquiries') {
            data = [{ id: 'e1', name: 'Florist', subject: 'Wholesale', message: 'Hello', created_at: '2026-12-24T10:00:00Z' }]
          }
          return Promise.resolve({ data, error: null, count: data.length }).then(resolve, reject)
        },
      }
      return q
    },
  }

  const source = read('admin/api/customers.js').replace(/^import .*$/gm, '').replace(/^export /gm, '')
  const { GET } = new Function(
    'supabaseAdmin', 'verifyAdmin', 'errorResponse', 'cleanSearch', 'escapeLike', 'pageRange',
    'planErasure', 'eraseCustomer', 'ERASED_EMAIL', 'recordAdminAction', 'auditEmail',
    source + ';return { GET }'
  )(
    supabaseAdmin,
    async () => ({ email: 'admin@example.test' }),
    (err, opts) => Response.json({ error: err?.message || 'err', tag: opts?.tag }, { status: 500 }),
    v => v || '',
    v => String(v || ''),
    () => ({ page: 1, pageSize: 30, from: 0, to: 29 }),
    async () => ({}),
    async () => ({ ok: true }),
    'deleted-customer@invalid',
    async () => {},
    v => v,
  )

  const listRes = await GET(new Request('https://onesilkribbon.test/api/admin/customers?entry=contact&channel=pinterest&from=2026-12-01&to=2026-12-24'))
  assert.equal(listRes.status, 200)
  const listBody = await listRes.json()
  assert.equal(listBody.customers[0].entrySource, 'contact')
  assert.equal(listBody.customers[0].trafficChannel, 'pinterest')
  assert.ok(orders.some(([t, col]) => t === 'customer_directory' && col === 'first_seen_at'))
  assert.ok(filters.some(f => f[0] === 'eq' && f[2] === 'entry_source' && f[3] === 'contact'))
  assert.ok(filters.some(f => f[0] === 'eq' && f[2] === 'traffic_channel' && f[3] === 'pinterest'))
  assert.ok(filters.some(f => f[0] === 'gte' && f[2] === 'first_seen_at' && f[3] === '2026-12-01T00:00:00.000Z'))

  const detailRes = await GET(new Request('https://onesilkribbon.test/api/admin/customers?email=studio@example.test'))
  assert.equal(detailRes.status, 200)
  const detailBody = await detailRes.json()
  assert.equal(detailBody.customer.entrySource, 'contact')
  assert.equal(detailBody.customer.enquiries, 1)
  assert.equal(detailBody.enquiries.length, 1)
  assert.equal(detailBody.customer.acquisition.channel, 'pinterest')
  assert.ok(detailBody.timeline.some(ev => ev.type === 'contact'))
  assert.ok(detailBody.timeline.some(ev => ev.type === 'acquisition'))
})
