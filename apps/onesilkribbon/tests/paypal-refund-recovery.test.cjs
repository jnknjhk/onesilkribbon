const { loadPaymentModule } = require('./helpers/load-payment-module.cjs')
const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { PGlite } = require('@electric-sql/pglite')
const fs = require('node:fs')
const path = require('node:path')

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
const load = loadPaymentModule
const migrations = [...read('supabase/migrations/MANIFEST.md')
  .matchAll(/^\|\s*\d+\s*\|\s*`([^`]+\.sql)`\s*\|/gm)].map(match => match[1])

let db
const product = '91000000-0000-4000-8000-000000000001'
const sku = '91000000-0000-4000-8000-000000000002'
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
      const exec = () => {
        let sql = `select ${columns} from public.${table}`
        if (filters.length) {
          sql += ' where ' + filters.map((filter, index) =>
            `${filter.column} ${filter.operator} $${index + 1}`).join(' and ')
        }
        return run(sql, filters.map(filter => filter.value))
      }
      const q = {
        select(value = '*') { columns = value; return q },
        eq(column, value) { filters.push({ column, operator: '=', value }); return q },
        maybeSingle: async () => { const result = await exec(); return { data: result.rows[0] || null, error: result.error } },
        single: async () => { const result = await exec(); return { data: result.rows[0] || null, error: result.error } },
        then: (resolve, reject) => exec()
          .then(result => ({ data: result.error ? null : result.rows, error: result.error }))
          .then(resolve, reject),
      }
      return q
    },
    async rpc(name, args) {
      if (name === 'begin_paypal_capture') {
        return run('select begin_paypal_capture($1) data', [args.p_order_number])
      }
      if (name === 'release_failed_paypal_capture') {
        return run('select release_failed_paypal_capture($1) data', [args.p_paypal_order_id])
      }
      return { data: null, error: new Error(`Unhandled RPC ${name}`) }
    },
  }
}

function paymentHarness(adapter, gate) {
  const sends = []
  const recordExternalRefund = async input => {
    const result = await db.query(`select record_external_refund(
      $1,$2,$3,$4,$5,$6,$7,$8::jsonb) data`,
    [input.provider, input.refundId, input.orderNumber, input.paymentId || null,
      input.amountPence, input.currency, Boolean(input.full), JSON.stringify(input.evidence || {})])
    return result.rows[0].data
  }
  const recordPayment = async input => {
    try {
      await db.query(`insert into payment_receipts(
        provider,payment_id,order_number,amount_pence,currency,evidence)
        values($1,$2,$3,$4,$5,$6::jsonb)`,
      [input.provider, input.paymentId, input.orderNumber, input.amountPence,
        input.currency, JSON.stringify(input.evidence || {})])
    } catch (err) {
      if (err.code !== '23505') throw err
      const saved = (await db.query(`select order_number,amount_pence,currency
        from payment_receipts where provider=$1 and payment_id=$2`,
      [input.provider, input.paymentId])).rows[0]
      if (!saved || saved.order_number !== input.orderNumber ||
          Number(saved.amount_pence) !== input.amountPence || saved.currency !== input.currency) {
        throw new Error('Conflicting payment receipt')
      }
    }
  }
  const completeOrder = async (provider, paymentId) => {
    const result = await db.query('select complete_payment_checkout($1,$2) data', [provider, paymentId])
    return result.rows[0].data
  }
  const prepareOrder = async (order, items) => {
    const result = await db.query('select prepare_payment_checkout($1::jsonb,$2::jsonb) data',
      [JSON.stringify(order), JSON.stringify(items)])
    return result.rows[0].data
  }
  const deliverNotifications = async orderNumber => {
    const row = (await db.query(`select customer_sent_at,owner_sent_at
      from payment_notifications where order_number=$1`, [orderNumber])).rows[0]
    if (!row) return
    sends.push(orderNumber)
    await db.query(`update payment_notifications
      set customer_sent_at=coalesce(customer_sent_at,now()),
          owner_sent_at=coalesce(owner_sent_at,now())
      where order_number=$1`, [orderNumber])
  }
  const { recoverPayPal } = load('lib/paypal-payment.js', {
    supabaseAdmin: adapter,
    prepareOrder,
    orderRecord: () => ({}),
    recordPayment,
    completeOrder,
    deliverNotifications,
    recordExternalRefund,
    fetch: async url => {
      if (String(url).endsWith('/v1/oauth2/token')) return Response.json({ access_token: 'token' })
      const result = await gate(url)
      return result instanceof Response ? result : Response.json(result)
    },
    process: { env: { PAYPAL_MODE: 'sandbox' } },
  }, '({ recoverPayPal })')
  return { recoverPayPal, sends }
}

const orderHeader = (number, total = '20.00', couponCode = '') => ({
  order_number: number, customer_email: 'refund@example.com',
  subtotal_gbp: total, shipping_gbp: '0', discount_gbp: '0', total_gbp: total,
  shipping_name: 'Refund Customer', shipping_line1: '1 Street', shipping_city: 'London',
  shipping_postcode: 'A1 1AA', shipping_country: 'GB', payment_method: 'paypal', couponCode,
})

async function prepare(number, total = '20.00', couponCode = '') {
  await db.query('select prepare_payment_checkout($1::jsonb,$2::jsonb)',
    [JSON.stringify(orderHeader(number, total, couponCode)), JSON.stringify([item])])
  await db.query(`insert into paypal_sessions(
    order_number,paypal_order_id,items,form,totals,expires_at)
    values($1,$2,$3,$4,$5,now()+interval '1 hour')`, [
    number, `PP-${number}`, JSON.stringify([item]),
    JSON.stringify({ email: 'refund@example.com', firstName: 'Refund', lastName: 'Customer',
      line1: '1 Street', city: 'London', postcode: 'A1 1AA', country: 'GB' }),
    JSON.stringify({ subtotal: total, shipping: '0.00', discount: '0.00', total }),
  ])
}

function paypalOrder(number, captureStatus, captureValue = '20.00', breakdown) {
  return {
    id: `PP-${number}`, status: 'COMPLETED',
    purchase_units: [{
      reference_id: number,
      amount: { currency_code: 'GBP', value: captureValue },
      payments: { captures: [{
        id: `CAP-${number}`, status: captureStatus,
        amount: { currency_code: 'GBP', value: captureValue },
        ...(breakdown ? { seller_receivable_breakdown: breakdown } : {}),
      }] },
    }],
  }
}

const stock = async () => Number((await db.query('select stock_qty from product_skus where id=$1', [sku])).rows[0].stock_qty)
const order = async number => (await db.query('select status,refund_reason,payment_intent_id from orders where order_number=$1', [number])).rows[0]
const count = async (table, number) => Number((await db.query(`select count(*)::int n from ${table} where order_number=$1`, [number])).rows[0].n)
const refundRequestCount = async number => Number((await db.query(`select count(*)::int n
  from refund_requests r join orders o on o.id=r.order_id where o.order_number=$1`, [number])).rows[0].n)
const refundRows = async number => (await db.query('select refund_id,amount_pence,full_refund,processed_at,refund_kind,provider_full from payment_refunds where order_number=$1 order by amount_pence', [number])).rows
const reservation = async number => (await db.query('select state from checkout_reservations where order_number=$1', [number])).rows[0]
const effectiveRefund = async number => Number((await db.query(
  'select order_effective_refund_pence($1,$2) v', ['paypal', number])).rows[0].v)
const hasFullRefund = async (number, total = 20) => (await db.query(
  'select order_has_full_refund($1,$2,$3) v', ['paypal', number, total])).rows[0].v
const recordRefund = async (number, refundId, amount, full = false) => (await db.query(
  `select record_external_refund('paypal',$1,$2,$3,$4,'GBP',$5) result`,
  [refundId, number, `CAP-${number}`, amount, full])).rows[0].result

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
  await db.query("insert into products(id,name,slug,collection) values($1,'Silk','refund-recovery-test','silk-fabric')", [product])
  await db.query(`insert into product_skus(id,product_id,sku_code,colour,colour_hex,price_gbp,stock_qty)
    values($1,$2,'refund-recovery-sku','Ivory','#ffffff',10,100)`, [sku, product])
})
after(async () => { await db?.close() })

test('a full refund already visible at PayPal is settled as refunded without restocking twice or emailing', async () => {
  const number = 'pp-full-refund-first'
  const initial = await stock()
  await prepare(number)
  // The refund webhook arrived before the payment was finalized locally.
  await db.query(`select record_external_refund(
    'paypal','REF-${number}',$1,$2,2000,'GBP',true)`, [number, `CAP-${number}`])
  assert.equal((await order(number)).status, 'pending')

  const adapter = admin(db)
  const harness = paymentHarness(adapter,
    async () => paypalOrder(number, 'REFUNDED', '20.00',
      { total_refunded_amount: { currency_code: 'GBP', value: '20.00' } }))
  const outcome = await harness.recoverPayPal(number, `PP-${number}`, { capture: false })

  assert.equal(outcome.status, 'refunded')
  assert.equal((await order(number)).status, 'refunded')
  assert.equal(await stock(), initial, 'the reservation is returned exactly once')
  assert.equal((await reservation(number)).state, 'released')
  assert.equal(await count('payment_notifications', number), 0)
  assert.equal(harness.sends.length, 0, 'a refunded payment never sends a confirmation email')
  assert.equal((await db.query(`select processed_at from payment_receipts
    where payment_id=$1`, [`CAP-${number}`])).rows[0].processed_at != null, true)
  assert.equal((await reservation(number)).state, 'released')
  assert.equal(await refundRequestCount(number), 1)

  // The real per-refund row and the recovery checkpoint are both kept as
  // evidence, but they describe the same £20 and are never added together.
  const refunds = await refundRows(number)
  assert.equal(refunds.length, 2)
  assert.deepEqual(refunds.map(row => Number(row.amount_pence)), [2000, 2000])
  assert.equal(refunds.filter(row => row.refund_id === `CAP-${number}:recovered:2000`).length, 1)
  assert.equal(await effectiveRefund(number), 2000)

  // Duplicate payment/refund callbacks stay idempotent.
  await harness.recoverPayPal(number, `PP-${number}`, { capture: false })
  assert.equal(await stock(), initial)
  assert.equal((await db.query(`select count(*)::int n from payment_receipts
    where payment_id=$1`, [`CAP-${number}`])).rows[0].n, 1)
  assert.equal((await refundRows(number)).length, 2)
  assert.equal(await effectiveRefund(number), 2000)
  assert.equal(await count('payment_notifications', number), 0)
})

test('a fully refunded payment never consumes the coupon allowance', async () => {
  const number = 'pp-refund-coupon'
  await db.query(`insert into coupons(code,description,discount_type,discount_value,min_order_gbp,max_uses,uses_count,active)
    values('REFUNDCOUPON','test','fixed',0,0,100,0,true)`)
  await prepare(number, '20.00', 'REFUNDCOUPON')
  const harness = paymentHarness(admin(db), async () => paypalOrder(number, 'REFUNDED'))
  await harness.recoverPayPal(number, `PP-${number}`, { capture: false })
  await harness.recoverPayPal(number, `PP-${number}`, { capture: false })
  const coupon = (await db.query("select uses_count from coupons where code='REFUNDCOUPON'")).rows[0]
  assert.equal(Number(coupon.uses_count), 0, 'a refunded order does not consume the promo')
})

test('a partial refund received before payment is recorded and still allows fulfilment', async () => {
  const number = 'pp-partial-refund-first'
  const initial = await stock()
  await prepare(number)
  await db.query(`select record_external_refund(
    'paypal','REF-${number}',$1,$2,500,'GBP',false)`, [number, `CAP-${number}`])

  const harness = paymentHarness(admin(db), async () => paypalOrder(number, 'PARTIALLY_REFUNDED'))
  const outcome = await harness.recoverPayPal(number, `PP-${number}`, { capture: false })

  assert.equal(outcome.status, 'paid')
  assert.equal((await order(number)).status, 'paid')
  assert.equal(await stock(), initial - 2)
  assert.equal((await reservation(number)).state, 'consumed')
  assert.equal(await count('payment_notifications', number), 1)
  assert.equal(harness.sends.length, 1)
  assert.equal(await refundRequestCount(number), 0)
  assert.deepEqual((await refundRows(number)).map(row => Number(row.amount_pence)), [500])
})

test('a completed payment without refund evidence is fulfilled exactly once on duplicate recovery', async () => {
  const number = 'pp-paid-first'
  const initial = await stock()
  await prepare(number)
  const harness = paymentHarness(admin(db), async () => paypalOrder(number, 'COMPLETED'))

  assert.equal((await harness.recoverPayPal(number, `PP-${number}`, { capture: false })).status, 'paid')
  assert.equal((await order(number)).status, 'paid')
  assert.equal(await stock(), initial - 2)
  assert.equal(await count('payment_notifications', number), 1)
  assert.equal(await refundRequestCount(number), 0)

  await harness.recoverPayPal(number, `PP-${number}`, { capture: false })
  assert.equal(await stock(), initial - 2)
  assert.equal((await db.query(`select count(*)::int n from payment_receipts
    where payment_id=$1`, [`CAP-${number}`])).rows[0].n, 1)
  assert.equal((await refundRows(number)).length, 0)
})

test('duplicate settlement of a paid order consumes the coupon once', async () => {
  const number = 'pp-paid-coupon'
  await db.query(`insert into coupons(code,description,discount_type,discount_value,min_order_gbp,max_uses,uses_count,active)
    values('PAIDCOUPON','test','fixed',0,0,100,0,true)`)
  await prepare(number, '20.00', 'PAIDCOUPON')
  const harness = paymentHarness(admin(db), async () => paypalOrder(number, 'COMPLETED'))
  await harness.recoverPayPal(number, `PP-${number}`, { capture: false })
  await harness.recoverPayPal(number, `PP-${number}`, { capture: false })
  const coupon = (await db.query("select uses_count from coupons where code='PAIDCOUPON'")).rows[0]
  assert.equal(Number(coupon.uses_count), 1)
})

test('a refund seen only on the capture is stored before settlement and never becomes payable', async () => {
  const number = 'pp-refund-only-at-provider'
  const initial = await stock()
  await prepare(number)
  const harness = paymentHarness(admin(db), async () => paypalOrder(number, 'REFUNDED', '20.00',
    { total_refunded_amount: { currency_code: 'GBP', value: '20.00' } }))

  assert.equal((await harness.recoverPayPal(number, `PP-${number}`, { capture: false })).status, 'refunded')
  assert.equal((await order(number)).status, 'refunded')
  assert.equal(await stock(), initial)
  const refunds = await refundRows(number)
  assert.equal(refunds.length, 1)
  assert.equal(Number(refunds[0].amount_pence), 2000)
  assert.equal(refunds[0].full_refund, true)
  assert.match(refunds[0].refund_id, /^CAP-.*:recovered:2000$/)
  assert.ok(refunds[0].processed_at)
  assert.equal(await count('payment_notifications', number), 0)
})

test('a partial refund with no amount evidence stays pending and can be retried after the webhook stores it', async () => {
  const number = 'pp-partial-no-evidence'
  const initial = await stock()
  await prepare(number)
  const harness = paymentHarness(admin(db), async () => paypalOrder(number, 'PARTIALLY_REFUNDED'))

  await assert.rejects(
    harness.recoverPayPal(number, `PP-${number}`, { capture: false }),
    /refund evidence unavailable/)
  assert.equal((await order(number)).status, 'pending')
  assert.equal(await stock(), initial - 2, 'the reservation is retained for reconciliation')
  assert.equal((await reservation(number)).state, 'active')

  // PayPal redelivers the refund; the same recovery now settles correctly.
  await db.query(`select record_external_refund(
    'paypal','REF-${number}',$1,$2,500,'GBP',false)`, [number, `CAP-${number}`])
  assert.equal((await harness.recoverPayPal(number, `PP-${number}`, { capture: false })).status, 'paid')
  assert.equal((await order(number)).status, 'paid')
  assert.equal(await stock(), initial - 2)
  assert.equal(await count('payment_notifications', number), 1)
})

test('a capture that does not match the order amount or currency is rejected before any write', async () => {
  const number = 'pp-amount-mismatch'
  const initial = await stock()
  await prepare(number)
  const harness = paymentHarness(admin(db), async () => paypalOrder(number, 'COMPLETED', '19.99'))

  await assert.rejects(
    harness.recoverPayPal(number, `PP-${number}`, { capture: false }),
    /capture amount or currency mismatch/)
  assert.equal((await order(number)).status, 'pending')
  assert.equal(await stock(), initial - 2)
  assert.equal(await count('payment_notifications', number), 0)
  assert.equal((await db.query('select count(*)::int n from payment_receipts where order_number=$1', [number])).rows[0].n, 0)
})

test('a single £10 refund on a £20 order is counted once when recovery runs first', async () => {
  const number = 'pp-once-recovery-first'
  await prepare(number)
  const harness = paymentHarness(admin(db), async () => paypalOrder(number, 'PARTIALLY_REFUNDED', '20.00',
    { total_refunded_amount: { currency_code: 'GBP', value: '10.00' } }))

  assert.equal((await harness.recoverPayPal(number, `PP-${number}`, { capture: false })).status, 'paid')
  assert.equal((await order(number)).status, 'paid')
  assert.equal(await effectiveRefund(number), 1000)

  // The real refund callback for the same £10 arrives later.
  await recordRefund(number, `REF-${number}`, 1000)
  assert.equal((await order(number)).status, 'paid')
  assert.equal(await effectiveRefund(number), 1000)
  assert.equal(await hasFullRefund(number), false)
  assert.equal(await refundRequestCount(number), 0)
  assert.equal((await reservation(number)).state, 'consumed')

  // Duplicates from both sources remain one £10.
  await recordRefund(number, `REF-${number}`, 1000)
  await harness.recoverPayPal(number, `PP-${number}`, { capture: false })
  assert.equal((await order(number)).status, 'paid')
  assert.equal(await effectiveRefund(number), 1000)
  assert.equal(await refundRequestCount(number), 0)
})

test('a single £10 refund on a £20 order is counted once when the webhook runs first', async () => {
  const number = 'pp-once-webhook-first'
  const initial = await stock()
  await prepare(number)
  await recordRefund(number, `REF-${number}`, 1000)
  assert.equal(await effectiveRefund(number), 1000)

  const harness = paymentHarness(admin(db), async () => paypalOrder(number, 'PARTIALLY_REFUNDED', '20.00',
    { total_refunded_amount: { currency_code: 'GBP', value: '10.00' } }))
  assert.equal((await harness.recoverPayPal(number, `PP-${number}`, { capture: false })).status, 'paid')
  assert.equal((await order(number)).status, 'paid')
  assert.equal(await effectiveRefund(number), 1000)
  assert.equal(await hasFullRefund(number), false)
  assert.equal(await refundRequestCount(number), 0)
  assert.equal(await stock(), initial - 2, 'the paid order keeps its consumed reservation')
})

test('recovery and the refund webhook booked concurrently still count one £10 refund once', async () => {
  const number = 'pp-once-concurrent'
  await prepare(number)
  const harness = paymentHarness(admin(db), async () => paypalOrder(number, 'PARTIALLY_REFUNDED', '20.00',
    { total_refunded_amount: { currency_code: 'GBP', value: '10.00' } }))

  await Promise.all([
    harness.recoverPayPal(number, `PP-${number}`, { capture: false }),
    recordRefund(number, `REF-${number}`, 1000),
  ])
  assert.equal(await effectiveRefund(number), 1000)
  assert.equal(await hasFullRefund(number), false)
  assert.equal(await refundRequestCount(number), 0)
  const state = (await order(number)).status
  assert.ok(['paid', 'pending'].includes(state))
  // A later recovery settles the payment without treating the refund as full.
  assert.equal((await harness.recoverPayPal(number, `PP-${number}`, { capture: false })).status, 'paid')
  assert.equal((await order(number)).status, 'paid')
  assert.equal(await effectiveRefund(number), 1000)
})

test('two different £10 refunds do reach a full £20 refund', async () => {
  const number = 'pp-two-partials'
  const initial = await stock()
  await prepare(number)
  const harness = paymentHarness(admin(db), async () => paypalOrder(number, 'COMPLETED'))
  assert.equal((await harness.recoverPayPal(number, `PP-${number}`, { capture: false })).status, 'paid')
  assert.equal((await order(number)).status, 'paid')

  await recordRefund(number, `REF-${number}-A`, 1000)
  assert.equal((await order(number)).status, 'paid')
  await recordRefund(number, `REF-${number}-B`, 1000)
  assert.equal(await effectiveRefund(number), 2000)
  assert.equal(await hasFullRefund(number), true)
  assert.equal((await order(number)).status, 'refunded')
  assert.equal(await refundRequestCount(number), 1)
  // An external refund never silently restocks an already fulfilled order.
  assert.equal(await stock(), initial - 2)
})

test('a recovery checkpoint covering two partial refunds is not added to their sum', async () => {
  const number = 'pp-checkpoint-two-partials'
  await prepare(number)
  await recordRefund(number, `REF-${number}-A`, 1000)
  await recordRefund(number, `REF-${number}-B`, 1000)

  const harness = paymentHarness(admin(db), async () => paypalOrder(number, 'REFUNDED', '20.00',
    { total_refunded_amount: { currency_code: 'GBP', value: '20.00' } }))
  await harness.recoverPayPal(number, `PP-${number}`, { capture: false })
  assert.equal(await effectiveRefund(number), 2000)
  assert.equal(await hasFullRefund(number), true)
})

test('PayPal confirming a full refund before its webhook settles the order and a late webhook still counts once', async () => {
  const number = 'pp-full-recovery-only'
  const initial = await stock()
  await prepare(number)
  const harness = paymentHarness(admin(db), async () => paypalOrder(number, 'REFUNDED', '20.00',
    { total_refunded_amount: { currency_code: 'GBP', value: '20.00' } }))

  assert.equal((await harness.recoverPayPal(number, `PP-${number}`, { capture: false })).status, 'refunded')
  assert.equal((await order(number)).status, 'refunded')
  assert.equal(await stock(), initial, 'reserved stock is returned exactly once')
  assert.equal(await effectiveRefund(number), 2000)
  assert.equal(await count('payment_notifications', number), 0)

  // The refund webhook arrives later with the real refund id.
  await recordRefund(number, `REF-${number}`, 2000, true)
  assert.equal((await order(number)).status, 'refunded')
  assert.equal(await effectiveRefund(number), 2000)
  assert.equal(await stock(), initial, 'a late webhook does not restock again')
  assert.equal(await refundRequestCount(number), 1)
})

test('a legacy recovery row with a delta amount is classified by its cumulative evidence', async () => {
  const number = 'pp-legacy-synthetic'
  await prepare(number)
  // How the old recovery wrote the row: £4 had already been recorded, so the
  // amount is the £6 delta, while the evidence and the id carry the £10 total.
  await db.query(`insert into payment_refunds(
    provider,refund_id,order_number,payment_id,amount_pence,currency,full_refund,evidence)
    values('paypal',$1,$2,$3,600,'GBP',false,$4::jsonb)`,
  [`CAP-${number}:recovered:1000`, number, `CAP-${number}`,
    JSON.stringify({ recovered_from: 'capture', capture_id: `CAP-${number}`, cumulative_refunded_pence: 1000 })])

  const recorded = await recordRefund(number, `REF-${number}`, 400)
  assert.equal(recorded.order_status, 'pending')
  assert.equal(await effectiveRefund(number), 1000, 'the checkpoint uses its cumulative total, not the £6 delta')
  assert.equal(await hasFullRefund(number), false)

  // Even an old inferred full flag on an individual row cannot fake a full refund.
  await db.query(`update payment_refunds set full_refund=true where refund_id=$1`, [`REF-${number}`])
  assert.equal(await hasFullRefund(number), false)
  assert.equal(await effectiveRefund(number), 1000)

  const harness = paymentHarness(admin(db), async () => paypalOrder(number, 'COMPLETED'))
  assert.equal((await harness.recoverPayPal(number, `PP-${number}`, { capture: false })).status, 'paid')
  assert.equal((await order(number)).status, 'paid')
  assert.equal(await count('payment_notifications', number), 1)
})

test('a refund for another payment channel or another order charge is rejected', async () => {
  const number = 'pp-identity-guard'
  await prepare(number)
  await assert.rejects(db.query(
    `select record_external_refund('stripe','re_wrong_channel',$1,NULL,1000,'GBP',false)`, [number]),
  /refund_provider_mismatch/)

  const other = 'pp-identity-guard-other'
  await prepare(other)
  await db.query(`insert into payment_receipts(
    provider,payment_id,order_number,amount_pence,currency,evidence)
    values('paypal',$1,$2,2000,'GBP','{}')`, [`CAP-${other}`, other])
  await assert.rejects(db.query(
    `select record_external_refund('paypal','REF-wrong-charge',$1,$2,1000,'GBP',false)`,
    [number, `CAP-${other}`]),
  /refund_charge_order_mismatch/)
})

const approvedOrder = (number, value = '20.00') => ({
  id: `PP-${number}`, status: 'APPROVED',
  purchase_units: [{ reference_id: number, amount: { currency_code: 'GBP', value } }],
})
const payerActionOrder = (number, value = '20.00') => ({
  ...approvedOrder(number, value), status: 'PAYER_ACTION_REQUIRED',
  links: [{ rel: 'payer-action', href: `https://paypal.test/retry/PP-${number}` }],
})
const declinedCapture = () => new Response(JSON.stringify({
  name: 'UNPROCESSABLE_ENTITY', details: [{ issue: 'INSTRUMENT_DECLINED' }],
}), { status: 422, headers: { 'content-type': 'application/json' } })

