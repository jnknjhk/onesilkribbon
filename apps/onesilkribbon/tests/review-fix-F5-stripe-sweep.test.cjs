const { test } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
process.env.STRIPE_SECRET_KEY = 'sk_test_review_fix_f5_sweep'
const scope = crypto.createHash('sha256').update(process.env.STRIPE_SECRET_KEY).digest('hex')
const old = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString()
const newer = new Date(Date.now() - 60 * 60 * 1000).toISOString()

function loadReservations(bindings) {
  const source = fs.readFileSync(path.join(root, 'lib/stripe-reservations.js'), 'utf8')
    .replace(/^import .*$/gm, '')
    .replace(/^export (?=const |function |async function)/gm, '')
  return new Function(...Object.keys(bindings), source + ';return { reconcileExpiredStripeReservations }')(
    ...Object.values(bindings)
  )
}

function makeHarness({ orders: orderList, attempts: attemptList, paidSessions = new Set() }) {
  const orders = new Map(orderList.map(order => [order.order_number, { payment_method: 'stripe', status: 'pending', total_gbp: 20, payment_intent_id: null, created_at: old, ...order }]))
  const attempts = new Map(attemptList.map(attempt => [attempt.order_number, { created_at: old, provider_started_at: old, provider_scope: scope, ...attempt }]))
  const releases = []
  const updates = []
  const outerQueries = []
  const attemptReads = new Map()
  const counters = { records: 0, completions: 0, notifications: 0 }
  const stripeCalls = []

  const stripe = {
    checkout: {
      sessions: {
        retrieve: async id => {
          stripeCalls.push({ op: 'retrieve', id })
          const orderNumber = id.replace(/^cs_/, '')
          const order = orders.get(orderNumber)
          if (!order) {
            const error = new Error('No such checkout session')
            error.type = 'StripeInvalidRequestError'
            error.statusCode = 404
            throw error
          }
          if (orderNumber.startsWith('bad-')) throw new Error('Stripe lookup unavailable')
          if (paidSessions.has(orderNumber)) {
            return {
              id, status: 'complete', payment_status: 'paid',
              payment_intent: `pi_${orderNumber}`, currency: 'gbp', amount_total: 2000,
              metadata: { orderNumber },
            }
          }
          return {
            id, status: 'expired', payment_status: 'unpaid',
            currency: 'gbp', amount_total: 2000, metadata: { orderNumber },
          }
        },
        list: async () => ({ data: [], has_more: false }),
        expire: async id => ({ id, status: 'expired', payment_status: 'unpaid' }),
      },
    },
  }

  const supabaseAdmin = {
    from(table) {
      const state = { table, columns: null, filters: [], gt: null, order: null, limit: null, update: null }
      const q = {
        select(columns) { state.columns = columns; return q },
        eq(column, value) { state.filters.push(['eq', column, value]); return q },
        not(column, op, value) { state.filters.push(['not', column, op, value]); return q },
        lt(column, value) { state.filters.push(['lt', column, value]); return q },
        gt(column, value) { state.gt = value; return q },
        order(column, options) { state.order = { column, options }; return q },
        limit(value) { state.limit = value; return q },
        is(column, value) { state.filters.push(['is', column, value]); return q },
        update(values) { state.update = values; return q },
        maybeSingle: async () => {
          const orderNumber = state.filters.find(filter => filter[0] === 'eq' && filter[1] === 'order_number')?.[2]
          if (table === 'orders') {
            const order = orders.get(orderNumber)
            return { data: order ? { order_number: orderNumber, ...order } : null, error: null }
          }
          if (table === 'stripe_checkout_attempts') {
            attemptReads.set(orderNumber, (attemptReads.get(orderNumber) || 0) + 1)
            const attempt = attempts.get(orderNumber)
            return { data: attempt ? { order_number: orderNumber, ...attempt } : null, error: null }
          }
          return { data: null, error: null }
        },
        single: async () => q.maybeSingle(),
        then(resolve, reject) {
          let result = { data: null, error: null }
          if (state.update) {
            updates.push({ table, filters: state.filters, values: state.update })
            const orderNumber = state.filters.find(filter => filter[0] === 'eq' && filter[1] === 'order_number')?.[2]
            if (table === 'orders' && orders.has(orderNumber)) Object.assign(orders.get(orderNumber), state.update)
            if (table === 'stripe_checkout_attempts' && attempts.has(orderNumber)) Object.assign(attempts.get(orderNumber), state.update)
          } else if (table === 'stripe_checkout_attempts') {
            outerQueries.push(state)
            const cutoff = state.filters.find(filter => filter[0] === 'lt' && filter[1] === 'expires_at')?.[2]
            let rows = [...attempts.values()].filter(attempt => {
              const order = orders.get(attempt.order_number)
              if (!order || order.status !== 'pending' || order.payment_method !== 'stripe') return false
              if (attempt.provider_started_at == null) return false
              if (cutoff && !(new Date(attempt.expires_at).getTime() < new Date(cutoff).getTime())) return false
              return true
            })
            if (state.gt) rows = rows.filter(attempt => attempt.order_number > state.gt)
            rows.sort((left, right) => left.order_number.localeCompare(right.order_number))
            if (state.limit != null) rows = rows.slice(0, state.limit)
            result = {
              data: rows.map(attempt => ({
                order_number: attempt.order_number,
                expires_at: attempt.expires_at,
                orders: { status: 'pending', payment_method: 'stripe' },
              })),
              error: null,
            }
          }
          return Promise.resolve(result).then(resolve, reject)
        },
      }
      return q
    },
    rpc: async (name, args) => {
      if (name === 'release_checkout_reservation') {
        const order = orders.get(args.p_order_number)
        if (!order || order.status !== 'pending') throw new Error('Paid or already cancelled order cannot be released')
        order.status = 'cancelled'
        order.cancel_reason = args.p_reason
        releases.push(args.p_order_number)
        return { data: null, error: null }
      }
      if (name === 'release_unstarted_stripe_checkout') {
        const order = orders.get(args.p_order_number)
        order.status = 'cancelled'
        releases.push(args.p_order_number)
        return { data: null, error: null }
      }
      throw new Error(`Unexpected RPC ${name}`)
    },
  }

  const { reconcileExpiredStripeReservations } = loadReservations({
    Stripe: class {},
    createHash: crypto.createHash,
    supabaseAdmin,
    recordPayment: async () => { counters.records++ },
    completeOrder: async (provider, paymentId) => {
      counters.completions++
      for (const order of orders.values()) {
        if (`pi_${order.order_number}` === paymentId) order.status = 'paid'
      }
    },
    deliverNotifications: async () => { counters.notifications++ },
    checkoutClaimActive: async () => false,
  })
  return {
    run: options => reconcileExpiredStripeReservations({ stripe, ...options }),
    orders, attempts, releases, updates, outerQueries, attemptReads, counters, stripeCalls,
  }
}

