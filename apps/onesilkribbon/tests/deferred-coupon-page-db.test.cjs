const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { PGlite } = require('@electric-sql/pglite')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const manifest = [...read('supabase/migrations/MANIFEST.md')
  .matchAll(/^\|\s*\d+\s*\|\s*`([^`]+\.sql)`\s*\|/gm)].map(match => match[1])
const migrationFile = 'migrations/2026-12-18-coupon-admin-page.sql'
const NOW = '2026-12-16T00:00:00Z'
const WELCOME_CODE = 'WELCOME-' + 'A'.repeat(32)
const DELETED_DESC = 'Welcome discount（客户已删除）'

let db
const rows = async (sql, params) => (await db.query(sql, params)).rows
const row = async (sql, params) => (await rows(sql, params))[0]
const ids = new Map()

async function page(filter, q = '', limit = 30, offset = 0, now = NOW) {
  const result = await row(
    'select admin_coupon_page($1::text, $2::text, $3::int, $4::int, $5::timestamptz) as data',
    [filter, q, limit, offset, now]
  )
  return result.data
}

async function detail(id, limit = 10, offset = 0) {
  const result = await row(
    'select admin_coupon_detail($1::uuid, $2::int, $3::int) as data',
    [id, limit, offset]
  )
  return result.data
}

const couponSeeds = [
  { code: 'OSR-K8XM7PR4', description: 'Welcome discount for john_doe@example.com', active: true,
    max_uses: 1, uses_count: 1, expires_at: null, created_at: '2026-12-10T10:00:00Z' },
  { code: 'SUMMER20', description: 'Summer sale', active: true,
    max_uses: null, uses_count: 0, expires_at: null, created_at: '2026-12-10T09:00:00Z' },
  { code: 'CLAIMED-CODE', description: 'Friend promo', active: true,
    max_uses: 2, uses_count: 2, expires_at: null, created_at: '2026-12-09T10:00:00Z' },
  { code: WELCOME_CODE, description: 'Welcome discount', active: true,
    max_uses: 1, uses_count: 0, expires_at: null, created_at: '2026-12-08T10:00:00Z' },
  { code: 'SAVE-10', description: 'Save ten', active: true,
    max_uses: 5, uses_count: 1, expires_at: null, created_at: '2026-12-07T10:00:00Z' },
  { code: 'FALL-OLD', description: 'Autumn sale', active: true,
    max_uses: 3, uses_count: 1, expires_at: '2026-01-01T00:00:00Z', created_at: '2026-12-06T10:00:00Z' },
  { code: 'PAUSED', description: 'Paused promo', active: false,
    max_uses: null, uses_count: 0, expires_at: null, created_at: '2026-12-05T10:00:00Z' },
  { code: 'OSR-DELETEDX', description: DELETED_DESC, active: false,
    max_uses: 1, uses_count: 1, expires_at: null, created_at: '2026-12-04T10:00:00Z' },
  { code: 'CAPPED', description: 'Capped promo', active: true,
    max_uses: 2, uses_count: 2, expires_at: null, created_at: '2026-12-03T10:00:00Z' },
  { code: 'OSR-JOHNDOEX', description: 'Welcome discount for johnxdoe@example.com', active: true,
    max_uses: 1, uses_count: 0, expires_at: null, created_at: '2026-12-02T10:00:00Z' },
  { code: 'LEGACY-EMAIL', description: 'welcome discount for Mixed_Case@Example.com', active: true,
    max_uses: null, uses_count: 0, expires_at: null, created_at: '2026-12-01T10:00:00Z' },
]

const EXPECTED_SUMMARY = { total: 11, valid: 5, uses: 8, archived: 3 }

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
  for (const file of manifest) await db.exec(read(path.join('supabase/migrations', file)))
  // Forward migration under test is intentionally not in MANIFEST yet; running
  // it twice also verifies the migration is repeatable.
  await db.exec(read('supabase/' + migrationFile))
  await db.exec(read('supabase/' + migrationFile))

  for (const coupon of couponSeeds) {
    const inserted = await row(
      `insert into coupons(code, description, discount_type, discount_value, min_order_gbp, max_uses,
         uses_count, active, expires_at, created_at)
       values($1, $2, 'percentage', 10, 0, $3, $4, $5, $6, $7)
       returning id`,
      [coupon.code, coupon.description, coupon.max_uses, coupon.uses_count, coupon.active,
        coupon.expires_at, coupon.created_at]
    )
    ids.set(coupon.code, inserted.id)
  }

  const subscriber = await row(
    "insert into subscribers(email) values ('friend@example.com') returning id"
  )
  await db.query(
    `insert into welcome_coupon_claims(token, subscriber_id, coupon_code, email)
     values('claim-token', $1, 'CLAIMED-CODE', 'friend@example.com')`,
    [subscriber.id]
  )

  const orders = [
    { number: 'd-o1', status: 'paid', total: 20, discount: 2, created: '2026-12-05T00:00:00Z' },
    { number: 'd-o2', status: 'shipped', total: 30.50, discount: 3.05, created: '2026-12-06T00:00:00Z' },
    { number: 'd-o3', status: 'delivered', total: 49.95, discount: 5, created: '2026-12-07T00:00:00Z' },
    { number: 'd-o4', status: 'pending', total: 10, discount: 1, created: '2026-12-08T00:00:00Z' },
    { number: 'd-o5', status: 'refunded', total: 12, discount: 1.20, created: '2026-12-09T00:00:00Z' },
    { number: 'd-o6', status: 'cancelled', total: 8, discount: 0, created: '2026-12-10T00:00:00Z' },
    { number: 'd-o7', status: 'paid', total: 99, discount: 9.90, created: '2026-12-11T00:00:00Z' },
    { number: 'd-o8', status: 'paid', total: 50, discount: 5, created: '2026-12-12T00:00:00Z' },
  ]
  for (const order of orders) {
    await db.query(
      `insert into orders(order_number, customer_email, status, subtotal_gbp, discount_gbp,
         total_gbp, shipping_name, shipping_line1, shipping_city, shipping_postcode, created_at)
       values($1, 'buyer@example.com', $2, $3, $4, $3, 'Buyer', '1 Street', 'London', 'A1 1AA', $5)`,
      [order.number, order.status, order.total, order.discount, order.created]
    )
    await db.query(
      "insert into payment_checkouts(order_number, snapshot) values($1, '{}'::jsonb)",
      [order.number]
    )
  }
  const reservations = [
    ['d-o1', 'OSR-K8XM7PR4', '2026-12-10T10:00:00Z'],
    ['d-o2', 'OSR-K8XM7PR4', '2026-12-10T11:00:00Z'],
    ['d-o3', 'OSR-K8XM7PR4', '2026-12-10T12:00:00Z'],
    ['d-o4', 'OSR-K8XM7PR4', '2026-12-10T13:00:00Z'],
    ['d-o5', 'OSR-K8XM7PR4', '2026-12-10T14:00:00Z'],
    ['d-o6', 'OSR-K8XM7PR4', '2026-12-10T15:00:00Z'],
    // Reservation predates the coupon creation timestamp: excluded like details().
    ['d-o7', 'OSR-K8XM7PR4', '2026-12-09T00:00:00Z'],
    ['d-o8', 'SUMMER20', '2026-12-12T00:00:00Z'],
  ]
  for (const [orderNumber, code, createdAt] of reservations) {
    await db.query(
      'insert into checkout_reservations(order_number, coupon_code, created_at) values($1, $2, $3)',
      [orderNumber, code, createdAt]
    )
  }
})

after(async () => { await db?.close() })

test('coupon list RPC classifies, filters, paginates and summarizes in SQL', async () => {
  const current = await page('current', '', 30, 0)
  assert.equal(current.total, 8)
  assert.equal(current.page, 1)
  assert.equal(current.pageSize, 30)
  assert.equal(current.totalPages, 1)
  assert.deepEqual(current.summary, EXPECTED_SUMMARY)
  assert.deepEqual(current.coupons.map(c => c.code), [
    'SUMMER20', WELCOME_CODE, 'SAVE-10', 'FALL-OLD', 'PAUSED', 'CAPPED', 'OSR-JOHNDOEX', 'LEGACY-EMAIL',
  ])
  for (const coupon of current.coupons) {
    assert.equal(Object.hasOwn(coupon, 'code_search'), false, 'internal code_search must not leak')
    assert.equal(typeof coupon.automatic, 'boolean')
    assert.equal(typeof coupon.archived, 'boolean')
  }
  const summer = current.coupons.find(c => c.code === 'SUMMER20')
  assert.equal(summer.description, 'Summer sale')
  assert.equal(summer.automatic, false)
  assert.equal(summer.archived, false)
  assert.equal(summer.maskedEmail, '')
  const deleted = current.coupons.find(c => c.code === 'LEGACY-EMAIL')
  assert.equal(deleted.description, null, 'automatic coupons null out description in list')
  assert.equal(deleted.automatic, true)
  assert.equal(deleted.maskedEmail, 'M***@Example.com')

  const expectations = {
    all: [11, ['OSR-K8XM7PR4', 'SUMMER20', 'CLAIMED-CODE', WELCOME_CODE, 'SAVE-10', 'FALL-OLD',
      'PAUSED', 'OSR-DELETEDX', 'CAPPED', 'OSR-JOHNDOEX', 'LEGACY-EMAIL']],
    marketing: [5, ['SUMMER20', 'SAVE-10', 'FALL-OLD', 'PAUSED', 'CAPPED']],
    auto: [6, ['OSR-K8XM7PR4', 'CLAIMED-CODE', WELCOME_CODE, 'OSR-DELETEDX', 'OSR-JOHNDOEX', 'LEGACY-EMAIL']],
    used: [6, ['OSR-K8XM7PR4', 'CLAIMED-CODE', 'SAVE-10', 'FALL-OLD', 'OSR-DELETEDX', 'CAPPED']],
    expired: [1, ['FALL-OLD']],
    archived: [3, ['OSR-K8XM7PR4', 'CLAIMED-CODE', 'OSR-DELETEDX']],
    unknown: [0, []],
  }
  for (const [filter, [total, codes]] of Object.entries(expectations)) {
    const result = await page(filter, '', 30, 0)
    assert.equal(result.total, total, filter)
    assert.deepEqual(result.coupons.map(c => c.code), codes, filter)
    assert.deepEqual(result.summary, EXPECTED_SUMMARY, `${filter} summary covers all coupons`)
  }

  const autoByClaim = (await page('auto', '', 30, 0)).coupons.find(c => c.code === 'CLAIMED-CODE')
  assert.equal(autoByClaim.automatic, true, 'welcome_coupon_claims marks a coupon automatic')
  assert.equal(autoByClaim.archived, true)
  assert.equal(autoByClaim.description, null)

  const defaultFilter = await page('', '', 30, 0)
  assert.equal(defaultFilter.total, 8, 'empty filter defaults to current')
  assert.deepEqual((await page('all', '', 4, 0)).coupons.map(c => c.code).length, 4)
})

test('coupon search RPC preserves literal underscore, hyphenless codes and ranking', async () => {
  for (const q of ['john_doe@example.com', 'JOHN_DOE@EXAMPLE.COM', 'john_doe', 'john_doe@example.com,']) {
    const result = await page('all', q, 30, 0)
    assert.equal(result.total, 1, q)
    assert.deepEqual(result.coupons.map(c => c.code), ['OSR-K8XM7PR4'], q)
    assert.equal(result.coupons[0].maskedEmail, 'j***@example.com', q)
  }
  const currentSearch = await page('current', 'john_doe@example.com', 30, 0)
  assert.equal(currentSearch.total, 1)
  assert.deepEqual(currentSearch.coupons.map(c => c.code), ['OSR-K8XM7PR4'],
    'search under current includes archived welcome coupons')

  const hyphenless = await page('current', 'osrk8xm', 30, 0)
  assert.equal(hyphenless.total, 1)
  assert.deepEqual(hyphenless.coupons.map(c => c.code), ['OSR-K8XM7PR4'])
  assert.equal((await page('all', 'osr-k8xm', 30, 0)).total, 1)
  assert.equal((await page('all', 'osrk8xm', 30, 0)).total, 1)

  const mixed = await page('all', 'mixed_case@example.com', 30, 0)
  assert.deepEqual(mixed.coupons.map(c => c.code), ['LEGACY-EMAIL'])
  assert.equal((await page('all', 'friend@example.com', 30, 0)).total, 0,
    'claim email is not matched when description has no welcome email')
  assert.equal((await page('all', '%', 30, 0)).total, 0, 'percent stays literal, not a wildcard')
  assert.equal((await page('all', 'summer()', 30, 0)).total, 1, 'sanitized punctuation matches SUMMER20')
  assert.equal((await page('all', 'deletedx@example.com', 30, 0)).total, 0)
})

test('coupon list RPC paginates without changing total or summary', async () => {
  const first = await page('all', '', 4, 0)
  assert.equal(first.page, 1)
  assert.equal(first.pageSize, 4)
  assert.equal(first.total, 11)
  assert.equal(first.totalPages, 3)
  assert.deepEqual(first.coupons.map(c => c.code), ['OSR-K8XM7PR4', 'SUMMER20', 'CLAIMED-CODE', WELCOME_CODE])
  assert.deepEqual(first.summary, EXPECTED_SUMMARY)

  const second = await page('all', '', 4, 4)
  assert.equal(second.page, 2)
  assert.equal(second.total, 11)
  assert.deepEqual(second.coupons.map(c => c.code), ['SAVE-10', 'FALL-OLD', 'PAUSED', 'OSR-DELETEDX'])

  const third = await page('all', '', 4, 8)
  assert.equal(third.page, 3)
  assert.deepEqual(third.coupons.map(c => c.code), ['CAPPED', 'OSR-JOHNDOEX', 'LEGACY-EMAIL'])

  const beyond = await page('all', '', 4, 12)
  assert.equal(beyond.page, 4)
  assert.equal(beyond.total, 11)
  assert.equal(beyond.totalPages, 3)
  assert.deepEqual(beyond.coupons, [])
  assert.deepEqual(beyond.summary, EXPECTED_SUMMARY)

  const archived = await page('archived', '', 2, 2)
  assert.equal(archived.total, 3)
  assert.equal(archived.totalPages, 2)
  assert.equal(archived.page, 2)
  assert.deepEqual(archived.coupons.map(c => c.code), ['OSR-DELETEDX'])

  const earlier = await page('expired', '', 30, 0, '2025-12-01T00:00:00Z')
  assert.deepEqual(earlier.coupons, [], 'expiry follows the supplied now timestamp')
  const earlierSummary = await page('all', '', 30, 0, '2025-12-01T00:00:00Z')
  assert.equal(earlierSummary.summary.valid, 6, 'FALL-OLD is still valid before its expiry')
})

test('coupon detail RPC paginates linked orders and aggregates paid stats in SQL', async () => {
  const first = await detail(ids.get('OSR-K8XM7PR4'), 2, 0)
  assert.equal(first.email, 'john_doe@example.com')
  assert.equal(first.total, 6)
  assert.deepEqual(first.stats, { paid: 3, sales: 100.45, discounts: 10.05 })
  assert.deepEqual(first.orders.map(o => o.order_number), ['d-o6', 'd-o5'])
  assert.deepEqual(Object.keys(first.orders[0]).sort(),
    ['created_at', 'discount_gbp', 'order_number', 'status', 'total_gbp'])
  assert.equal(Object.hasOwn(first.orders[0], 'customer_email'), false)

  const second = await detail(ids.get('OSR-K8XM7PR4'), 2, 2)
  assert.deepEqual(second.orders.map(o => o.order_number), ['d-o4', 'd-o3'])
  assert.equal(second.total, 6)
  assert.deepEqual(second.stats, { paid: 3, sales: 100.45, discounts: 10.05 })

  const third = await detail(ids.get('OSR-K8XM7PR4'), 2, 4)
  assert.deepEqual(third.orders.map(o => o.order_number), ['d-o2', 'd-o1'])
  assert.equal(Number(third.orders.find(o => o.order_number === 'd-o2').total_gbp), 30.5)
  assert.equal(Number(third.orders.find(o => o.order_number === 'd-o1').discount_gbp), 2)
  assert.equal(third.total, 6)

  const beyond = await detail(ids.get('OSR-K8XM7PR4'), 2, 6)
  assert.deepEqual(beyond.orders, [])
  assert.equal(beyond.total, 6)
  assert.deepEqual(beyond.stats, { paid: 3, sales: 100.45, discounts: 10.05 })

  const marketing = await detail(ids.get('SUMMER20'), 10, 0)
  assert.deepEqual(marketing.stats, { paid: 1, sales: 50, discounts: 5 })
  assert.deepEqual(marketing.orders.map(o => o.order_number), ['d-o8'])

  const noOrders = await detail(ids.get('SAVE-10'), 10, 0)
  assert.equal(noOrders.email, '')
  assert.equal(noOrders.total, 0)
  assert.deepEqual(noOrders.orders, [])
  assert.deepEqual(noOrders.stats, { paid: 0, sales: 0, discounts: 0 })

  const mixedCase = await detail(ids.get('LEGACY-EMAIL'), 10, 0)
  assert.equal(mixedCase.email, 'Mixed_Case@Example.com')
  assert.equal((await detail(ids.get('OSR-DELETEDX'), 10, 0)).email, '')

  await assert.rejects(detail('00000000-0000-4000-8000-000000000000'), /Coupon not found/)
})

test('coupon RPCs are service_role-only security definer functions', async () => {
  for (const [role, signature, expected] of [
    ['anon', 'admin_coupon_page(text,text,integer,integer,timestamptz)', false],
    ['authenticated', 'admin_coupon_page(text,text,integer,integer,timestamptz)', false],
    ['service_role', 'admin_coupon_page(text,text,integer,integer,timestamptz)', true],
    ['anon', 'admin_coupon_detail(uuid,integer,integer)', false],
    ['authenticated', 'admin_coupon_detail(uuid,integer,integer)', false],
    ['service_role', 'admin_coupon_detail(uuid,integer,integer)', true],
  ]) {
    const result = await row('select has_function_privilege($1, $2, \'EXECUTE\') as ok', [role, signature])
    assert.equal(result.ok, expected, `${role} ${signature}`)
  }
  const functions = await rows(`
    select p.proname, p.prosecdef, p.proconfig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('admin_coupon_page', 'admin_coupon_detail')
    order by p.proname
  `)
  assert.equal(functions.length, 2)
  for (const fn of functions) {
    assert.equal(fn.prosecdef, true)
    assert.ok((fn.proconfig || []).some(setting => /^search_path=/.test(setting)), fn.proname)
  }
  const index = await row(`select indexname from pg_indexes
    where schemaname='public' and tablename='coupons' and indexname='coupons_created_at_id_idx'`)
  assert.ok(index, 'ordered coupon listing index exists')
})
