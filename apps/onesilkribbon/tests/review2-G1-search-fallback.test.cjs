const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { storefrontCopy, searchTerms } = require('../lib/storefront-copy.js')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const strip = source => source.replace(/^import .*$/gm, '').replace(/^export /gm, '')
const clientIp = new Function(strip(read('lib/client-ip.js')) +
  ';return { trustedClientIp, clientIpKey }')()
const fabric = new Function('storefrontCopy', `${strip(read('lib/fabric.js'))};return {
  fabricColourSearchTerms, productIsPubliclySellable,
}`)(storefrontCopy)

function ilike(pattern) {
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

const PRODUCTS = [
  {
    id: 'p-legacy', name: '19 Momme Silk Chiffon', slug: 'chiffon', images: [], collection: 'silk-fabric',
    description: 'Silk chiffon', care_instructions: '', specifications: [], is_active: true,
    search_text: '19 momme silk chiffon silk-fabric silk chiffon',
  },
  {
    id: 'p-spec', name: 'Plain Ribbon', slug: 'spec-ribbon', images: [], collection: 'ribbons',
    description: 'Handcrafted', care_instructions: 'Mulberry weave', specifications: [], is_active: true,
    search_text: 'plain ribbon handcrafted ribbons mulberry weave',
  },
]
const SKUS = [
  {
    id: 's-legacy', product_id: 'p-legacy', is_active: true, colour: '孔雀蓝',
    colour_search: '孔雀蓝 peacock blue', search_text: '孔雀蓝 peacock blue 6mm 2m',
    width_mm: null, length_m: null, price_gbp: 12,
  },
  {
    id: 's-plain', product_id: 'p-spec', is_active: true, colour: 'Ivory',
    colour_search: 'ivory', search_text: 'ivory plain', width_mm: null, length_m: null, price_gbp: 12,
  },
]

function loadSearchRoute({
  missing = new Set(),
  missingCode = '42703',
  failColumn = null,
  failCode = 'XX000',
} = {}) {
  const calls = []
  const state = { rpc: 0 }
  const missingError = column => ({
    code: missingCode,
    message: missingCode === '42703'
      ? `column ${column} does not exist`
      : `Could not find the '${column}' column in the schema cache`,
    details: null,
    hint: null,
  })
  const maybeError = (table, call) => {
    if (call.column && failColumn && call.column === failColumn) {
      return { code: failCode, message: 'database unavailable' }
    }
    const generated = (table === 'products' && call.column === 'search_text') ||
      (table === 'product_skus' && (call.column === 'colour_search' || call.column === 'search_text'))
    if (generated && missing.has(`${table}.${call.column}`)) {
      return missingError(call.column)
    }
    return null
  }
  const supabase = {
    rpc: async () => {
      state.rpc++
      return { data: { allowed: true, buckets: [] }, error: null }
    },
    from(table) {
      const call = { table, eqs: {}, column: null, pattern: null }
      const query = {
        select() { return query },
        eq(key, value) { call.eqs[key] = value; return query },
        in(key, ids) { call.inIds = ids; return query },
        ilike(column, pattern) { call.column = column; call.pattern = pattern; return query },
        order() { return query },
        gt(key, value) { call.gt = value; return query },
        limit(n) {
          call.limit = n
          calls.push(call)
          const error = maybeError(table, call)
          if (error) {
            call.returnedError = error.code
            return Promise.resolve({ data: null, error })
          }
          const source = (table === 'products' ? PRODUCTS : SKUS).filter(row =>
            Object.entries(call.eqs).every(([key, value]) => row[key] === value))
          let rows = source
          if (call.inIds) {
            rows = rows.filter(row =>
              table === 'product_skus' ? call.inIds.includes(row.product_id) : call.inIds.includes(row.id))
          }
          if (call.column && call.pattern) {
            rows = rows.filter(row => ilike(call.pattern).test(String(row[call.column] ?? '')))
          }
          if (call.gt != null) rows = rows.filter(row => row.id > call.gt)
          return Promise.resolve({ data: rows.slice(0, n), error: null })
        },
      }
      return query
    },
  }
  const source = strip(read('app/api/search/route.js'))
  const { GET } = new Function(
    'storefrontCopy', 'sharedSearchTerms', 'fabricColourSearchTerms', 'supabase', 'NextResponse',
    'sharedClientIpKey', 'sharedTrustedClientIp', 'productIsPubliclySellable', 'displayImageUrl',
    `${source};return { GET }`
  )(
    storefrontCopy, searchTerms, fabric.fabricColourSearchTerms, supabase, Response,
    clientIp.clientIpKey, clientIp.trustedClientIp, fabric.productIsPubliclySellable, src => src
  )
  const request = async query => {
    const response = await GET(new Request('https://example.test/api/search?q=' + encodeURIComponent(query)))
    return { status: response.status, body: await response.json() }
  }
  return { request, calls, state }
}

for (const code of ['42703', 'PGRST204', 'PGRST205']) {
  test(`search pre-migration fallback ignores missing generated columns (${code}) and caches`, async () => {
    const h = loadSearchRoute({
      missing: new Set([
        'products.search_text',
        'product_skus.colour_search',
        'product_skus.search_text',
      ]),
      missingCode: code,
    })

    const colour = await h.request('Peacock Blue')
    assert.equal(colour.status, 200)
    assert.equal(colour.body.partial, false)
    assert.deepEqual(colour.body.results.map(row => row.id), ['p-legacy'])
    assert.ok(h.calls.some(call => call.table === 'products' && call.column === 'search_text' &&
      call.returnedError === code), 'product search_text branch saw missing column')
    assert.ok(h.calls.some(call => call.table === 'product_skus' && call.column === 'colour_search' &&
      call.returnedError === code), 'SKU colour_search branch saw missing column')
    assert.ok(h.calls.some(call => call.table === 'product_skus' && call.column === 'search_text' &&
      call.returnedError === code), 'SKU search_text branch saw missing column')
    assert.ok(h.calls.some(call => call.table === 'product_skus' && call.column === 'colour' &&
      call.returnedError === undefined && call.pattern.includes('孔雀蓝')),
    'legacy product_skus.colour query still supplies the match')

    const dbCallsAfterFirst = h.calls.length
    const rpcAfterFirst = h.state.rpc
    const cached = await h.request('Peacock Blue')
    assert.equal(cached.status, 200)
    assert.deepEqual(cached.body, colour.body)
    assert.equal(h.calls.length, dbCallsAfterFirst, 'partial:false payload is cached')
    assert.equal(h.state.rpc, rpcAfterFirst + 1, 'rate limit still runs on cache hits')

    const text = await h.request('Mulberry')
    assert.equal(text.status, 200)
    assert.equal(text.body.partial, false)
    assert.deepEqual(text.body.results, [],
      'legacy schema skips the missing product search_text source without failing')
    const textDbCalls = h.calls.length
    const textCached = await h.request('Mulberry')
    assert.equal(textCached.body.partial, false)
    assert.equal(h.calls.length, textDbCalls, 'empty legacy result is cached rather than marked partial')
  })
}

test('search post-migration uses generated columns and still returns partial:false with caching', async () => {
  const h = loadSearchRoute()
  const spec = await h.request('Mulberry')
  assert.equal(spec.status, 200)
  assert.equal(spec.body.partial, false)
  assert.deepEqual(spec.body.results.map(row => row.id), ['p-spec'])
  assert.ok(h.calls.some(call => call.table === 'products' && call.column === 'search_text' &&
    call.returnedError === undefined), 'post-migration product search_text query runs normally')
  assert.ok(!h.calls.some(call => call.returnedError), 'no missing-column errors post-migration')

  const colour = await h.request('Peacock Blue')
  assert.equal(colour.status, 200)
  assert.equal(colour.body.partial, false)
  assert.deepEqual(colour.body.results.map(row => row.id), ['p-legacy'])
  assert.ok(h.calls.some(call => call.table === 'product_skus' && call.column === 'colour_search' &&
    call.returnedError === undefined && call.pattern.includes('孔雀蓝')))
  assert.ok(h.calls.some(call => call.table === 'product_skus' && call.column === 'search_text' &&
    call.returnedError === undefined && call.pattern.includes('孔雀蓝')))

  const dbCallsAfterFirst = h.calls.length
  const rpcAfterFirst = h.state.rpc
  const cached = await h.request('Peacock Blue')
  assert.deepEqual(cached.body, colour.body)
  assert.equal(h.calls.length, dbCallsAfterFirst)
  assert.equal(h.state.rpc, rpcAfterFirst + 1)
})

test('search still marks genuine query failures partial and does not cache them', async () => {
  const h = loadSearchRoute({ failColumn: 'description' })
  const first = await h.request('Silk')
  assert.equal(first.status, 200)
  assert.equal(first.body.partial, true)
  assert.ok(first.body.results.some(row => row.id === 'p-legacy'))
  const dbCallsAfterFirst = h.calls.length
  const second = await h.request('Silk')
  assert.equal(second.body.partial, true)
  assert.ok(h.calls.length > dbCallsAfterFirst, 'partial results must not be cached')
})
