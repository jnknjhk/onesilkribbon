const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { PGlite } = require('@electric-sql/pglite')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const strip = source => source.replace(/^import .*$/gm, '').replace(/^export /gm, '')

const helpers = new Function(strip(read('admin/api/_helpers.js')) +
  ';return { cleanSearch, sanitizeSearch, escapeLike, fetchAll, pageRange }')()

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

function splitTopLevel(expression) {
  const parts = []
  let depth = 0
  let start = 0
  for (let i = 0; i < expression.length; i++) {
    if (expression[i] === '(') depth++
    else if (expression[i] === ')') depth--
    else if (expression[i] === ',' && depth === 0) {
      parts.push(expression.slice(start, i))
      start = i + 1
    }
  }
  parts.push(expression.slice(start))
  return parts
}

function parseIlikeOr(expression) {
  let inner = expression
  if (inner.startsWith('(') && inner.endsWith(')')) inner = inner.slice(1, -1)
  const predicates = splitTopLevel(inner).map(condition => {
    const match = /^([A-Za-z0-9_]+)\.ilike\.(.*)$/s.exec(condition)
    if (!match) throw new Error('Unsupported test OR condition: ' + condition)
    const [, column, pattern] = match
    return row => ilikeRegex(pattern).test(String(row[column] ?? ''))
  })
  return row => predicates.some(predicate => predicate(row))
}

function couponSearchServer(rows, { missingCodeSearch = false } = {}) {
  const calls = []
  const db = {
    from(table) {
      if (table === 'welcome_coupon_claims') {
        const claims = { select: () => claims, in: async () => ({ data: [], error: null }) }
        return claims
      }
      if (table !== 'coupons') throw new Error('unexpected table ' + table)
      const state = { filters: [], select: null, options: {}, order: [], offset: 0, limit: 1000 }
      const q = {
        select(columns, options = {}) { state.select = columns; state.options = options; return q },
        order(column, options = {}) { state.order.push([column, options]); return q },
        gt(column, value) { state.filters.push(row => Number(row[column]) > Number(value)); return q },
        lt(column, value) {
          state.filters.push(row => row[column] != null && Date.parse(row[column]) < Date.parse(value))
          return q
        },
        or(expression) {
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
          if (missingCodeSearch && /code_search/.test(state.orText || '')) {
            return Promise.resolve({
              data: null,
              error: { code: '42703', message: 'column coupons.code_search does not exist' },
            }).then(resolve, reject)
          }
          const withComputed = rows.map(row => ({ ...row, code_search: row.code.toLowerCase().replaceAll('-', '') }))
          const filtered = withComputed.filter(row => state.filters.every(predicate => predicate(row)))
          const sorted = [...filtered].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)) ||
            String(b.id).localeCompare(String(a.id)))
          const page = state.options.head ? null : sorted.slice(state.offset, state.offset + state.limit)
          return Promise.resolve({ data: page, error: null, count: filtered.length }).then(resolve, reject)
        },
      }
      const originalOr = q.or
      q.or = expression => {
        state.orText = (state.orText || '') + ' ' + expression
        return originalOr(expression)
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
    (error, options) => Response.json({ error: error?.message || 'error' }, { status: 500 }),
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
  { id: '4', code: 'SAVE-10', description: 'Discount', active: true, max_uses: 5, uses_count: 1,
    expires_at: null, created_at: '2026-12-03T00:00:00Z', discount_type: 'fixed', discount_value: 10, min_order_gbp: 0 },
  { id: '5', code: 'FALL-OLD', description: 'Autumn', active: true, max_uses: 3, uses_count: 1,
    expires_at: '2020-01-01T00:00:00Z', created_at: '2026-12-02T00:00:00Z', discount_type: 'percentage', discount_value: 15, min_order_gbp: 0 },
]