test('a declined PayPal capture releases the reservation instead of leaving it capturing', async () => {
  const number = 'pp-declined-capture'
  const initial = await stock()
  await prepare(number)

  const harness = paymentHarness(admin(db), async url =>
    String(url).endsWith('/capture') ? declinedCapture() : approvedOrder(number))

  const outcome = await harness.recoverPayPal(number, `PP-${number}`)
  assert.equal(outcome.status, 'declined')
  assert.equal((await order(number)).status, 'cancelled')
  assert.equal((await reservation(number)).state, 'released')
  assert.equal(await stock(), initial, 'the reserved stock is returned exactly once')
})

test('a PayPal payer-action requirement keeps the reservation and returns the retry link', async () => {
  const number = 'pp-payer-action'
  const initial = await stock()
  await prepare(number)
  let captureAttempted = false

  const harness = paymentHarness(admin(db), async url => {
    if (String(url).endsWith('/capture')) {
      captureAttempted = true
      return declinedCapture()
    }
    return captureAttempted ? payerActionOrder(number) : approvedOrder(number)
  })

  const outcome = await harness.recoverPayPal(number, `PP-${number}`)
  assert.equal(outcome.status, 'payer_action')
  assert.equal(outcome.approvalUrl, `https://paypal.test/retry/PP-${number}`)
  assert.equal((await order(number)).status, 'pending')
  assert.equal((await reservation(number)).state, 'capturing')
  assert.equal(await stock(), initial - 2, 'the reservation is kept for the retry')
})

test('a reversed capture is recovered as a full refund checkpoint', async () => {
  const number = 'pp-reversed-recovery'
  const initial = await stock()
  await prepare(number)

  const harness = paymentHarness(admin(db), async () => paypalOrder(number, 'REVERSED'))
  const outcome = await harness.recoverPayPal(number, `PP-${number}`, { capture: false })

  assert.equal(outcome.status, 'refunded')
  assert.equal((await order(number)).status, 'refunded')
  assert.equal((await reservation(number)).state, 'released')
  assert.equal(await stock(), initial)
  const rows = await refundRows(number)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].refund_id, `CAP-${number}:recovered:2000`)
  assert.equal(rows[0].refund_kind, 'cumulative')
  assert.equal(Number(rows[0].amount_pence), 2000)
  assert.equal(rows[0].full_refund, true)
  assert.equal(await effectiveRefund(number), 2000)
})
