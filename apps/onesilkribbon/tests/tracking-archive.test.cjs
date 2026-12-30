const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { PGlite } = require('@electric-sql/pglite')
const fs = require('node:fs')
const path = require('node:path')

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
function load(file, bindings, exported) {
  const source = read(file).replace(/^import .*$/gm, '').replace(/^export (?=const |function |async function)/gm, '')
  return new Function(...Object.keys(bindings), source + `;return ${exported}`)(...Object.values(bindings))
}
const trackingParcels = load('lib/tracking-parcels.js', {}, '({ aftershipSlug, carrierKey, currentShipment })')

let db
before(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb);
    create or replace function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
  `)
  await db.exec(read('supabase/schema.sql'))
  await db.exec(read('supabase/migrations/2026-11-30-tracking-archive-integrity.sql'))
  await db.exec(read('supabase/migrations/2026-12-01-tracking-parcel-identity.sql'))
})
after(async () => { await db?.close() })

const orderId = '90000000-0000-4000-8000-000000000001'
const event = { tracking_number: 'TRACK1', carrier: 'Royal Mail', status: 'InTransit', message: 'Departed hub', location: 'London', event_time: '2026-11-01T10:00:00Z' }

test('archiving the same checkpoint twice stores exactly one row', async () => {
  await db.query("insert into orders(id,order_number,customer_email,status,subtotal_gbp,total_gbp,shipping_name,shipping_line1,shipping_city,shipping_postcode) values($1,'T-1','x@example.com','shipped',10,10,'Buyer','1 St','London','A1 1AA')", [orderId])
  const first = await db.query('select archive_tracking_events($1,$2::jsonb) n', [orderId, JSON.stringify([event])])
  assert.equal(first.rows[0].n, 1)
  const second = await db.query('select archive_tracking_events($1,$2::jsonb) n', [orderId, JSON.stringify([event])])
  assert.equal(second.rows[0].n, 0)
  const count = await db.query('select count(*)::int n from tracking_events where order_id=$1', [orderId])
  assert.equal(count.rows[0].n, 1)
})

test('concurrent duplicate archives cannot double-write a checkpoint', async () => {
  const otherId = '90000000-0000-4000-8000-000000000002'
  await db.query("insert into orders(id,order_number,customer_email,status,subtotal_gbp,total_gbp,shipping_name,shipping_line1,shipping_city,shipping_postcode) values($1,'T-2','x@example.com','shipped',10,10,'Buyer','1 St','London','A1 1AA')", [otherId])
  await Promise.all([
    db.query('select archive_tracking_events($1,$2::jsonb)', [otherId, JSON.stringify([event])]),
    db.query('select archive_tracking_events($1,$2::jsonb)', [otherId, JSON.stringify([event])]),
  ])
  const count = await db.query('select count(*)::int n from tracking_events where order_id=$1', [otherId])
  assert.equal(count.rows[0].n, 1)
})

test('invalid or unbounded tracking payloads are rejected before writing', async () => {
  const before = (await db.query('select count(*)::int n from tracking_events')).rows[0].n
  await assert.rejects(db.query('select archive_tracking_events($1,$2::jsonb)', [orderId, JSON.stringify([{ ...event, event_time: null }])]), /invalid_tracking_events/)
  await assert.rejects(db.query('select archive_tracking_events($1,$2::jsonb)', [orderId, JSON.stringify([{ ...event, tracking_number: '' }])]), /invalid_tracking_events/)
  assert.equal((await db.query('select count(*)::int n from tracking_events')).rows[0].n, before)
})

let orderSeq = 10
async function insertOrder() {
  orderSeq++
  const id = `90000000-0000-4000-8000-0000000000${orderSeq}`
  await db.query("insert into orders(id,order_number,customer_email,status,subtotal_gbp,total_gbp,shipping_name,shipping_line1,shipping_city,shipping_postcode) values($1,$2,'x@example.com','shipped',10,10,'Buyer','1 St','London','A1 1AA')", [id, `T-${orderSeq}`])
  return id
}
const archive = (id, events) => db.query('select archive_tracking_events($1,$2::jsonb) n', [id, JSON.stringify(events)])

test('different parcels keep separate history even with the same time and message', async () => {
  const id = await insertOrder()
  const base = { status: 'Delivered', message: 'Delivered', location: 'London', event_time: '2026-11-05T09:00:00Z' }
  const points = [
    { ...base, tracking_number: 'SAME1', carrier: 'Royal Mail' },
    { ...base, tracking_number: 'SAME1', carrier: 'DHL' },
    { ...base, tracking_number: 'OTHER2', carrier: 'DHL' },
    // Historical rows may have no carrier; they are still their own parcel.
    { ...base, tracking_number: 'SAME1', carrier: null },
  ]
  assert.equal((await archive(id, points)).rows[0].n, 4)
  assert.equal((await archive(id, points)).rows[0].n, 0, 'an exact replay is deduplicated')

  const rows = (await db.query(
    'select tracking_number, carrier from tracking_events where order_id=$1', [id])).rows
  assert.deepEqual(rows.map(row => `${row.tracking_number}|${row.carrier ?? ''}`).sort(), [
    'OTHER2|DHL', 'SAME1|', 'SAME1|DHL', 'SAME1|Royal Mail',
  ])
})

test('the same parcel checkpoint is still stored once', async () => {
  const id = await insertOrder()
  const point = { ...event, tracking_number: 'ONLY1' }
  assert.equal((await archive(id, [point, point])).rows[0].n, 1)
  assert.equal((await archive(id, [point])).rows[0].n, 0)
  assert.equal((await db.query(
    'select count(*)::int n from tracking_events where order_id=$1', [id])).rows[0].n, 1)
})

function trackingRoute({ order, archived = [], deliveredUpdate = null, rpcError = null }) {
  const calls = { updates: [], rpc: [] }
  const supabaseAdmin = {
    from(table) {
      const state = {}
      let update = null
      const q = {
        select: () => q,
        eq: (column, value) => { state[column] = value; return q },
        in: (column, values) => { state[column] = values; return q },
        order: () => q,
        maybeSingle: async () => ({ data: table === 'orders' ? (update ? deliveredUpdate : order) : null, error: null }),
        update: values => { update = values; return q },
        then: (resolve, reject) => {
          if (table === 'tracking_events') return Promise.resolve({ data: archived, error: null }).then(resolve, reject)
          if (table === 'orders' && update) {
            calls.updates.push({ values: update, state })
            return Promise.resolve({ data: deliveredUpdate, error: null }).then(resolve, reject)
          }
          return Promise.resolve({ data: null, error: null }).then(resolve, reject)
        },
      }
      return q
    },
    rpc: async (name, args) => { calls.rpc.push({ name, args }); return { data: 0, error: rpcError } },
  }
  const POST = load('app/api/tracking/route.js', {
    supabaseAdmin,
    ...trackingParcels,
    fetch: async () => { throw Error('carrier down') },
  }, 'POST')
  return { POST, calls }
}

const baseOrder = {
  id: orderId, order_number: 'T-1', customer_email: 'x@example.com', status: 'shipped',
  created_at: '2026-11-01T09:00:00Z', shipped_at: '2026-11-01T12:00:00Z', delivered_at: null,
  tracking_number: 'TRACK1', tracking_carrier: 'Royal Mail', shipping_name: 'Buyer Name',
  shipping_city: 'London', shipping_country: 'GB',
}

test('a carrier outage shows archived history and the known delivered state instead of in-transit', async () => {
  process.env.AFTERSHIP_API_KEY = 'test-key'
  try {
    const archived = [
      { tracking_number: 'TRACK1', carrier: 'Royal Mail', event_time: '2026-11-02T09:00:00Z', message: 'Delivered', location: 'London', status: 'Delivered', created_at: '2026-11-02T09:00:00Z' },
      { tracking_number: 'TRACK1', carrier: 'Royal Mail', event_time: '2026-11-01T10:00:00Z', message: 'Departed hub', location: 'London', status: 'InTransit', created_at: '2026-11-01T10:00:00Z' },
    ]
    const h = trackingRoute({ order: { ...baseOrder, delivered_at: '2026-11-02T09:00:00Z' }, archived })
    const response = await h.POST({ json: async () => ({ order: 'T-1', email: 'x@example.com' }) })
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.equal(body.status, 'Delivered')
    assert.equal(body.statusStep, 4)
    assert.deepEqual(body.events.map(event => event.message), ['Delivered', 'Departed hub'])
    assert.ok(body.events[0].date)
  } finally {
    delete process.env.AFTERSHIP_API_KEY
  }
})

test('a shipped order with no cached checkpoints still shows a usable dispatch history', async () => {
  process.env.AFTERSHIP_API_KEY = 'test-key'
  try {
    const h = trackingRoute({ order: baseOrder, archived: [] })
    const body = await (await h.POST({ json: async () => ({ order: 'T-1', email: 'x@example.com' }) })).json()
    assert.equal(body.status, 'InTransit')
    assert.equal(body.statusStep, 3)
    assert.equal(body.events[0].message, 'Order dispatched')
  } finally {
    delete process.env.AFTERSHIP_API_KEY
  }
})

test('a manually delivered order without a tracking number reports delivered', async () => {
  const h = trackingRoute({ order: { ...baseOrder, tracking_number: null, status: 'delivered', delivered_at: '2026-11-03T09:00:00Z' } })
  const body = await (await h.POST({ json: async () => ({ order: 'T-1', email: 'x@example.com' }) })).json()
  assert.equal(body.status, 'Delivered')
  assert.equal(body.statusStep, 4)
  assert.equal(body.events[0].message, 'Order delivered')
})

function trackingRaceRoute({ order, latestOrder, archived = [], tracking, updateResult = null }) {
  let orderReads = 0
  const calls = { updates: [], rpc: [] }
  const supabaseAdmin = {
    from(table) {
      const state = {}
      let update = null
      const q = {
        select: () => q,
        eq: (column, value) => { state[column] = value; return q },
        in: (column, values) => { state[column] = values; return q },
        order: () => q,
        maybeSingle: async () => {
          if (table === 'orders' && !update) {
            orderReads++
            return { data: orderReads === 1 ? order : (latestOrder || order), error: null }
          }
          if (table === 'orders' && update) {
            calls.updates.push({ values: update, state })
            return { data: updateResult, error: null }
          }
          return { data: null, error: null }
        },
        update: values => { update = values; return q },
        then: (resolve, reject) => {
          if (table === 'tracking_events' && !update) {
            return Promise.resolve({ data: archived, error: null }).then(resolve, reject)
          }
          return Promise.resolve({ data: null, error: null }).then(resolve, reject)
        },
      }
      return q
    },
    rpc: async (name, args) => { calls.rpc.push({ name, args }); return { data: 1, error: null } },
  }
  const POST = load('app/api/tracking/route.js', {
    supabaseAdmin,
    ...trackingParcels,
    fetch: async () => {
      if (tracking === 'timeout') throw Error('carrier timeout')
      return Response.json({ data: { tracking } })
    },
  }, 'POST')
  return { POST, calls }
}

const oldOrder = {
  ...baseOrder, tracking_number: 'OLD1', tracking_carrier: 'Royal Mail', status: 'shipped',
}
const newOrder = {
  ...baseOrder, tracking_number: 'NEW2', tracking_carrier: 'Royal Mail', status: 'shipped',
}

test('a late delivered response for the previous parcel cannot advance a replaced shipment', async () => {
  process.env.AFTERSHIP_API_KEY = 'test-key'
  try {
    const h = trackingRaceRoute({
      order: oldOrder,
      latestOrder: newOrder,
      archived: [
        { tracking_number: 'OLD1', carrier: 'Royal Mail', event_time: '2026-11-02T09:00:00Z', message: 'Old parcel delivered', status: 'Delivered' },
        { tracking_number: 'NEW2', carrier: 'Royal Mail', event_time: '2026-11-03T09:00:00Z', message: 'New parcel in transit', status: 'InTransit' },
      ],
      tracking: {
        tracking_number: 'OLD1', slug: 'royal-mail', tag: 'Delivered',
        checkpoints: [{ tag: 'Delivered', message: 'Delivered to the old address', checkpoint_time: '2026-11-02T09:00:00Z' }],
      },
    })
    const response = await h.POST({ json: async () => ({ order: 'T-1', email: 'x@example.com' }) })
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.equal(body.status, 'InTransit')
    assert.equal(body.trackingNumber, 'NEW2')
    assert.deepEqual(body.events.map(event => event.message), ['New parcel in transit'])
    assert.equal(h.calls.updates.length, 0, 'the old parcel response never marks the order delivered')
    // The old checkpoints may still be archived for the back office.
    assert.ok(h.calls.rpc.some(call =>
      call.name === 'archive_tracking_events' &&
      call.args.p_events.every(event => event.tracking_number === 'OLD1')))
  } finally {
    delete process.env.AFTERSHIP_API_KEY
  }
})

test('an old parcel delivered while the new parcel is in transit is not shown as current progress', async () => {
  process.env.AFTERSHIP_API_KEY = 'test-key'
  try {
    const h = trackingRaceRoute({
      order: oldOrder,
      latestOrder: newOrder,
      archived: [
        { tracking_number: 'OLD1', carrier: 'Royal Mail', event_time: '2026-11-02T09:00:00Z', message: 'Old parcel delivered', status: 'Delivered' },
        { tracking_number: 'NEW2', carrier: 'Royal Mail', event_time: '2026-11-03T09:00:00Z', message: 'New parcel in transit', status: 'InTransit' },
      ],
      tracking: 'timeout',
    })
    const body = await (await h.POST({ json: async () => ({ order: 'T-1', email: 'x@example.com' }) })).json()
    assert.equal(body.status, 'InTransit')
    assert.equal(body.statusStep, 3)
    assert.deepEqual(body.events.map(event => event.message), ['New parcel in transit'])
  } finally {
    delete process.env.AFTERSHIP_API_KEY
  }
})

test('a late delivered response during a refund cannot change the refunded status', async () => {
  process.env.AFTERSHIP_API_KEY = 'test-key'
  try {
    const refunded = { ...oldOrder, status: 'refunded' }
    const h = trackingRaceRoute({
      order: oldOrder,
      latestOrder: refunded,
      tracking: {
        tracking_number: 'OLD1', slug: 'royal-mail', tag: 'Delivered',
        checkpoints: [{ tag: 'Delivered', message: 'Delivered after refund', checkpoint_time: '2026-11-02T09:00:00Z' }],
      },
    })
    const response = await h.POST({ json: async () => ({ order: 'T-1', email: 'x@example.com' }) })
    const body = await response.json()
    assert.equal(body.status, 'refunded')
    assert.notEqual(body.status, 'Delivered')
    assert.equal(h.calls.updates.length, 0)
  } finally {
    delete process.env.AFTERSHIP_API_KEY
  }
})

test('a late delivered response during cancellation cannot change the cancelled status', async () => {
  process.env.AFTERSHIP_API_KEY = 'test-key'
  try {
    const cancelled = { ...oldOrder, status: 'cancelled' }
    const h = trackingRaceRoute({
      order: oldOrder,
      latestOrder: cancelled,
      tracking: {
        tracking_number: 'OLD1', slug: 'royal-mail', tag: 'Delivered',
        checkpoints: [{ tag: 'Delivered', message: 'Delivered after cancellation', checkpoint_time: '2026-11-02T09:00:00Z' }],
      },
    })
    const body = await (await h.POST({ json: async () => ({ order: 'T-1', email: 'x@example.com' }) })).json()
    assert.equal(body.status, 'cancelled')
    assert.equal(h.calls.updates.length, 0)
  } finally {
    delete process.env.AFTERSHIP_API_KEY
  }
})

test('a delivered update is conditional on the parcel identity that was queried', async () => {
  process.env.AFTERSHIP_API_KEY = 'test-key'
  try {
    const delivered = { ...oldOrder, status: 'delivered', delivered_at: '2026-11-02T09:00:00Z' }
    const h = trackingRaceRoute({
      order: oldOrder,
      latestOrder: oldOrder,
      tracking: {
        tracking_number: 'OLD1', slug: 'royal-mail', tag: 'Delivered',
        checkpoints: [{ tag: 'Delivered', message: 'Delivered', checkpoint_time: '2026-11-02T09:00:00Z' }],
      },
      updateResult: delivered,
    })
    const body = await (await h.POST({ json: async () => ({ order: 'T-1', email: 'x@example.com' }) })).json()
    assert.equal(body.status, 'Delivered')
    assert.equal(h.calls.updates.length, 1)
    assert.equal(h.calls.updates[0].state.tracking_number, 'OLD1')
    assert.equal(h.calls.updates[0].state.tracking_carrier, 'Royal Mail')
    assert.deepEqual(h.calls.updates[0].state.status, ['paid', 'shipped'])
  } finally {
    delete process.env.AFTERSHIP_API_KEY
  }
})

test('a delivered checkpoint from the previous carrier does not mark the current shipment delivered', async () => {
  process.env.AFTERSHIP_API_KEY = 'test-key'
  try {
    const current = { ...baseOrder, tracking_number: 'TRACK1', tracking_carrier: 'DHL', status: 'shipped', delivered_at: null }
    const h = trackingRoute({
      order: current,
      archived: [
        { tracking_number: 'TRACK1', carrier: 'Royal Mail', event_time: '2026-11-02T09:00:00Z', message: 'Delivered by Royal Mail', status: 'Delivered' },
        { tracking_number: 'TRACK1', carrier: 'DHL', event_time: '2026-11-01T10:00:00Z', message: 'Collected by DHL', status: 'InTransit' },
      ],
    })
    const body = await (await h.POST({ json: async () => ({ order: 'T-1', email: 'x@example.com' }) })).json()
    assert.equal(body.status, 'InTransit')
    assert.equal(body.statusStep, 3)
    assert.deepEqual(body.events.map(event => event.message), ['Collected by DHL'])
    assert.equal(h.calls.updates.length, 0, 'the order is not marked delivered by the old carrier')
  } finally {
    delete process.env.AFTERSHIP_API_KEY
  }
})

test('a legacy delivered_at from the previous parcel cannot mark the current shipment delivered', async () => {
  process.env.AFTERSHIP_API_KEY = 'test-key'
  try {
    const h = trackingRoute({
      order: {
        ...baseOrder, tracking_number: 'TRACK1', tracking_carrier: 'DHL', status: 'shipped',
        delivered_at: '2026-11-02T09:00:00Z',
      },
      archived: [
        { tracking_number: 'TRACK1', carrier: 'Royal Mail', event_time: '2026-11-02T09:00:00Z', message: 'Delivered by Royal Mail', status: 'Delivered' },
        { tracking_number: 'TRACK1', carrier: 'DHL', event_time: '2026-11-01T10:00:00Z', message: 'Collected by DHL', status: 'InTransit' },
      ],
    })
    const body = await (await h.POST({ json: async () => ({ order: 'T-1', email: 'x@example.com' }) })).json()
    assert.equal(body.status, 'InTransit')
    assert.notEqual(body.status, 'Delivered')
    assert.deepEqual(body.events.map(event => event.message), ['Collected by DHL'])
    assert.equal(h.calls.updates.length, 0)
  } finally {
    delete process.env.AFTERSHIP_API_KEY
  }
})

test('a refunded order keeps its refunded status even with a legacy delivered timestamp', async () => {
  const h = trackingRoute({
    order: { ...baseOrder, status: 'refunded', delivered_at: '2026-11-02T09:00:00Z' },
    archived: [],
  })
  const body = await (await h.POST({ json: async () => ({ order: 'T-1', email: 'x@example.com' }) })).json()
  assert.equal(body.status, 'refunded')
  assert.notEqual(body.status, 'Delivered')
})

test('an archived delivered row without a carrier cannot advance the current shipment', async () => {
  process.env.AFTERSHIP_API_KEY = 'test-key'
  try {
    const h = trackingRoute({
      order: { ...baseOrder, tracking_carrier: 'DHL', status: 'shipped', delivered_at: null },
      archived: [
        { tracking_number: 'TRACK1', carrier: null, event_time: '2026-11-02T09:00:00Z', message: 'Delivered (carrier unknown)', status: 'Delivered' },
      ],
    })
    const body = await (await h.POST({ json: async () => ({ order: 'T-1', email: 'x@example.com' }) })).json()
    assert.equal(body.status, 'InTransit')
    assert.deepEqual(body.events.map(event => event.message), ['Order dispatched'])
    assert.equal(h.calls.updates.length, 0)
  } finally {
    delete process.env.AFTERSHIP_API_KEY
  }
})

test('a carrier alias for the same parcel is still shown as current progress', async () => {
  process.env.AFTERSHIP_API_KEY = 'test-key'
  try {
    const h = trackingRoute({
      order: baseOrder,
      archived: [
        { tracking_number: 'TRACK1', carrier: 'Royal Mail Group', event_time: '2026-11-02T09:00:00Z', message: 'Delivered', location: 'London', status: 'Delivered' },
      ],
    })
    const body = await (await h.POST({ json: async () => ({ order: 'T-1', email: 'x@example.com' }) })).json()
    assert.equal(body.status, 'Delivered')
    assert.deepEqual(body.events.map(event => event.message), ['Delivered'])
  } finally {
    delete process.env.AFTERSHIP_API_KEY
  }
})

test('the current carrier’s delivered checkpoint is shown and advances the order', async () => {
  process.env.AFTERSHIP_API_KEY = 'test-key'
  try {
    const delivered = { ...baseOrder, tracking_number: 'TRACK1', tracking_carrier: 'DHL', status: 'delivered', delivered_at: '2026-11-04T09:00:00Z' }
    const h = trackingRaceRoute({
      order: { ...baseOrder, tracking_number: 'TRACK1', tracking_carrier: 'DHL' },
      latestOrder: { ...baseOrder, tracking_number: 'TRACK1', tracking_carrier: 'DHL' },
      tracking: {
        tracking_number: 'TRACK1', slug: 'dhl', tag: 'Delivered',
        checkpoints: [{ tag: 'Delivered', message: 'Delivered by DHL', checkpoint_time: '2026-11-04T09:00:00Z' }],
      },
      updateResult: delivered,
    })
    const body = await (await h.POST({ json: async () => ({ order: 'T-1', email: 'x@example.com' }) })).json()
    assert.equal(body.status, 'Delivered')
    assert.equal(body.statusStep, 4)
    assert.deepEqual(body.events.map(event => event.message), ['Delivered by DHL'])
    assert.equal(h.calls.updates.length, 1)
    assert.equal(h.calls.updates[0].state.tracking_carrier, 'DHL')
  } finally {
    delete process.env.AFTERSHIP_API_KEY
  }
})

test('a late delivered response for the previous carrier cannot advance the same tracking number under a new carrier', async () => {
  process.env.AFTERSHIP_API_KEY = 'test-key'
  try {
    const h = trackingRaceRoute({
      order: { ...baseOrder, tracking_number: 'TRACK1', tracking_carrier: 'Royal Mail', status: 'shipped' },
      latestOrder: { ...baseOrder, tracking_number: 'TRACK1', tracking_carrier: 'DHL', status: 'shipped' },
      tracking: {
        tracking_number: 'TRACK1', slug: 'royal-mail', tag: 'Delivered',
        checkpoints: [{ tag: 'Delivered', message: 'Delivered by Royal Mail', checkpoint_time: '2026-11-02T09:00:00Z' }],
      },
    })
    const body = await (await h.POST({ json: async () => ({ order: 'T-1', email: 'x@example.com' }) })).json()
    assert.equal(body.status, 'InTransit')
    assert.notEqual(body.status, 'Delivered')
    assert.equal(h.calls.updates.length, 0, 'the order is not advanced by a carrier that no longer owns the parcel')
  } finally {
    delete process.env.AFTERSHIP_API_KEY
  }
})

test('the back office still sees archived history for every parcel on the order', async () => {
  const events = [
    { id: 'e1', order_id: orderId, tracking_number: 'OLD1', carrier: 'Royal Mail', status: 'Delivered', message: 'Same checkpoint', location: 'London', event_time: '2026-11-02T09:00:00Z' },
    { id: 'e2', order_id: orderId, tracking_number: 'NEW2', carrier: 'DHL', status: 'InTransit', message: 'Same checkpoint', location: 'London', event_time: '2026-11-02T09:00:00Z' },
  ]
  const adminOrder = {
    id: orderId, order_number: 'T-1', customer_email: 'x@example.com', status: 'shipped',
    tracking_number: 'NEW2', tracking_carrier: 'DHL',
  }
  const supabaseAdmin = {
    from(table) {
      const filters = {}
      const rows = () => {
        if (table === 'tracking_events') return events
        if (table === 'order_items' || table === 'email_log' || table === 'payment_disputes') return []
        return []
      }
      const q = {
        select: () => q,
        eq: (column, value) => { filters[column] = value; return q },
        in: () => q,
        order: () => q,
        maybeSingle: async () => ({ data: table === 'orders' ? adminOrder : null, error: null }),
        then: (resolve, reject) => Promise.resolve({ data: rows(), error: null }).then(resolve, reject),
      }
      return q
    },
  }
  const GET = load('admin/api/orders.js', {
    supabaseAdmin,
    verifyAdmin: async () => ({ email: 'owner@example.test' }),
    errorResponse: (err, options) => Response.json({ error: err.message }, { status: options?.status || 500 }),
    ORDER_TABS: [], DEFAULT_ORDER_TAB: 'all', tabStatuses: () => null, CAN: {},
    cleanSearch: () => '', isMissingRpc: () => false,
    attachInternalPackingNames: async (db, items) => items,
    canAccessInternalProductNames: async () => false,
  }, 'GET')

  const response = await GET({ url: 'https://onesilkribbon.test/api/admin/orders?number=T-1' })
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.deepEqual(body.events.map(event => `${event.tracking_number}|${event.carrier}`),
    ['OLD1|Royal Mail', 'NEW2|DHL'])
})

test('the tracking route archives fresh carrier checkpoints through the deduplicating RPC', async () => {
  process.env.AFTERSHIP_API_KEY = 'test-key'
  const originalFetch = global.fetch
  try {
    const calls = { rpc: [], updates: [] }
    const supabaseAdmin = {
      from(table) {
        const state = {}
        let update = null
        const q = {
          select: () => q, eq: (c, v) => { state[c] = v; return q }, in: (c, v) => { state[c] = v; return q },
          order: () => q,
          maybeSingle: async () => {
            if (table === 'orders' && update) calls.updates.push({ values: update, state })
            return { data: update ? { ...baseOrder, status: 'delivered', delivered_at: '2026-11-02T09:00:00Z' } : baseOrder, error: null }
          },
          update: values => { update = values; return q },
          then: (resolve, reject) => {
            if (table === 'tracking_events' && !update) return Promise.resolve({ data: [], error: null }).then(resolve, reject)
            if (table === 'orders' && update) { calls.updates.push({ values: update, state }); return Promise.resolve({ data: { ...baseOrder, status: 'delivered', delivered_at: '2026-11-02T09:00:00Z' }, error: null }).then(resolve, reject) }
            return Promise.resolve({ data: null, error: null }).then(resolve, reject)
          },
        }
        return q
      },
      rpc: async (name, args) => { calls.rpc.push({ name, args }); return { data: 1, error: null } },
    }
    const POST = load('app/api/tracking/route.js', { supabaseAdmin, ...trackingParcels, fetch: async url => {
      if (String(url).includes('oauth2/token')) return Response.json({ access_token: 'token' })
      return Response.json({ data: { tracking: {
        tag: 'Delivered', expected_delivery: '2026-11-05',
        checkpoints: [{ tag: 'Delivered', message: 'Delivered', location: 'London', checkpoint_time: '2026-11-02T09:00:00Z' }],
      } } })
    } }, 'POST')
    const body = await (await POST({ json: async () => ({ order: 'T-1', email: 'x@example.com' }) })).json()
    assert.equal(body.status, 'Delivered')
    assert.deepEqual(body.events[0].message, 'Delivered')
    const archived = calls.rpc.find(call => call.name === 'archive_tracking_events')
    assert.ok(archived, 'fresh checkpoints go through the deduplicating RPC')
    assert.ok(archived.args.p_events.every(event =>
      event.carrier === 'Royal Mail' && event.tracking_number === 'TRACK1'),
    'every archived checkpoint carries the parcel identity')
    assert.ok(calls.updates.some(call => call.values.status === 'delivered' && call.state.status?.includes('shipped')))
  } finally {
    delete process.env.AFTERSHIP_API_KEY
    global.fetch = originalFetch
  }
})