test('coupon SQL search preserves underscore emails, hyphenless codes and tab consistency', async () => {
  const { db, calls } = couponSearchServer(couponRows)
  const GET = loadCouponsGet(db)
  const query = async params => {
    const response = await GET({ url: 'https://admin.test/api/admin/coupons?' + params })
    assert.equal(response.status, 200)
    return response.json()
  }

  const underscore = await query('filter=current&q=john_doe%40example.com&page=1')
  assert.deepEqual(underscore.coupons.map(row => row.code), ['OSR-K8XM7PR4'])
  assert.equal(underscore.total, 1)
  assert.equal(underscore.coupons[0].code_search, undefined, 'internal search column must not leak')
  const hyphenless = await query('filter=all&q=osrk8xm&page=1')
  assert.deepEqual(hyphenless.coupons.map(row => row.code), ['OSR-K8XM7PR4'])
  assert.equal(hyphenless.total, 1)

  const current = await query('filter=current&q=osrk8xm&page=1')
  assert.deepEqual(current.coupons.map(row => row.code), ['OSR-K8XM7PR4'])
  const all = await query('filter=all&q=osrk8xm&page=1')
  assert.deepEqual(all.coupons.map(row => row.code), ['OSR-K8XM7PR4'])
  const used = await query('filter=used&q=osrk8xm&page=1')
  assert.deepEqual(used.coupons.map(row => row.code), ['OSR-K8XM7PR4'])
  const marketing = await query('filter=marketing&q=osrk8xm&page=1')
  assert.deepEqual(marketing.coupons, [])
  const auto = await query('filter=auto&q=osrk8xm&page=1')
  assert.deepEqual(auto.coupons.map(row => row.code), ['OSR-K8XM7PR4'])
  const archived = await query('filter=archived&q=osrk8xm&page=1')
  assert.deepEqual(archived.coupons.map(row => row.code), ['OSR-K8XM7PR4'])

  for (const params of ['filter=all&q=john_doe%40example.com', 'filter=current&q=john_doe%40example.com']) {
    const result = await query(params + '&page=1')
    assert.deepEqual(result.coupons.map(row => row.code), ['OSR-K8XM7PR4'])
  }
  const orCall = calls.map(call => call.orText || '').find(text => text.includes('john\\_doe@example.com'))
  assert.ok(orCall, 'underscore is escaped for LIKE rather than replaced with a space')
  assert.ok(orCall.includes('code_search.ilike.%osrk8xm%') || calls.some(call => (call.orText || '').includes('code_search.ilike.%osrk8xm%')))
})

test('coupon search falls back without code_search before that migration is applied', async () => {
  const { db } = couponSearchServer(couponRows, { missingCodeSearch: true })
  const GET = loadCouponsGet(db)
  const response = await GET({ url: 'https://admin.test/api/admin/coupons?filter=current&q=john_doe%40example.com&page=1' })
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.deepEqual(body.coupons.map(row => row.code), ['OSR-K8XM7PR4'])
})

test('journal GET filters by escaped title/slug search and matches published counts', async () => {
  const posts = [
    { id: '1', title: 'Hello_World Guide', slug: 'hello-world', category: 'Guide', is_published: true, created_at: '2026-12-04T00:00:00Z' },
    { id: '2', title: 'Hello World Guide', slug: 'hello-world-two', category: 'Guide', is_published: true, created_at: '2026-12-03T00:00:00Z' },
    { id: '3', title: 'Other_World', slug: 'slug-other', category: 'Guide', is_published: true, created_at: '2026-12-02T00:00:00Z' },
    { id: '4', title: 'Draft Hello_World', slug: 'draft-hello', category: 'Guide', is_published: false, created_at: '2026-12-01T00:00:00Z' },
  ]
  const calls = []
  const supabase = {
    from(table) {
      assert.equal(table, 'journal_posts')
      const state = { select: null, options: {}, filters: [], orText: null, orders: [], range: null }
      const q = {
        select(columns, options = {}) { state.select = columns; state.options = options; return q },
        eq(column, value) { state.filters.push(row => row[column] === value); return q },
        or(expression) { state.orText = expression; state.filters.push(parseIlikeOr(expression)); return q },
        order(column, options = {}) { state.orders.push([column, options]); return q },
        range(from, to) { state.range = [from, to]; return q },
        then(resolve, reject) {
          calls.push(state)
          const filtered = posts.filter(row => state.filters.every(predicate => predicate(row)))
          const sorted = [...filtered].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
          const data = state.options.head ? null : sorted.slice(state.range[0], state.range[1] + 1)
          return Promise.resolve({ data, error: null, count: filtered.length }).then(resolve, reject)
        },
      }
      return q
    },
  }
  const source = strip(read('admin/api/journal.js'))
  const GET = new Function(
    'supabase', 'verifyAdmin', 'errorResponse', 'cleanSearch', 'pageRange', 'revalidatePath', 'recordAdminAction',
    `${source};return GET`
  )(
    supabase, async () => ({ email: 'owner@example.com' }),
    (error, options) => Response.json({ error: error?.message || 'error' }, { status: options?.status || 500 }),
    helpers.cleanSearch, helpers.pageRange, () => {}, async () => {}
  )

  const response = await GET({ url: 'https://admin.test/api/admin/journal?page=1&q=hello_world' })
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.total, 2, 'literal underscore matches Hello_World and Draft Hello_World only')
  assert.equal(body.published, 1, 'published count applies the same search filter')
  assert.deepEqual(body.posts.map(post => post.id).sort(), ['1', '4'])
  const searchCalls = calls.filter(call => call.orText)
  assert.equal(searchCalls.length, 2, 'list and published-count queries both filter by q')
  for (const call of searchCalls) assert.match(call.orText, /hello\\_world/)

  calls.length = 0
  const unfiltered = await (await GET({ url: 'https://admin.test/api/admin/journal?page=1' })).json()
  assert.equal(unfiltered.total, 4)
  assert.equal(unfiltered.published, 3)
  assert.equal(calls.filter(call => call.orText).length, 0)
})

