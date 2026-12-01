const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { PGlite } = require('@electric-sql/pglite')
const { createHmac, createHash } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
function load(file, bindings, exported) {
  const source = read(file).replace(/^import .*$/gm, '').replace(/^export (?=const |function |async function)/gm, '')
  return new Function(...Object.keys(bindings), source + `;return ${exported}`)(...Object.values(bindings))
}
const migrations = [...read('supabase/migrations/MANIFEST.md')
  .matchAll(/^\|\s*\d+\s*\|\s*`([^`]+\.sql)`\s*\|/gm)].map(match => match[1])
process.env.STRIPE_SECRET_KEY = 'sk_test_claim_race'
const scope = createHash('sha256').update(process.env.STRIPE_SECRET_KEY).digest('hex')

let db
const product = '92000000-0000-4000-8000-000000000001'
const sku = '92000000-0000-4000-8000-000000000002'
const item = { skuId: sku, productId: product, name: 'Silk', skuDesc: '7mm', qty: 2, price: 10 }

function admin(db) {
  const run = async (sql, params) => {
    try { return { rows: (await db.query(sql, params)).rows, error: null } }
    catch (error) { return { rows: [], error } }
  }
  return {
    from(table) {
      const filters = []
      let columns = '*'
      let orderBy = null
      let limit = null
      const exec = () => {
        let sql = `select ${columns} from public.${table}`
        if (filters.length) {
          sql += ' where ' + filters.map((filter, index) => `${filter.column} = $${index + 1}`).join(' and ')
        }
        if (orderBy) sql += ` order by ${orderBy.column} ${orderBy.ascending ? 'asc' : 'desc'}`
        if (limit != null) sql += ` limit ${limit}`
        return run(sql, filters.map(filter => filter.value))
      }
      const q = {
        select(value = '*') { columns = value; return q },
        eq(column, value) { filters.push({ column, value }); return q },
        order(column, { ascending = true } = {}) { orderBy = { column, ascending }; return q },
        limit(value) { limit = value; return q },
        maybeSingle: async () => { const result = await exec(); return { data: result.rows[0] || null, error: result.error } },
        then: (resolve, reject) => exec()
          .then(result => ({ data: result.error ? null : result.rows, error: result.error }))
          .then(resolve, reject),
      }
      return q
    },
    async rpc(name, args) {
      if (name === 'release_unstarted_stripe_checkout') {
        return run('select release_unstarted_stripe_checkout($1) data', [args.p_order_number])
      }
      return { data: null, error: new Error(`Unhandled RPC ${name}`) }
    },
  }
}

function shippedHarness(adapter) {
  const { checkoutClaimActive } = load('lib/checkout-requests.js', {
    createHmac, supabaseAdmin: adapter,
  }, '({ checkoutClaimActive })')
  const { recoverStripeCheckout } = load('lib/stripe-reservations.js', {
    Stripe: class {},
    createHash,
    supabaseAdmin: adapter,
    recordPayment: async () => {},
    completeOrder: async provider => { throw new Error('unexpected completion ' + provider) },
    deliverNotifications: async () => {},
    checkoutClaimActive,
  }, '({ recoverStripeCheckout })')
  return recoverStripeCheckout
}

const orderHeader = number => ({
  order_number: number, customer_email: 'race@example.com',
  subtotal_gbp: '20', shipping_gbp: '0', discount_gbp: '0', total_gbp: '20',
  shipping_name: 'Race Customer', shipping_line1: '1 Street', shipping_city: 'London',
  shipping_postcode: 'A1 1AA', shipping_country: 'GB', payment_method: 'stripe',
})

async function prepare(number) {
  await db.query(`select prepare_stripe_checkout(
    $1::jsonb,$2::jsonb,now()+interval '45 minutes',$3)`,
  [JSON.stringify(orderHeader(number)), JSON.stringify([item]), scope])
}
async function claim(key, number, ageMinutes) {
  const updatedAt = new Date(Date.now() - ageMinutes * 60 * 1000).toISOString()
  await db.query(`insert into checkout_requests(request_key,order_number,updated_at)
    values($1,$2,$3::timestamptz)`, [key, number, updatedAt])
}
const stock = async () => Number((await db.query('select stock_qty from product_skus where id=$1', [sku])).rows[0].stock_qty)
const order = async number => (await db.query('select status from orders where order_number=$1', [number])).rows[0]
const reservation = async number => (await db.query('select state from checkout_reservations where order_number=$1', [number])).rows[0]
const attempt = async number => (await db.query('select provider_started_at from stripe_checkout_attempts where order_number=$1', [number])).rows[0]

before(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb);
    create or replace function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
  `)
  await db.exec(read('supabase/schema.sql'))
  for (const file of migrations) await db.exec(read(path.join('supabase/migrations', file)))
  await db.query("insert into products(id,name,slug,collection) values($1,'Silk','claim-race-test','silk-fabric')", [product])
  await db.query(`insert into product_skus(id,product_id,sku_code,colour,colour_hex,price_gbp,stock_qty)
    values($1,$2,'claim-race-sku','Ivory','#ffffff',10,100)`, [sku, product])
})
after(async () => { await db?.close() })

