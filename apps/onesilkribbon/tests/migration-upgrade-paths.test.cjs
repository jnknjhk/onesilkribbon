const { test } = require('node:test')
const assert = require('node:assert/strict')
const { PGlite } = require('@electric-sql/pglite')
const fs = require('node:fs')
const path = require('node:path')

const read = file => fs.readFileSync(path.join(__dirname, '..', 'supabase', file), 'utf8')
const migrations = [...read('migrations/MANIFEST.md')
  .matchAll(/^\|\s*\d+\s*\|\s*`([^`]+\.sql)`\s*\|/gm)].map(match => match[1])
const refundFix = '2026-12-01-refund-evidence-dedup.sql'
const trackingBase = '2026-11-30-tracking-archive-integrity.sql'
const before = file => migrations.slice(0, migrations.indexOf(file))

async function boot(files) {
  const db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb);
    create or replace function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
  `)
  await db.exec(read('schema.sql'))
  for (const file of files) await db.exec(read(path.join('migrations', file)))
  return db
}
const rows = async (db, sql, params) => (await db.query(sql, params)).rows
const insertOrder = (db, number, status) => db.query(`insert into orders(
  order_number,customer_email,status,subtotal_gbp,total_gbp,payment_method,
  shipping_name,shipping_line1,shipping_city,shipping_postcode)
  values($1,'upgrade@example.com',$2,20,20,'paypal','Buyer','1 St','London','A1 1AA')`, [number, status])
const recordRefund = (db, id, order, paymentId, amount, evidence = {}) => db.query(`select record_external_refund(
  'paypal',$1,$2,$3,$4,'GBP',false,$5::jsonb)`, [id, order, paymentId, amount, JSON.stringify(evidence)])

test('upgrade keeps successive legacy checkpoints from being promoted to a full refund', async () => {
  const db = await boot(before(refundFix))
  try {
    await insertOrder(db, 'UP-REFUND-1', 'pending')
    // The 2026-11-30 function inferred full from the order-wide sum, so the
    // second checkpoint was written with full_refund=true by a local sum.
    await recordRefund(db, 'CAP-UP1:recovered:1000', 'UP-REFUND-1', 'CAP-UP1', 1000,
      { recovered_from: 'capture', capture_status: 'PARTIALLY_REFUNDED', cumulative_refunded_pence: 1000 })
    await recordRefund(db, 'CAP-UP1:recovered:1500', 'UP-REFUND-1', 'CAP-UP1', 1500,
      { recovered_from: 'capture', capture_status: 'PARTIALLY_REFUNDED', cumulative_refunded_pence: 1500 })
    assert.equal((await rows(db, `select full_refund from payment_refunds
      where refund_id='CAP-UP1:recovered:1500'`))[0].full_refund, true, 'old code inferred full')

    await db.exec(read(path.join('migrations', refundFix)))

    const saved = await rows(db, `select refund_kind, provider_full, full_refund
      from payment_refunds where order_number='UP-REFUND-1' order by refund_id`)
    assert.deepEqual(saved.map(row => row.refund_kind), ['cumulative', 'cumulative'])
    assert.deepEqual(saved.map(row => row.provider_full), [false, false])
    assert.equal(Number((await rows(db, `select order_effective_refund_pence('paypal','UP-REFUND-1') v`))[0].v), 1500)
    assert.equal((await rows(db, `select order_has_full_refund('paypal','UP-REFUND-1',20) v`))[0].v, false)
    assert.equal((await rows(db, `select status from orders where order_number='UP-REFUND-1'`))[0].status, 'pending')
  } finally { await db.close() }
})

test('upgrade keeps a webhook-first checkpoint from being promoted to a full refund', async () => {
  const db = await boot(before(refundFix))
  try {
    await insertOrder(db, 'UP-REFUND-2', 'pending')
    await recordRefund(db, 'REF-UP2', 'UP-REFUND-2', 'CAP-UP2', 1000)
    await recordRefund(db, 'CAP-UP2:recovered:1000', 'UP-REFUND-2', 'CAP-UP2', 1000,
      { recovered_from: 'capture', capture_status: 'PARTIALLY_REFUNDED', cumulative_refunded_pence: 1000 })
    await db.exec(read(path.join('migrations', refundFix)))

    assert.equal(Number((await rows(db, `select order_effective_refund_pence('paypal','UP-REFUND-2') v`))[0].v), 1000)
    assert.equal((await rows(db, `select order_has_full_refund('paypal','UP-REFUND-2',20) v`))[0].v, false)
    assert.equal((await rows(db, `select count(*)::int n from payment_refunds
      where order_number='UP-REFUND-2' and provider_full`))[0].n, 0)
  } finally { await db.close() }
})

