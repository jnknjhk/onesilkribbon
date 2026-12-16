const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const strip = source => source.replace(/^import .*$/gm, '').replace(/^export /gm, '')
const helpers = new Function(strip(read('admin/api/_helpers.js')) +
  ';return { fetchAll, pageRange }')()

function ilikeRegex(pattern) {
  let out = '^'
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i]
    if (char === '\\') {
      const next = pattern[++i]
      if (next !== undefined) out += next.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      continue
    }
    if (char === '%') { out += '.*'; continue }
    if (char === '_') { out += '.'; continue }
    out += char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  }
  return new RegExp(out + '$', 'i')
}

function parseIlikeOr(expression) {
  let inner = expression
  if (inner.startsWith('(') && inner.endsWith(')')) inner = inner.slice(1, -1)
  const predicates = inner.split(',').map(condition => {
    const match = /^([A-Za-z0-9_]+)\.ilike\.(.*)$/s.exec(condition)
    if (!match) throw new Error('Unsupported test OR condition: ' + condition)
    const [, column, pattern] = match
    return row => ilikeRegex(pattern).test(String(row[column] ?? ''))
  })
  return row => predicates.some(predicate => predicate(row))
}

function couponServer(rows, { missingCodeSearch = false } = {}) {
  const calls = []
  const db = {
    from(table) {
      if (table === 'welcome_coupon_claims') {
        const claims = { select: () => claims, in: async () => ({ data: [], error: null }) }
        return claims
      }
      if (table !== 'coupons') throw new Error('unexpected table ' + table)
      const state = { select: null, options: {}, filters: [], orText: '', offset: 0, limit: 1000 }
      const q = {
        select(columns, options = {}) { state.select = columns; state.options = options; return q },
        order() { return q },
        gt(column, value) { state.filters.push(row => Number(row[column]) > Number(value)); return q },
        lt(column, value) {
          state.filters.push(row => row[column] != null && Date.parse(row[column]) < Date.parse(value))
          return q
        },
        or(expression) {
          state.orText += ' ' + expression
          state.filters.push(parseIlikeOr(expression))
          return q
        },
        range(from, to) {
          state.offset = from
          state.limit = to - from + 1
          return q
        },
        then(resolve, reject) {
          calls.push(state)
          if (missingCodeSearch && /code_search/.test(state.orText)) {
            return Promise.resolve({
              data: null,
              error: { code: '42703', message: 'column coupons.code_search does not exist' },
            }).then(resolve, reject)
          }
          const withComputed = rows.map(row => ({
            ...row, code_search: row.code.toLowerCase().replaceAll('-', ''),
          }))
          const filtered = withComputed.filter(row => state.filters.every(predicate => predicate(row)))
          const page = state.options.head ? null : filtered.slice(state.offset, state.offset + state.limit)
          return Promise.resolve({ data: page, error: null, count: filtered.length }).then(resolve, reject)
        },
      }
      return q
    },
  }
  return { db, calls }
}

function loadCouponsGet(db) {
  const source = strip(read('admin/api/coupons.js'))
  return new Function(
    'supabaseAdmin', 'verifyAdmin', 'recordAdminAction', 'errorResponse', 'fetchAll', 'pageRange',
    `${source};return GET`
  )(
    db, async () => ({ email: 'owner@example.com' }), async () => {},
    (error, options) => Response.json({ error: error?.message || 'error' }, { status: options?.status || 500 }),
    helpers.fetchAll, helpers.pageRange
  )
}

const couponRows = [
  { id: '1', code: 'SUMMER20', description: 'Summer sale', active: true, max_uses: null, uses_count: 0,
    expires_at: null, created_at: '2026-12-05T00:00:00Z', discount_type: 'percentage', discount_value: 20, min_order_gbp: 0 },
  { id: '2', code: 'OSR-K8XM7PR4', description: 'Welcome discount for john_doe@example.com', active: true, max_uses: 1,
    uses_count: 1, expires_at: null, created_at: '2026-12-04T00:00:00Z', discount_type: 'percentage', discount_value: 10, min_order_gbp: 0 },
  { id: '3', code: 'OSR-JOHNDOE2', description: 'Welcome discount for johnxdoe@example.com', active: true, max_uses: 1,
    uses_count: 1, expires_at: null, created_at: '2026-12-04T00:00:00Z', discount_type: 'percentage', discount_value: 10, min_order_gbp: 0 },
]

test('missing code_search falls back to in-memory matching for hyphenless codes', async () => {
  const { db, calls } = couponServer(couponRows, { missingCodeSearch: true })
  const GET = loadCouponsGet(db)
  for (const params of [
    'filter=all&q=osrk8xm',
    'filter=current&q=osrk8xm',
    'filter=used&q=osrk8xm',
  ]) {
    const response = await GET({ url: 'https://admin.test/api/admin/coupons?' + params + '&page=1' })
    assert.equal(response.status, 200, params)
    const body = await response.json()
    assert.deepEqual(body.coupons.map(row => row.code), ['OSR-K8XM7PR4'], params)
    assert.equal(body.total, 1, params)
    assert.equal(body.coupons[0].code_search, undefined, 'internal search column must not leak')
  }
  const sqlPages = calls.filter(call => call.options.count === 'exact')
  assert.equal(sqlPages.length, 3, 'one failed SQL page per request, never the empty hyphenless fallback page')
  assert.ok(sqlPages.every(call => /code_search\.ilike/.test(call.orText)))
  assert.ok(calls.some(call => call.select === '*' && !call.options.count),
    'in-memory scan through listCoupons supplies the hyphenless match')
})

test('missing code_search still matches underscore emails via in-memory listCoupons', async () => {
  const { db, calls } = couponServer(couponRows, { missingCodeSearch: true })
  const GET = loadCouponsGet(db)
  for (const params of [
    'filter=current&q=john_doe%40example.com',
    'filter=all&q=john_doe%40example.com',
  ]) {
    const response = await GET({ url: 'https://admin.test/api/admin/coupons?' + params + '&page=1' })
    assert.equal(response.status, 200, params)
    const body = await response.json()
    assert.deepEqual(body.coupons.map(row => row.code), ['OSR-K8XM7PR4'], params)
    assert.equal(body.total, 1, params)
  }
  const sqlPages = calls.filter(call => call.options.count === 'exact')
  assert.equal(sqlPages.length, 2)
  assert.ok(sqlPages.every(call => call.orText.includes('john\\_doe@example.com')))
  assert.ok(calls.some(call => call.select === '*' && !call.options.count))
})

test('coupon search with code_search present keeps the paged SQL path', async () => {
  const { db, calls } = couponServer(couponRows)
  const GET = loadCouponsGet(db)
  const response = await GET({ url: 'https://admin.test/api/admin/coupons?filter=all&q=osrk8xm&page=1' })
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.deepEqual(body.coupons.map(row => row.code), ['OSR-K8XM7PR4'])
  assert.equal(body.total, 1)
  assert.equal(calls.filter(call => call.options.count === 'exact').length, 1)
  assert.ok(!calls.some(call => call.select === '*' && !call.options.count))
})