function expiredAttempt(orderNumber, expiresAt = old, overrides = {}) {
  return {
    order_number: orderNumber,
    expires_at: expiresAt,
    provider_scope: scope,
    provider_started_at: old,
    created_at: old,
    session_id: `cs_${orderNumber}`,
    ...overrides,
  }
}

test('sweep rotation moves past more failing head rows than limit and releases newer expired reservations', async () => {
  const h = makeHarness({
    orders: [
      ...['bad-01', 'bad-02', 'bad-03', 'bad-04', 'bad-05'].map(order_number => ({ order_number })),
      { order_number: 'good-01' },
      { order_number: 'good-02' },
    ],
    attempts: [
      ...['bad-01', 'bad-02', 'bad-03', 'bad-04', 'bad-05'].map(order_number => expiredAttempt(order_number, old)),
      expiredAttempt('good-01', newer),
      expiredAttempt('good-02', newer),
    ],
  })

  const first = await h.run({ limit: 2 })
  assert.equal(first.checked, 0)
  assert.equal(first.errors, 2)
  assert.equal(first.released, 0)
  assert.deepEqual(h.releases, [])

  const second = await h.run({ limit: 2 })
  assert.equal(second.errors, 2)
  assert.equal(second.released, 0)
  assert.deepEqual(h.releases, [])

  const third = await h.run({ limit: 2 })
  assert.equal(third.checked, 1)
  assert.equal(third.errors, 1)
  assert.equal(third.released, 1)
  assert.deepEqual(h.releases, ['good-01'])
  assert.equal(h.orders.get('good-01').status, 'cancelled')

  const fourth = await h.run({ limit: 2 })
  assert.equal(fourth.checked, 1)
  assert.equal(fourth.released, 1)
  assert.deepEqual(h.releases, ['good-01', 'good-02'])
  assert.equal(h.orders.get('good-02').status, 'cancelled')

  // Full rotations keep revisiting the failing rows but never double-release.
  for (let run = 0; run < 6; run++) await h.run({ limit: 2 })
  assert.deepEqual(h.releases, ['good-01', 'good-02'])

  const outer = h.outerQueries[0]
  assert.ok(outer.columns.includes('orders!inner'))
  assert.ok(outer.filters.some(filter => filter[0] === 'eq' && filter[1] === 'orders.status' && filter[2] === 'pending'))
  assert.ok(outer.filters.some(filter => filter[0] === 'not' && filter[1] === 'provider_started_at'))
  assert.ok(outer.filters.some(filter => filter[0] === 'lt' && filter[1] === 'expires_at'))
  assert.equal(outer.order.column, 'order_number')
  assert.ok(h.outerQueries.some(query => query.gt), 'later sweeps page forward with a keyset cursor')
  // Every released order was first checked against Stripe; failures never release.
  assert.equal(h.releases.length, 2)
  assert.ok(h.stripeCalls.some(call => call.id === 'cs_good-01'))
  assert.ok(h.stripeCalls.some(call => call.id === 'cs_good-02'))
})