test('a legacy checkpoint without a charge id is grouped with the order’s only charge', async () => {
  const db = await boot(before(refundFix))
  try {
    await insertOrder(db, 'UP-REFUND-3', 'pending')
    await recordRefund(db, 'CAP-UP3:recovered:1000', 'UP-REFUND-3', null, 1000,
      { recovered_from: 'capture', capture_status: 'PARTIALLY_REFUNDED', cumulative_refunded_pence: 1000 })
    await recordRefund(db, 'REF-UP3', 'UP-REFUND-3', 'CAP-UP3', 1000)
    await db.exec(read(path.join('migrations', refundFix)))

    assert.equal(Number((await rows(db, `select order_effective_refund_pence('paypal','UP-REFUND-3') v`))[0].v), 1000)
    assert.equal((await rows(db, `select order_has_full_refund('paypal','UP-REFUND-3',20) v`))[0].v, false)
  } finally { await db.close() }
})

test('upgrade lists orders the old summing rule marked refunded without full evidence', async () => {
  const db = await boot(before(refundFix))
  try {
    // The reproduced bug: one £10 refund on a £20 order becomes refunded.
    await insertOrder(db, 'UP-MISMATCH', 'paid')
    await recordRefund(db, 'CAP-UP4:recovered:1000', 'UP-MISMATCH', 'CAP-UP4', 1000,
      { recovered_from: 'capture', capture_status: 'PARTIALLY_REFUNDED', cumulative_refunded_pence: 1000 })
    await recordRefund(db, 'REF-UP4', 'UP-MISMATCH', 'CAP-UP4', 1000)
    assert.equal((await rows(db, `select status from orders where order_number='UP-MISMATCH'`))[0].status, 'refunded')

    // A genuine full refund and a manual refund without external evidence must
    // not be reported as mismatches.
    await insertOrder(db, 'UP-FULL', 'paid')
    await db.query(`select record_external_refund('paypal','REF-UP5','UP-FULL','CAP-UP5',2000,'GBP',true)`)
    await db.query(`insert into orders(order_number,customer_email,status,subtotal_gbp,total_gbp,payment_method,
      shipping_name,shipping_line1,shipping_city,shipping_postcode)
      values('UP-MANUAL','upgrade@example.com','refunded',20,20,'stripe','Buyer','1 St','London','A1 1AA')`)

    await db.exec(read(path.join('migrations', refundFix)))

    const mismatches = await rows(db, 'select order_number, effective_refund_pence from refund_state_mismatches()')
    assert.deepEqual(mismatches.map(row => row.order_number), ['UP-MISMATCH'])
    assert.equal(Number(mismatches[0].effective_refund_pence), 1000)
    assert.equal((await rows(db, `select status from orders where order_number='UP-MISMATCH'`))[0].status, 'refunded',
      'the reconciliation never changes the order status automatically')
  } finally { await db.close() }
})

test('a zero-total order is never treated as a full refund', async () => {
  const db = await boot(migrations)
  try {
    await db.query(`insert into orders(order_number,customer_email,status,subtotal_gbp,total_gbp,payment_method,
      shipping_name,shipping_line1,shipping_city,shipping_postcode)
      values('UP-FREE','upgrade@example.com','paid',0,0,'paypal','Buyer','1 St','London','A1 1AA')`)
    assert.equal((await rows(db, `select order_has_full_refund('paypal','UP-FREE',0) v`))[0].v, false)
    assert.equal(Number((await rows(db, `select order_effective_refund_pence('paypal','UP-FREE') v`))[0].v), 0)

    await insertOrder(db, 'UP-PAID-NONE', 'paid')
    assert.equal((await rows(db, `select order_has_full_refund('paypal','UP-PAID-NONE',20) v`))[0].v, false)
  } finally { await db.close() }
})

test('the tracking migration chain preserves different parcels with the same time and message', async () => {
  const db = await boot(before(trackingBase))
  try {
    await insertOrder(db, 'UP-TRACK', 'shipped')
    const orderId = (await rows(db, `select id from orders where order_number='UP-TRACK'`))[0].id
    const insert = (tracking, carrier) => db.query(`insert into tracking_events(
      order_id,tracking_number,carrier,status,message,event_time)
      values($1,$2,$3,'Delivered','Delivered','2026-11-05T09:00:00Z')`, [orderId, tracking, carrier])
    await insert('TRACK1', 'Royal Mail')
    await insert('TRACK1', 'DHL')
    await insert('OTHER2', 'DHL')
    // An exact duplicate of one parcel is the only thing dedupe may collapse.
    await insert('TRACK1', 'Royal Mail')

    await db.exec(read(path.join('migrations', trackingBase)))
    await db.exec(read(path.join('migrations', '2026-12-01-tracking-parcel-identity.sql')))

    const saved = await rows(db, 'select tracking_number, carrier from tracking_events where order_id=$1', [orderId])
    assert.deepEqual(saved.map(row => `${row.tracking_number}|${row.carrier}`).sort(),
      ['OTHER2|DHL', 'TRACK1|DHL', 'TRACK1|Royal Mail'])
  } finally { await db.close() }
})
