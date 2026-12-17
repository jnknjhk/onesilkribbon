const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const app = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(app, file), 'utf8').replace(/\r\n/g, '\n')

function createSupabase(tables = {}) {
  const data = { subscribers: [], newsletter_subscribers: [], ...tables }
  let nextId = 0

  function tableApi(table) {
    const state = { op: 'select', filters: [], orders: [], range: null, payload: null }
    const rows = () => (data[table] ||= [])
    const matches = row => state.filters.every(fn => fn(row))
    const execute = () => {
      if (state.op === 'insert') {
        const row = { id: `generated-${++nextId}`, ...state.payload }
        if (table === 'subscribers' && rows().some(r => r.email === row.email)) {
          return { data: null, error: { code: '23505', message: 'duplicate email' } }
        }
        rows().push(row)
        return { data: [row], error: null }
      }
      if (state.op === 'update') {
        const updated = []
        for (const row of rows()) if (matches(row)) { Object.assign(row, state.payload); updated.push(row) }
        return { data: updated, error: null }
      }
      if (state.op === 'delete') {
        const kept = []
        const removed = []
        for (const row of rows()) (matches(row) ? removed : kept).push(row)
        data[table] = kept
        return { data: removed, error: null }
      }
      let out = rows().filter(matches).map(row => ({ ...row }))
      for (const { col, ascending } of [...state.orders].reverse()) {
        out.sort((a, b) => {
          if (a[col] === b[col]) return 0
          if (a[col] == null) return -1
          if (b[col] == null) return 1
          return (a[col] < b[col] ? -1 : 1) * (ascending ? 1 : -1)
        })
      }
      if (state.range) out = out.slice(state.range[0], state.range[1] + 1)
      return { data: out, error: null }
    }
    const api = {
      select() { return api },
      order(col, opts = {}) { state.orders.push({ col, ascending: opts.ascending !== false }); return api },
      ilike(col, pattern) {
        const regex = new RegExp('^' + String(pattern)
          .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
          .replace(/%/g, '.*')
          .replace(/_/g, '.') + '$', 'i')
        state.filters.push(row => regex.test(String(row[col] ?? '')))
        return api
      },
      eq(col, value) { state.filters.push(row => row[col] === value); return api },
      update(payload) { state.op = 'update'; state.payload = payload; return api },
      insert(payload) { state.op = 'insert'; state.payload = payload; return api },
      delete() { state.op = 'delete'; return api },
      limit() { return api },
      range(from, to) { state.range = [from, to]; return Promise.resolve(execute()) },
      then(resolve, reject) { return Promise.resolve(execute()).then(resolve, reject) },
    }
    return api
  }

  return { tables: data, client: { from: table => tableApi(table) } }
}

function loadHelpers() {
  const source = read('admin/api/_helpers.js').replace(/^export (?=function|async function|const)/gm, '')
  return new Function(source + ';return { fetchAll, escapeLike }')()
}

function loadSubscribersApi(tables, { authorized = true } = {}) {
  const supabase = createSupabase(tables)
  const actions = []
  const helpers = loadHelpers()
  const source = read('admin/api/subscribers.js')
    .replace(/^import .*$/gm, '')
    .replace(/^export (?=async function|function|const)/gm, '')
  const api = new Function(
    'supabaseAdmin', 'verifyAdmin', 'errorResponse', 'fetchAll', 'escapeLike', 'auditEmail', 'recordAdminAction', 'normalizeEmail',
    source + ';return { GET, PATCH }',
  )(
    supabase.client,
    async () => authorized ? { email: 'admin@example.test' } : null,
    (error, opts) => Response.json({ error: error.message || String(error), tag: opts?.tag }, { status: 500 }),
    helpers.fetchAll,
    helpers.escapeLike,
    () => 'email-hash',
    async (admin, action, detail) => { actions.push({ action, detail }) },
    value => typeof value === 'string' ? value.trim().toLowerCase() : '',
  )
  return { api, tables: supabase.tables, actions }
}

const get = (api, query = '') => api.GET(new Request('https://shop.example.test/api/admin/subscribers' + query))
const patch = (api, body) => api.PATCH(new Request('https://shop.example.test/api/admin/subscribers', {
  method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
}))

