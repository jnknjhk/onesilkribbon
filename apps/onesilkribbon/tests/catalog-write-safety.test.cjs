const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { PGlite } = require('@electric-sql/pglite')
const root = path.resolve(__dirname, '../../..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')
function load(file, bindings, exported) {
  return new Function(...Object.keys(bindings), read(file).replace(/^import .*$/gm, '').replace(/^export /gm, '') + `;return ${exported}`)(...Object.values(bindings))
}
const parseStockQuantity = load('apps/onesilkribbon/admin/lib/stock-quantity.js', {}, 'parseStockQuantity')
const errorResponse = () => Response.json({ error: 'Please retry' }, { status: 500 })
function database(respond) {
  const calls = []
  return { calls, from(table) {
    const call = { table, operation: 'read', filters: [] }
    calls.push(call)
    const q = {
      select(columns, options) { call.columns = columns; call.options = options; return q },
      eq(key, value) { call.filters.push(['eq', key, value]); return q },
      is(key, value) { call.filters.push(['is', key, value]); return q },
      in(key, value) { call.filters.push(['in', key, value]); return q },
      update(row) { call.operation = 'update'; call.row = row; return q },
      insert(row) { call.operation = 'insert'; call.row = row; return q },
      delete() { call.operation = 'delete'; return q },
      order() { return q }, maybeSingle() { return q }, single() { return q },
      then(resolve, reject) { return Promise.resolve().then(() => respond(call)).then(resolve, reject) },
    }
    return q
  } }
}
function stock({ rpcResult = [], rpcError = null, authorized = true } = {}) {
  const calls = []
  let invalidations = 0
  const supabaseAdmin = {
    rpc: async (name, args) => {
      calls.push({ name, args })
      return rpcError ? { data: null, error: rpcError } : { data: rpcResult, error: null }
    },
  }
  const PATCH = load('apps/onesilkribbon/admin/api/stock.js', { supabaseAdmin, recordAdminAction: async () => {},
    verifyAdmin: async () => authorized, errorResponse, parseStockQuantity,
    revalidateProductDetails: () => { invalidations++ } }, 'PATCH')
  return { calls, get invalidations() { return invalidations }, patch: body => PATCH({ json: async () => body }) }
}

test('stock parser rejects values that previously became zero or truncated integers', () => {
  for (const value of ['', ' ', null, undefined, true, false, [], {}, '1.5', 1.5, '1abc', 'Infinity', Infinity, NaN, -1, 2147483648]) {
    assert.equal(parseStockQuantity(value), null)
  }
  assert.equal(parseStockQuantity(' 12 '), 12)
  assert.equal(parseStockQuantity(0), 0)
  assert.equal(parseStockQuantity(2147483647), 2147483647)
  // Legacy negative stock can be compared and repaired, never newly written.
  assert.equal(parseStockQuantity(-3, { allowNegative: true }), -3)
})

test('invalid later stock entries stop the whole batch before any provider call', async () => {
  for (const invalid of [null, {}, { id: 'two', stock_qty: 3 }, { id: 'two', stock_qty: '', expected: 1 },
    { id: 'two', stock_qty: 1.21, expected: 1 }, { id: 'two', stock_qty: 3, expected: false },
    { id: 'one', stock_qty: 3, expected: 1 }]) {
    const h = stock()
    const response = await h.patch({ updates: [{ id: 'one', stock_qty: 2, expected: 1 }, invalid] })
    assert.equal(response.status, 400)
    assert.equal(h.calls.length, 0)
  }
})

test('a whole batch is sent in one database call, including fractional fabric baselines', async () => {
  const request = { updates: [{ id: 'fabric-1', stock_qty: 997.8, expected: 997.9 }] }
  const h = stock({ rpcResult: [{ id: 'fabric-1', ok: true, stock_qty: 997.8 }] })
  assert.equal((await h.patch(request)).status, 200)
  assert.equal(h.calls.length, 1)
  assert.equal(h.calls[0].name, 'admin_apply_stock_updates')
  assert.equal(h.invalidations, 1)
  assert.deepEqual(h.calls[0].args.p_updates, [{ id: 'fabric-1', stock_qty: 997.8, expected: 997.9 }])
  const denied = stock({ rpcError: Error('fractional_stock_requires_fabric') })
  const response = await denied.patch(request)
  assert.equal(response.status, 400)
  assert.equal(denied.invalidations, 0)
  assert.match((await response.json()).error, /真丝面料/)
})

