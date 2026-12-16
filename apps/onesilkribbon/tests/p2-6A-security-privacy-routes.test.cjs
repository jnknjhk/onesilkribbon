const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')
const strip = source => source
  .replace(/^import .*$/gm, '')
  .replace(/^export (?=const |function |async function)/gm, '')

function loadRoute(file, bindings, exported) {
  const names = Object.keys(bindings)
  return new Function(...names, strip(read(file)) + `;return {${exported}}`)(...Object.values(bindings))
}

function profileDb({ profile = { id: 'user-1', first_name: 'Saved' }, error = null } = {}) {
  const upserts = []
  return {
    upserts,
    from() {
      return {
        select() {
          return { eq() { return { maybeSingle: async () => ({ data: profile, error }) } } }
        },
        upsert(row, options) {
          upserts.push({ row, options })
          return { select() { return { single: async () => ({ data: row, error: null }) } } }
        },
      }
    },
  }
}

test('profile GET/PATCH returns private no-store responses and validates field types and lengths', async () => {
  const db = profileDb()
  const errorCalls = []
  const { GET, PATCH } = loadRoute('app/api/user/profile/route.js', {
    supabaseAdmin: db,
    getUser: async () => ({ id: 'user-1', email: 'buyer@example.test' }),
    errorResponse: (err, opts) => { errorCalls.push({ err, opts }); return Response.json({ error: 'safe' }, { status: 500 }) },
    ensureUserProfile: async user => ({ id: user.id, email: user.email }),
  }, 'GET,PATCH')

  const get = await GET({})
  assert.equal(get.status, 200)
  assert.equal(get.headers.get('cache-control'), 'private, no-store')
  assert.match(get.headers.get('vary'), /Authorization/)
  assert.equal((await get.json()).profile.first_name, 'Saved')

  for (const body of [
    { first_name: { bad: true } },
    { first_name: 'a'.repeat(101) },
    { last_name: 'b'.repeat(101) },
    { phone: '1'.repeat(41) },
    { last_name: 42 },
  ]) {
    const response = await PATCH({ json: async () => body })
    assert.equal(response.status, 400, JSON.stringify(body))
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
    assert.equal(db.upserts.length, 0)
  }
  const malformed = await PATCH({ json: async () => { throw Error('bad json') } })
  assert.equal(malformed.status, 400)
  assert.equal(db.upserts.length, 0)

  const saved = await PATCH({ json: async () => ({ first_name: '  Ada ', last_name: ' Lovelace ', phone: ' +44 7700 900000 ' }) })
  assert.equal(saved.status, 200)
  assert.equal(saved.headers.get('cache-control'), 'private, no-store')
  assert.equal(db.upserts.length, 1)
  assert.equal(db.upserts[0].row.first_name, 'Ada')
  assert.equal(db.upserts[0].row.last_name, 'Lovelace')
  assert.equal(db.upserts[0].row.phone, '+44 7700 900000')
  assert.equal(db.upserts[0].row.email, 'buyer@example.test')

  const failing = loadRoute('app/api/user/profile/route.js', {
    supabaseAdmin: profileDb({ error: { message: 'db down' } }),
    getUser: async () => ({ id: 'user-1', email: 'buyer@example.test' }),
    errorResponse: () => Response.json({ error: 'safe' }, { status: 500 }),
    ensureUserProfile: async () => null,
  }, 'GET,PATCH')
  const failedGet = await failing.GET({})
  assert.equal(failedGet.status, 500)
  assert.equal(failedGet.headers.get('cache-control'), 'private, no-store')

  const anonymous = loadRoute('app/api/user/profile/route.js', {
    supabaseAdmin: profileDb(),
    getUser: async () => null,
    errorResponse: () => Response.json({ error: 'safe' }, { status: 500 }),
    ensureUserProfile: async () => null,
  }, 'GET,PATCH')
  const denied = await anonymous.GET({})
  assert.equal(denied.status, 401)
  assert.equal(denied.headers.get('cache-control'), 'private, no-store')
  assert.equal(errorCalls.length, 0)
})