test('manual-review failures are skipped on later rotations while newer rows still get swept', async () => {
  const h = makeHarness({
    orders: [
      { order_number: 'man-01' },
      { order_number: 'man-02' },
      { order_number: 'zgood-01' },
    ],
    attempts: [
      // Provider scope mismatch is a terminal/manual condition until an operator acts.
      expiredAttempt('man-01', old, { provider_scope: '0'.repeat(64) }),
      expiredAttempt('man-02', old, { provider_scope: '0'.repeat(64) }),
      expiredAttempt('zgood-01', newer),
    ],
  })

  const first = await h.run({ limit: 2 })
  assert.equal(first.errors, 2)
  assert.equal(first.skipped, 0)
  assert.deepEqual(h.releases, [])

  const second = await h.run({ limit: 2 })
  assert.equal(second.released, 1)
  assert.deepEqual(h.releases, ['zgood-01'])

  const readsBefore = h.attemptReads.get('man-01') + h.attemptReads.get('man-02')
  const third = await h.run({ limit: 2 })
  assert.equal(third.errors, 0)
  assert.equal(third.skipped, 2)
  assert.equal(third.checked, 0)
  const readsAfter = h.attemptReads.get('man-01') + h.attemptReads.get('man-02')
  assert.equal(readsAfter, readsBefore, 'held manual rows are not re-read on every sweep')
  assert.deepEqual(h.releases, ['zgood-01'])
})

test('paid attempt found during sweep is finalized exactly once across repeated sweeps', async () => {
  const h = makeHarness({
    orders: [{ order_number: 'paid-01' }],
    attempts: [expiredAttempt('paid-01', old)],
    paidSessions: new Set(['paid-01']),
  })

  const first = await h.run({ limit: 5 })
  assert.equal(first.paid, 1)
  assert.equal(h.counters.records, 1)
  assert.equal(h.counters.completions, 1)
  assert.equal(h.counters.notifications, 1)
  assert.equal(h.orders.get('paid-01').status, 'paid')
  assert.deepEqual(h.releases, [])

  const second = await h.run({ limit: 5 })
  assert.equal(second.checked, 0)
  assert.equal(h.counters.records, 1)
  assert.equal(h.counters.completions, 1)
  assert.equal(h.counters.notifications, 1)
  assert.deepEqual(h.releases, [])
})