test('stock updates require and preserve numeric or null baselines', async () => {
  for (const expected of [10, null, -2]) {
    const h = stock({ rpcResult: [{ id: 'sku-1', ok: true, stock_qty: 12 }] })
    const response = await h.patch({ updates: [{ id: 'sku-1', stock_qty: '12', expected }] })
    assert.equal(response.status, 200)
    assert.deepEqual(h.calls[0].args.p_updates[0], { id: 'sku-1', stock_qty: 12, expected })
  }
})

test('conflict and retry outcomes are returned without a second per-row lookup', async () => {
  const h = stock({ rpcResult: [
    { id: 'sku-1', ok: false, conflict: true, current: 8, error: '库存已变成 8' },
    { id: 'sku-2', ok: true, stock_qty: 4, already: true },
  ] })
  const response = await h.patch({ updates: [
    { id: 'sku-1', stock_qty: 15, expected: 10 },
    { id: 'sku-2', stock_qty: 4, expected: 3 },
  ] })
  assert.equal(response.status, 200)
  const { results } = await response.json()
  assert.equal(h.calls.length, 1)
  assert.equal(results[0].conflict, true)
  assert.equal(results[1].already, true)
  const denied = stock({ authorized: false })
  assert.equal((await denied.patch({ updates: [] })).status, 401)
  assert.equal(denied.calls.length, 0)
})