let db
const rows = async (sql, params) => (await db.query(sql, params)).rows
const row = async (sql, params) => (await rows(sql, params))[0]
const uuid = () => crypto.randomUUID()
const manifest = [...read('supabase/migrations/MANIFEST.md')
  .matchAll(/^\|\s*\d+\s*\|\s*`([^`]+\.sql)`\s*\|/gm)].map(match => match[1])

before(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema auth;
    create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb);
    create or replace function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
  `)
  await db.exec(read('supabase/schema.sql'))
  for (const file of manifest) await db.exec(read(path.join('supabase/migrations', file)))
})

after(async () => { await db?.close() })

test('admin_delete_media blocks a legacy media row referenced by canonical public URLs', async () => {
  const mediaId = uuid()
  const objectPath = `product/${uuid()}.jpg`
  const legacyUrl = `http://127.0.0.1:8100/storage/v1/object/public/media/${objectPath}`
  const canonicalUrl = `https://onesilkribbon.com/storage/v1/object/public/media/${objectPath}`
  await db.query(`insert into media(id, url, path, filename, size_bytes, namespace)
    values($1,$2,$3,'legacy.jpg',10,'product')`, [mediaId, legacyUrl, objectPath])
  const productId = uuid()
  await db.query(`insert into products(id, name, slug, collection, images)
    values($1,'Canonical User',$2,'fine-silk-ribbons', array[$3]::text[])`, [productId, `canonical-user-${mediaId}`, canonicalUrl])
  await db.query("insert into site_images(key, url) values($1,$2)", [`canonical-site-${mediaId}`, canonicalUrl])
  const blocked = await row('select admin_delete_media($1) as r', [mediaId])
  assert.equal(blocked.r.ok, false, JSON.stringify(blocked.r))
  assert.ok(blocked.r.usedBy.some(label => label.includes('Canonical User')), JSON.stringify(blocked.r))
  assert.ok(blocked.r.usedBy.includes(`网站图片 canonical-site-${mediaId}`), JSON.stringify(blocked.r))
  assert.equal((await rows('select id from media where id=$1', [mediaId])).length, 1)
})

test('product save locks all media paths once in sorted order before the product row', async () => {
  const saveDef = (await row("select pg_get_functiondef('public.admin_save_product(jsonb,jsonb,jsonb)'::regprocedure) as def")).def
  assert.match(saveDef, /admin_lock_media_refs\(jsonb_build_array\(p_product, p_skus\)\)/)
  assert.doesNotMatch(saveDef, /admin_lock_media_refs\(p_product\)/)
  assert.doesNotMatch(saveDef, /admin_lock_media_refs\(p_skus\)/)

  const requestedDef = (await row(
    "select pg_get_functiondef('public.admin_save_product_requested(jsonb,jsonb,jsonb,timestamptz,uuid)'::regprocedure) as def"
  )).def
  const lockIndex = requestedDef.indexOf('admin_lock_media_refs(jsonb_build_array(p_product, p_skus))')
  const rowLockIndex = requestedDef.search(/select\s+updated_at\s+into\s+v_current\s+from\s+public\.products/i)
  assert.ok(lockIndex > -1 && rowLockIndex > lockIndex,
    'idempotent wrapper must take media locks before locking the product row')

  await db.exec('begin')
  try {
    await db.query(`select admin_lock_media_refs($1::jsonb)`, [JSON.stringify([
      { images: [
        'https://onesilkribbon.com/storage/v1/object/public/media/product/b.jpg',
        'http://127.0.0.1:8100/storage/v1/object/public/media/product/a.jpg',
      ] },
      { images: ['https://onesilkribbon.com/storage/v1/object/public/media/product/a.jpg'] },
    ])])
    const locks = await row("select count(*)::int as n from pg_locks where locktype = 'advisory'")
    assert.equal(locks.n, 2, 'deduplicated media paths produce exactly two advisory locks')
  } finally {
    await db.exec('rollback')
  }
})

test('coupon code_search column is kept in sync by the migration trigger', async () => {
  const inserted = await row(
    "insert into coupons(code, description, discount_type, discount_value) values('SAVE-10','Sale','fixed',10) returning id, code_search"
  )
  assert.equal(inserted.code_search, 'save10')
  await db.query("update coupons set code = 'NEW-CODE' where id = $1", [inserted.id])
  assert.equal((await row('select code_search from coupons where id = $1', [inserted.id])).code_search, 'newcode')
  await db.query("update coupons set description = 'Changed' where id = $1", [inserted.id])
  assert.equal((await row('select code_search from coupons where id = $1', [inserted.id])).code_search, 'newcode')
  assert.equal((await row("select admin_coupon_code_search('OSR-K8XM7PR4') as value")).value, 'osrk8xm7pr4')
  assert.equal((await row("select has_function_privilege('authenticated','admin_coupon_code_search(text)','EXECUTE') as ok")).ok, false)
})
