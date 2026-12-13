const test = require('node:test')
const assert = require('node:assert/strict')
const { salesTrend } = require('../admin/lib/sales-trend.js')

test('London sales windows cross both clock changes without gaps', () => {
  for (const now of ['2026-04-01T23:15Z','2026-11-01T00:30Z']) {
    const days = salesTrend([], new Date(now), true)
    assert.equal(days.length,30)
    assert.equal(new Set(days.map(d => d.day)).size,30)
    assert.equal(days.at(-1).day, now.includes('04-') ? '2026-04-02' : '2026-11-01')
    assert.equal(days.reduce((sum, d) => sum + d.orders, 0),0)
  }
})
test('paid basis, missing payment timestamps, pence rounding and range cutoff', () => {
  const rows = [
    {created_at:'2026-05-18T15:00Z',paid_at:'2026-05-18T23:15Z',total_gbp:'1.10'},
    {created_at:'2026-05-18T23:25Z',paid_at:null,total_gbp:'2.20'},
    {created_at:'2026-04-19T22:59Z',total_gbp:'3.50'},
  ]
  const now = new Date('2026-05-19T09:00Z')
  const days = salesTrend(rows, now, true)
  assert.deepEqual(days.at(-1),{day:'2026-05-19',orders:2,pence:330})
  assert.equal(days.reduce((sum, d) => sum + d.orders, 0),2)
  assert.equal(salesTrend(rows, now, false).at(-1).pence,220)
})

function route(admin, db) {
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname, '../app/api/admin/dashboard/trend/route.js'), 'utf8')
    .replace(/^import .*$/gm, '').replace('export async function GET', 'return async function GET')
  return new Function('verifyAdmin', 'supabaseAdmin', 'salesTrend', 'errorResponse', source)(
    async () => admin, db, salesTrend, err => { throw err })
}

test('trend rejects unauthenticated reads before querying orders', async () => {
  assert.equal((await route(null, null)()).status, 401)
})

test('trend reads all result pages, exposes only day aggregates, and rejects incomplete totals', async () => {
  const request = new Request('https://example.test/api/admin/dashboard/trend?basis=paid')
  let total = 2
  const db = {
    from(table) { assert.equal(table, 'orders'); return this },
    select(fields) { assert.equal(fields, 'paid_at,created_at,total_gbp'); return this },
    in(field, statuses) { assert.equal(field, 'status'); assert.deepEqual(statuses, ['paid','shipped','delivered']); return this },
    or(expression) { assert.match(expression, /paid_at.is.null,created_at.gte/); return this },
    order() { return this },
    range(offset) {
      return { count:total, data: [{created_at:new Date().toISOString(), total_gbp:offset + 1, customer_email:'private'}] }
    },
  }
  const get = route(true, db)
  const result = await get(request)
  assert.equal(result.headers.get('cache-control'), 'private, no-store')
  const {days} = await result.json()
  assert.equal(days.length, 30)
  assert.deepEqual(days.at(-1), {day:days.at(-1).day, orders:2, pence:300})
  total = 5001
  assert.equal((await get(request)).status, 422)
})