// ── Transaction behaviour (real Postgres via PGlite) ────────────────────────
let db
before(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb);
    create or replace function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
  `)
  for (const file of [
    'apps/onesilkribbon/supabase/schema.sql',
    'apps/onesilkribbon/supabase/migrations/2026-09-30-security-and-atomicity.sql',
    'apps/onesilkribbon/supabase/migrations/2026-10-14-payment-reliability.sql',
    'apps/onesilkribbon/supabase/migrations/2026-10-14-inventory-coupons.sql',
    'apps/onesilkribbon/supabase/migrations/2026-11-06-product-save-atomic.sql',
    'apps/onesilkribbon/supabase/migrations/20261130074929_fabric_decimal_metres.sql',
    'apps/onesilkribbon/supabase/migrations/2026-11-30-admin-stock-batch.sql',
  ]) {
    await db.exec(fs.readFileSync(path.join(root, file), 'utf8'))
  }
  await db.exec(`
    insert into products(id,name,slug,collection,is_active) values
      ('20000000-0000-4000-8000-000000000001','Fabric','fabric','silk-fabric',true),
      ('20000000-0000-4000-8000-000000000002','Ribbon','ribbon','fine-silk-ribbons',true);
    insert into product_skus(id,product_id,sku_code,colour,colour_hex,price_gbp,stock_qty,is_active) values
      ('30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','FAB-A','Pink','#fff',10,100.0,true),
      ('30000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000001','FAB-B','Blue','#fff',10,50.5,true),
      ('30000000-0000-4000-8000-000000000003','20000000-0000-4000-8000-000000000002','RIB-A','Red','#fff',5,20,true);
  `)
})
after(async () => { await db?.close() })

const apply = updates => db.query('select admin_apply_stock_updates($1::jsonb) result', [JSON.stringify(updates)])
const qty = async id => (await db.query('select stock_qty from product_skus where id=$1', [id])).rows[0].stock_qty

test('a batch applies per-row baselines, recognises retries and reports conflicts', async () => {
  const first = (await apply([
    { id: '30000000-0000-4000-8000-000000000001', stock_qty: 90, expected: 100 },
    { id: '30000000-0000-4000-8000-000000000003', stock_qty: 15, expected: 20 },
  ])).rows[0].result
  assert.equal(first.length, 2)
  assert.ok(first.every(row => row.ok))
  assert.equal(Number(await qty('30000000-0000-4000-8000-000000000001')), 90)
  assert.equal(Number(await qty('30000000-0000-4000-8000-000000000003')), 15)

  // The same payload is a safe retry: values already written count as success.
  const retry = (await apply([
    { id: '30000000-0000-4000-8000-000000000001', stock_qty: 90, expected: 100 },
    { id: '30000000-0000-4000-8000-000000000003', stock_qty: 15, expected: 20 },
  ])).rows[0].result
  assert.ok(retry.every(row => row.ok && row.already))

  // A checkout deducted stock after the page loaded: the old baseline conflicts.
  await db.query("update product_skus set stock_qty=7 where id='30000000-0000-4000-8000-000000000003'")
  const conflict = (await apply([
    { id: '30000000-0000-4000-8000-000000000003', stock_qty: 15, expected: 20 },
  ])).rows[0].result[0]
  assert.equal(conflict.ok, false)
  assert.equal(conflict.conflict, true)
  assert.equal(Number(conflict.current), 7)
  assert.equal(Number(await qty('30000000-0000-4000-8000-000000000003')), 7)
})

test('0.1 metre precision is kept for fabric and rejected for other products', async () => {
  const ok = (await apply([
    { id: '30000000-0000-4000-8000-000000000002', stock_qty: 50.4, expected: 50.5 },
  ])).rows[0].result[0]
  assert.ok(ok.ok)
  assert.equal(Number(await qty('30000000-0000-4000-8000-000000000002')), 50.4)
  await assert.rejects(apply([
    { id: '30000000-0000-4000-8000-000000000003', stock_qty: 12.5, expected: 15 },
  ]), /fractional_stock_requires_fabric/)
  assert.equal(Number(await qty('30000000-0000-4000-8000-000000000003')), 7)
})

test('a mid-batch failure rolls the whole batch back', async () => {
  await db.exec(`create or replace function fail_fabric_stock() returns trigger language plpgsql as $$
    begin if new.sku_code='FAB-B' and new.stock_qty=77 then raise exception 'simulated failure'; end if; return new; end $$;
    drop trigger if exists fail_fabric_stock on product_skus;
    create trigger fail_fabric_stock before update on product_skus for each row execute function fail_fabric_stock();`)
  await assert.rejects(apply([
    { id: '30000000-0000-4000-8000-000000000001', stock_qty: 80, expected: 90 },
    { id: '30000000-0000-4000-8000-000000000002', stock_qty: 77, expected: 50.4 },
  ]), /simulated failure/)
  assert.equal(Number(await qty('30000000-0000-4000-8000-000000000001')), 90)
  assert.equal(Number(await qty('30000000-0000-4000-8000-000000000002')), 50.4)
  await db.exec('drop trigger fail_fabric_stock on product_skus')
})

test('a 500-SKU batch is one transaction and each row is reported', async () => {
  await db.exec(`insert into product_skus(id,product_id,sku_code,colour,colour_hex,price_gbp,stock_qty,is_active)
    select ('40000000-0000-4000-8000-' || lpad(i::text,12,'0'))::uuid,
      '20000000-0000-4000-8000-000000000002','BULK-'||i,'Red','#fff',5,10,true
    from generate_series(1,500) i`)
  const updates = Array.from({ length: 500 }, (_, index) => ({
    id: `40000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    stock_qty: index + 20,
    expected: 10,
  }))
  const results = (await apply(updates)).rows[0].result
  assert.equal(results.length, 500)
  assert.ok(results.every(row => row.ok))
  const count = (await db.query("select count(*)::int n from product_skus where sku_code like 'BULK-%' and stock_qty=20")).rows[0].n
  assert.equal(count, 1)
})