test('a recovery cannot release an order while the checkout claim is still live', async () => {
  const number = 'claim-live'
  const initial = await stock()
  await prepare(number)
  await claim('claim-live-key', number, 0)

  const recover = shippedHarness(admin(db))
  const result = await recover(number, { stripe: { checkout: { sessions: {
    retrieve: async () => { throw new Error('must not query Stripe') },
    list: async () => { throw new Error('must not query Stripe') },
  } } } })

  assert.equal(result.status, 'unknown')
  assert.equal((await order(number)).status, 'pending')
  assert.equal(await stock(), initial - 2)
  assert.equal((await reservation(number)).state, 'active')
  assert.equal((await attempt(number)).provider_started_at, null)
  assert.equal((await db.query('select count(*)::int n from orders where order_number=$1', [number])).rows[0].n, 1)
})

test('the first request can continue after the recovery declined to take over', async () => {
  const number = 'claim-continues'
  const initial = await stock()
  await prepare(number)
  await claim('claim-continues-key', number, 0)

  const recover = shippedHarness(admin(db))
  assert.equal((await recover(number, { stripe: { checkout: { sessions: {} } } })).status, 'unknown')

  // The original request now starts its provider call.
  await db.query('select begin_stripe_creation($1)', [number])
  assert.ok((await attempt(number)).provider_started_at)
  assert.equal((await reservation(number)).state, 'active')
  assert.equal(await stock(), initial - 2)
})

test('a genuinely interrupted preparation is released and restarted after the claim expires', async () => {
  const number = 'claim-expired'
  const initial = await stock()
  await prepare(number)
  await claim('claim-expired-key', number, 5)

  const recover = shippedHarness(admin(db))
  const result = await recover(number, { stripe: { checkout: { sessions: {} } } })

  assert.equal(result.status, 'restart')
  assert.equal((await order(number)).status, 'cancelled')
  assert.equal((await reservation(number)).state, 'released')
  assert.equal(await stock(), initial)
})

test('the database release guard refuses a live claim and accepts an expired one', async () => {
  const number = 'claim-guard'
  const initial = await stock()
  await prepare(number)
  await claim('claim-guard-key', number, 0)

  await assert.rejects(
    db.query('select release_unstarted_stripe_checkout($1)', [number]),
    /still holds this preparation/)
  assert.equal((await reservation(number)).state, 'active')
  assert.equal(await stock(), initial - 2)

  await db.query(`update checkout_requests set updated_at=now()-interval '5 minutes'
    where order_number=$1`, [number])
  await assert.doesNotReject(db.query('select release_unstarted_stripe_checkout($1)', [number]))
  assert.equal((await order(number)).status, 'cancelled')
  assert.equal((await reservation(number)).state, 'released')
  assert.equal(await stock(), initial)

  // Once released, the stale first request cannot start a payable session.
  await assert.rejects(
    db.query('select begin_stripe_creation($1)', [number]),
    /no longer creatable/)
})