test('subscriber list and CSV export merge legacy newsletter subscribers without overriding unsubscribe state', async () => {
  const h = loadSubscribersApi({
    subscribers: [
      { id: 's1', email: 'new@example.org', source: 'welcome_popup', status: 'pending', verified: false, subscribed_at: '2026-12-10T00:00:00Z', created_at: '2026-12-10T00:00:00Z' },
      { id: 's2', email: 'unsub@example.org', source: 'welcome_popup', status: 'unsubscribed', verified: false, subscribed_at: '2026-12-05T00:00:00Z', created_at: '2026-12-05T00:00:00Z' },
      { id: 's3', email: 'mixed@example.org', source: 'home_newsletter', status: 'active', verified: true, subscribed_at: '2026-12-01T00:00:00Z', created_at: '2026-12-01T00:00:00Z' },
    ],
    newsletter_subscribers: [
      { email: 'OLD@Example.org', subscribed_at: '2026-12-12T00:00:00Z' },
      { email: 'unsub@example.org', subscribed_at: '2026-11-01T00:00:00Z' },
      { email: 'MIXED@example.org', subscribed_at: '2026-12-09T00:00:00Z' },
    ],
  })

  const list = await (await get(h.api, '?page=1')).json()
  assert.equal(list.total, 4)
  assert.deepEqual(list.subscribers.map(row => row.email), ['old@example.org', 'new@example.org', 'unsub@example.org', 'mixed@example.org'])
  assert.deepEqual(list.subscribers[0], {
    id: null,
    email: 'old@example.org',
    source: 'newsletter_subscribers',
    status: 'active',
    verified: true,
    subscribed_at: '2026-12-12T00:00:00Z',
    created_at: '2026-12-12T00:00:00Z',
    legacy: true,
  })
  const unsub = list.subscribers.find(row => row.email === 'unsub@example.org')
  assert.equal(unsub.status, 'unsubscribed')
  assert.equal(unsub.source, 'welcome_popup')

  const all = await (await get(h.api, '?all=1')).json()
  assert.equal(all.total, 4)
  assert.equal(all.subscribers.length, 4)
  assert.ok(all.subscribers.some(row => row.email === 'old@example.org' && row.legacy))
  assert.equal(all.subscribers.filter(row => row.email === 'unsub@example.org').length, 1)

  const welcome = await (await get(h.api, '?source=welcome_popup')).json()
  assert.deepEqual(welcome.subscribers.map(row => row.email).sort(), ['new@example.org', 'unsub@example.org'])
  const legacy = await (await get(h.api, '?source=newsletter_subscribers')).json()
  assert.deepEqual(legacy.subscribers.map(row => row.email), ['old@example.org'])
  const search = await (await get(h.api, '?search=OLD')).json()
  assert.deepEqual(search.subscribers.map(row => row.email), ['old@example.org'])
})

test('subscriber list paginates after merging both tables', async () => {
  const legacyRows = Array.from({ length: 32 }, (_, index) => ({
    email: `legacy-${String(index).padStart(2, '0')}@example.org`,
    subscribed_at: `2026-11-${String((index % 28) + 1).padStart(2, '0')}T00:00:00Z`,
  }))
  const h = loadSubscribersApi({ newsletter_subscribers: legacyRows })
  const first = await (await get(h.api, '?page=1')).json()
  const second = await (await get(h.api, '?page=2')).json()
  assert.equal(first.total, 32)
  assert.equal(first.totalPages, 2)
  assert.equal(first.subscribers.length, 30)
  assert.equal(second.subscribers.length, 2)
  assert.equal(new Set([...first.subscribers, ...second.subscribers].map(row => row.email)).size, 32)
})

test('all=1 subscriber export rejects results above the hard export limit', async () => {
  const rows = Array.from({ length: 10001 }, (_, index) => ({
    id: `s-${index}`, email: `subscriber-${index}@example.org`, source: 'welcome_popup',
    status: 'active', verified: true, subscribed_at: '2026-12-01T00:00:00Z', created_at: '2026-12-01T00:00:00Z',
  }))
  const h = loadSubscribersApi({ subscribers: rows })
  const response = await get(h.api, '?all=1')
  assert.equal(response.status, 413)
  const body = await response.json()
  assert.match(body.error, /10000/)
  assert.equal(body.subscribers, undefined)
  // Normal paginated requests continue to work with the same merged totals.
  const list = await (await get(h.api, '?page=2')).json()
  assert.equal(list.total, 10001)
  assert.equal(list.subscribers.length, 30)
})

test('admin unsubscribe creates a suppression record for legacy contacts and cleans the legacy row', async () => {
  const h = loadSubscribersApi({
    subscribers: [],
    newsletter_subscribers: [{ email: 'Legacy@Example.org', subscribed_at: '2026-12-01T00:00:00Z' }],
  })
  const res = await patch(h.api, { email: ' Legacy@Example.org ', unsubscribed: true })
  assert.equal(res.status, 200)
  const body = await res.json()
  assert.equal(body.subscriber.email, 'legacy@example.org')
  assert.equal(body.subscriber.status, 'unsubscribed')
  assert.equal(h.tables.subscribers.length, 1)
  assert.equal(h.tables.subscribers[0].verified, false)
  assert.equal(h.tables.subscribers[0].source, 'newsletter_subscribers')
  assert.equal(h.tables.newsletter_subscribers.length, 0)
  assert.deepEqual(h.actions.map(entry => entry.action), ['subscriber.unsubscribe'])

  const list = await (await get(h.api)).json()
  assert.equal(list.total, 1)
  assert.equal(list.subscribers[0].email, 'legacy@example.org')
  assert.equal(list.subscribers[0].status, 'unsubscribed')
  assert.equal(list.subscribers[0].legacy, undefined)
})

test('admin unsubscribe of a tracked subscriber also removes a duplicate legacy row', async () => {
  const h = loadSubscribersApi({
    subscribers: [{ id: 's1', email: 'dup@example.org', source: 'welcome_popup', status: 'active', verified: true, subscribed_at: '2026-12-01T00:00:00Z', created_at: '2026-12-01T00:00:00Z' }],
    newsletter_subscribers: [{ email: 'DUP@example.org', subscribed_at: '2026-11-01T00:00:00Z' }],
  })
  const res = await patch(h.api, { id: 's1', unsubscribed: true })
  assert.equal(res.status, 200)
  assert.equal(h.tables.subscribers[0].status, 'unsubscribed')
  assert.equal(h.tables.subscribers[0].verified, false)
  assert.equal(h.tables.newsletter_subscribers.length, 0)
  assert.deepEqual(h.actions.map(entry => entry.action), ['subscriber.unsubscribe'])

  const missing = await patch(h.api, { id: 'missing', unsubscribed: true })
  assert.equal(missing.status, 404)
  assert.equal(h.actions.length, 1)
})