const helpers = load('apps/onesilkribbon/admin/api/_helpers.js', {}, '({fetchAll,readSettings})')
test('failed settings queries cannot be returned as empty settings', async () => {
  await assert.rejects(helpers.readSettings(database(() => ({ error: Error('offline') }))), /offline/)
  await assert.rejects(helpers.readSettings(database(() => ({ data: null }))), /Invalid settings/)
  assert.deepEqual(await helpers.readSettings(database(() => ({ data: [] }))), {})
})

test('pagination exhaustion and malformed pages are errors, never successful partial catalogs', async () => {
  let calls = 0
  const truncated = await helpers.fetchAll(() => ({ range: async () => ({ data: [{ id: ++calls }] }) }), { maxPages: 2 })
  assert.equal(truncated.data.length, 2)
  assert.ok(truncated.error)
  const complete = await helpers.fetchAll(() => ({ range: async start => ({ data: start === 0 ? [{ id: 1 }] : [] }) }))
  assert.equal(complete.error, null)
  assert.equal(complete.data.length, 1)
  const invalid = await helpers.fetchAll(() => ({ range: async () => ({ data: null }) }))
  assert.ok(invalid.error)
})

test('settings loading preserves individual zero/missing values and supports recoverable failure', async () => {
  const source = read('apps/onesilkribbon/admin/pages/settings/SettingsPage.jsx')
  const prefix = source.split('function StoreSettings({ onDirty }) {')[1].split('  const dirty')[0]
  const render = api => {
    const states = [], effects = []
    new Function('useToast', 'useState', 'useRef', 'useEffect', 'api', 'SHIPPING_DEFAULTS',
      `return function Component() {${prefix}}`)(
      () => ({}), initial => { const index = states.length; states.push(initial); return [initial, next => { states[index] = next }] },
      value => ({ current: value }), effect => effects.push(effect), api,
      { shipping_rate: '3.95', free_shipping_threshold: '45.00', free_shipping_enabled: 'true' },
    )()
    return { states, effects }
  }
  const h = render(async () => ({ settings: { free_shipping_threshold: '0', free_shipping_enabled: 'false' } }))
  h.effects[0](); await new Promise(done => setImmediate(done))
  assert.equal(h.states[0].shipping_rate, '3.95')
  assert.equal(h.states[0].free_shipping_threshold, '0')
  assert.equal(h.states[0].free_shipping_enabled, 'false')
  const failed = render(async () => { throw Error('offline') })
  failed.effects[0](); await new Promise(done => setImmediate(done))
  assert.equal(failed.states[0], null)
  assert.match(failed.states[2], /offline/)
  let resolve
  const cancelled = render(() => new Promise(done => { resolve = done }))
  cancelled.effects[0]()()
  resolve({ settings: { shipping_rate: '0' } })
  await new Promise(done => setImmediate(done))
  assert.equal(cancelled.states[0], null)
})

test('switching product routes cancels stale reads and keys editor state by product identity', async () => {
  const source = read('apps/onesilkribbon/admin/pages/products/ProductEditorPage.jsx')
  const effects = [], states = [], callbacks = []
  let stateIndex = 0
  const hooks = { useRouter: () => ({}), useCallback: callback => { callbacks.push(callback); return callback },
    useEffect: callback => effects.push(callback), useState: initial => {
      const index = stateIndex++; states[index] ??= initial
      return [states[index], next => { states[index] = typeof next === 'function' ? next(states[index]) : next }]
    } }
  let resolve
  const api = () => new Promise(done => { resolve = done })
  const prefix = source.split('export default function ProductEditorPage({ id }) {')[1].split('  if (isNew) {')[0]
  const render = new Function(...Object.keys(hooks), 'api', `return function Component(id) {${prefix}}`)(...Object.values(hooks), api)
  render('product-1')
  const cleanup = effects[0]()
  cleanup()
  resolve({ product: { id: 'product-1' }, skus: [] })
  await new Promise(done => setImmediate(done))
  assert.equal(states[0], null)
  assert.match(source, /key=\{`\$\{id\}:\$\{version\}`\}/)
  assert.match(source, /data\.product\.id !== id/)
  assert.match(source, /if \(await load\(\)\) setVersion/)
})