test('customer order detail maps malformed uuid database errors to 404 without alerting Sentry', async () => {
  let errorReports = 0
  let queries = 0
  const supabaseAdmin = {
    from() {
      queries++
      const q = {
        select: () => q,
        eq: () => q,
        order: () => q,
        maybeSingle: async () => ({ data: null, error: { code: '22P02', message: 'invalid input syntax for type uuid: "bad"' } }),
      }
      return q
    },
  }
  const { GET } = loadRoute('app/api/user/orders/route.js', {
    supabaseAdmin,
    getUser: async () => ({ id: 'customer-1' }),
    errorResponse: () => { errorReports++; return Response.json({ error: 'safe' }, { status: 500 }) },
    claimGuestOrders: async () => 0,
    currentShipment: () => [],
  }, 'GET')
  const response = await GET({ url: 'https://example.test/api/user/orders?id=not-a-uuid' })
  assert.equal(response.status, 404)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.deepEqual(await response.json(), { error: 'Order not found' })
  assert.equal(errorReports, 0)
  assert.equal(queries, 1)

  const anonymous = loadRoute('app/api/user/orders/route.js', {
    supabaseAdmin,
    getUser: async () => null,
    errorResponse: () => { errorReports++; return Response.json({ error: 'safe' }, { status: 500 }) },
    claimGuestOrders: async () => 0,
    currentShipment: () => [],
  }, 'GET')
  const denied = await anonymous.GET({ url: 'https://example.test/api/user/orders' })
  assert.equal(denied.status, 401)
  assert.equal(denied.headers.get('cache-control'), 'private, no-store')
  assert.equal(errorReports, 0)
})

function maintenanceHarness({ expired = [], checkouts = [], receipts = [] } = {}) {
  const deletes = []
  const audits = []
  const volatile = { expired: [] }
  const supabaseAdmin = {
    from(table) {
      const state = { table, op: 'select', in: {}, lt: {} }
      const builder = {
        select() { return builder },
        in(column, values) { state.in[column] = values; return builder },
        lt(column, value) { state.lt[column] = value; return builder },
        delete() { state.op = 'delete'; return builder },
        then(resolve, reject) {
          let result = { data: null, error: null }
          if (state.op === 'delete') {
            deletes.push(state)
            result = { data: null, error: null }
          } else if (table === 'paypal_sessions') result = { data: volatile.expired, error: null }
          else if (table === 'payment_checkouts') result = { data: checkouts, error: null }
          else if (table === 'payment_receipts') result = { data: receipts, error: null }
          return Promise.resolve(result).then(resolve, reject)
        },
      }
      volatile.expired = expired
      return builder
    },
  }
  const { POST } = loadRoute('admin/api/maintenance.js', {
    supabaseAdmin,
    verifyAdmin: async () => ({ email: 'owner@example.test' }),
    errorResponse: (err) => { throw err },
    REVENUE_STATUSES: ['paid', 'shipped', 'delivered'],
    fetchAll: async () => ({ data: [], error: null }),
    recordAdminAction: async (_admin, action, payload) => { audits.push({ action, payload }) },
  }, 'POST')
  return { POST, deletes, audits }
}

test('maintenance session deletion only removes server-verified expired and unprotected rows', async () => {
  const h = maintenanceHarness({
    expired: [
      { id: 's-eligible', order_number: 'OSR-A' },
      { id: 's-protected', order_number: 'OSR-B' },
    ],
    checkouts: [{ order_number: 'OSR-B' }],
  })
  const response = await h.POST({
    json: async () => ({ action: 'deleteSessions', ids: ['s-eligible', 's-protected', 's-unexpired'] }),
  })
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { success: true, deleted: 1, skipped: 2 })
  assert.equal(h.deletes.length, 1)
  assert.deepEqual(h.deletes[0].in.id, ['s-eligible'])
  assert.ok(h.deletes[0].lt.expires_at)
  assert.deepEqual(h.audits[0].payload.detail, { requested: 3, deleted: 1, skipped: 2 })

  const none = maintenanceHarness({ expired: [] })
  const skipped = await none.POST({ json: async () => ({ action: 'deleteSessions', ids: ['s-1'] }) })
  assert.deepEqual(await skipped.json(), { success: true, deleted: 0, skipped: 1 })
  assert.equal(none.deletes.length, 0)
})

test('media upload rejects oversized declared bodies before parsing form data', async () => {
  const mediaSource = read('admin/api/media.js')
    .replace(/^import [\s\S]*? from ['"][^'"]+['"]$/gm, '')
    .replace(/^export /gm, '')
  const POST = new Function('verifyAdmin', mediaSource + ';return POST')(
    async () => ({ email: 'owner@example.test' })
  )
  let parsed = false
  const response = await POST({
    headers: new Headers({ 'content-length': String(4 * 1024 * 1024 + 300 * 1024) }),
    formData: async () => { parsed = true; throw Error('must not parse') },
  })
  assert.equal(response.status, 413)
  assert.equal(parsed, false)
})
