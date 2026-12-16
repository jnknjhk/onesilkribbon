const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createClient } = require('@supabase/supabase-js')
const fs = require('node:fs')
const path = require('node:path')

const read = name => fs.readFileSync(path.join(__dirname, '../admin/api', name + '.js'), 'utf8')
const code = (read('_helpers') + '\n' + read('products')).replace(/^import .*$/gm, '').replace(/^export /gm, '')

const productRows = [
  { id: 'f1', name: 'Zeta Fabric', slug: 'zeta-fabric', collection: 'silk-fabric', images: ['x.jpg'],
    is_active: true, is_featured: false, created_at: '2026-12-05T00:00:00Z', sort_order: 20, specifications: [], attribute_config: [] },
  { id: 'o1', name: 'Alpha Ribbon', slug: 'alpha-ribbon', collection: 'fine-silk-ribbons', images: ['x.jpg'],
    is_active: true, is_featured: false, created_at: '2026-12-04T00:00:00Z', sort_order: 30, specifications: [], attribute_config: [] },
  { id: 'o2', name: 'Beta Ribbon', slug: 'beta-ribbon', collection: 'fine-silk-ribbons', images: ['x.jpg'],
    is_active: true, is_featured: false, created_at: '2026-12-03T00:00:00Z', sort_order: 10, specifications: [], attribute_config: [] },
]
const byId = new Map(productRows.map(row => [row.id, row]))
const skuFor = productId => ({
  id: 'sku-' + productId, product_id: productId, sku_code: 'SKU-' + productId, colour: 'Ivory',
  colour_hex: '#ffffff', attributes: {}, images: [], stock_qty: 5, price_gbp: 10, is_active: true,
})

function setup({ respond }) {
  const calls = []
  const db = createClient('https://example.invalid', 'fixture', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async url => {
      const { pathname, searchParams } = new URL(url)
      const table = pathname.split('/').at(-1)
      const call = { table, params: searchParams }
      calls.push(call)
      const raw = table === 'settings' ? [{ key: 'low_stock_threshold', value: '6' }] : respond(table, searchParams, call)
      const result = Array.isArray(raw) ? { data: raw, total: raw.length } : raw
      const data = result?.data ?? []
      const total = result?.total ?? data.length
      return Response.json(data, { headers: { 'Content-Range': '*/' + total } })
    } },
  })
  const presentationModule = require('../admin/pages/products/product-presentation.js')
  const bindings = {
    verifyAdmin: async () => ({}),
    supabase: db,
    canAccessInternalProductNames: async () => false,
    FABRIC_COLLECTION: 'silk-fabric',
    errorResponse: error => { throw error },
    supplierSearchTerms: presentationModule.supplierSearchTerms,
    storefrontCopy: require('../lib/storefront-copy.js').storefrontCopy,
    presentation: presentationModule.presentation,
    readAdminFabricTypes: async () => [],
    filterFabricCatalog: () => ({ matched: [], fabricCatalog: null }),
    fabricTypeChangeError: () => null,
  }
  const get = new Function(...Object.keys(bindings), code + ';return GET')(...Object.values(bindings))
  return { calls, load: async query => (await get(new Request('https://example.invalid/api/admin/products?' + query))).json() }
}

function parseInIds(value) {
  if (!value?.startsWith('in.(')) return null
  return value.slice(4, -1).split(',')
}

const listRespond = (table, params) => {
  if (table === 'products') {
    const select = params.get('select') || ''
    if (select.includes('empty_sku:product_skus!inner')) {
      const offset = Number(params.get('offset') || 0)
      if (offset > 0) return { data: [], total: 0 }
      if (params.get('collection') === 'eq.silk-fabric') return { data: [{ id: 'f1' }], total: 1 }
      if (params.get('collection') === 'neq.silk-fabric') return { data: [{ id: 'o1' }, { id: 'o2' }], total: 2 }
      return { data: [], total: 0 }
    }
    if (params.has('or')) {
      const offset = Number(params.get('offset') || 0)
      const match = /name\.ilike\.%([^%]+)%/.exec(params.get('or'))
      const term = match ? match[1].toLowerCase() : ''
      const matched = productRows.filter(row => row.name.toLowerCase().includes(term))
      return { data: offset ? [] : matched.map(row => ({ id: row.id })), total: matched.length }
    }
    const ids = parseInIds(params.get('id'))
    if (ids) {
      const rows = ['o2', 'o1', 'f1'].filter(id => ids.includes(id)).map(id => byId.get(id))
      return { data: rows, total: rows.length }
    }
  }
  if (table === 'product_skus') {
    if (params.has('or')) return { data: [], total: 0 }
    const ids = parseInIds(params.get('product_id'))
    if (ids) {
      const rows = ids.map(skuFor)
      return { data: rows, total: rows.length }
    }
  }
  return { data: [], total: 0 }
}

test('global low list splits fabric/non-fabric thresholds and keeps sort/pagination/total consistent', async () => {
  const { calls, load } = setup({ respond: listRespond })
  const data = await load('view=list&status=low&page=2&pageSize=2&sort=name')
  // Sorted by name: Alpha Ribbon, Beta Ribbon, Zeta Fabric; page 2 has only Zeta Fabric.
  assert.deepEqual(data.products.map(row => row.id), ['f1'])
  assert.equal(data.total, 3)
  assert.equal(data.totalPages, 2)
  assert.equal(data.page, 2)

  const productCalls = calls.filter(call => call.table === 'products')
  const splitCalls = productCalls.filter(call => (call.params.get('select') || '').includes('empty_sku:product_skus!inner') &&
    call.params.get('offset') === '0')
  assert.equal(splitCalls.length, 2)
  const fabric = splitCalls.find(call => call.params.get('collection') === 'eq.silk-fabric')
  const other = splitCalls.find(call => call.params.get('collection') === 'neq.silk-fabric')
  assert.ok(fabric && other)
  assert.deepEqual(fabric.params.getAll('empty_sku.stock_qty'), ['gte.1', 'lte.6'])
  assert.deepEqual(other.params.getAll('empty_sku.stock_qty'), ['gt.0', 'lte.6'])
  for (const call of splitCalls) {
    assert.equal(call.params.get('is_active'), 'not.is.false')
    assert.equal(call.params.get('empty_sku.is_active'), 'not.is.false')
    assert.equal(call.params.get('empty_sku.price_gbp'), 'gt.0')
    assert.equal(call.params.get('order'), 'id.asc')
    assert.ok(!(call.params.get('or') || '').includes('collection'))
    assert.ok(!(call.params.get('empty_sku.or') || '').includes('collection'))
  }
  const rowFetch = productCalls.filter(call => parseInIds(call.params.get('id')))
  assert.equal(rowFetch.length, 1)
  assert.equal(rowFetch[0].params.getAll('empty_sku.stock_qty').length, 0,
    'stock predicate is applied by the split id union, not re-applied on row fetch')
  assert.equal(rowFetch[0].params.get('empty_sku.is_active'), null)
  const skuFetch = calls.filter(call => call.table === 'product_skus')
  assert.equal(skuFetch.length, 1)
  assert.deepEqual(parseInIds(skuFetch[0].params.get('product_id')), ['f1'])
})

test('global out list uses fabric (< 1 m) and non-fabric thresholds and intersects search ids', async () => {
  const { calls, load } = setup({ respond: listRespond })
  const data = await load('view=list&status=out&q=Ribbon&pageSize=1&page=2&sort=old')
  // Search matches o1/o2; old sort ascending is o2 (Dec 3), o1 (Dec 4); page 2 is o1.
  assert.deepEqual(data.products.map(row => row.id), ['o1'])
  assert.equal(data.total, 2)
  assert.equal(data.totalPages, 2)

  const splitCalls = calls.filter(call => call.table === 'products' &&
    (call.params.get('select') || '').includes('empty_sku:product_skus!inner') &&
    call.params.get('offset') === '0')
  assert.equal(splitCalls.length, 2)
  const fabric = splitCalls.find(call => call.params.get('collection') === 'eq.silk-fabric')
  const other = splitCalls.find(call => call.params.get('collection') === 'neq.silk-fabric')
  assert.match(fabric.params.get('empty_sku.or'), /stock_qty\.is\.null,stock_qty\.lt\.1/)
  assert.match(other.params.get('empty_sku.or'), /stock_qty\.is\.null,stock_qty\.lte\.0/)
  for (const call of splitCalls) {
    assert.equal(call.params.get('is_active'), 'not.is.false')
    assert.equal(call.params.get('empty_sku.is_active'), 'not.is.false')
    assert.equal(call.params.get('empty_sku.price_gbp'), 'gt.0')
    assert.ok(!(call.params.get('or') || '').includes('collection'))
    assert.ok(!(call.params.get('empty_sku.or') || '').includes('collection'))
  }
  const rowFetch = calls.find(call => call.table === 'products' && parseInIds(call.params.get('id')))
  assert.ok(rowFetch)
  assert.equal(rowFetch.params.get('empty_sku.is_active'), null,
    'search candidates are filtered by the split stock ids before row fetch')
  assert.equal(rowFetch.params.get('empty_sku.or'), null)
})

test('global product counts split out/low by collection and sum exact headers', async () => {
  const totals = { fabricOut: 1, fabricLow: 2, otherOut: 3, otherLow: 4 }
  const { calls, load } = setup({ respond: (table, params) => {
    if (table !== 'products') return { data: [], total: 0 }
    const select = params.get('select') || ''
    if (select.includes('empty_sku:product_skus!inner')) {
      const fabric = params.get('collection') === 'eq.silk-fabric'
      const out = params.has('empty_sku.or')
      if (out) return { data: [], total: fabric ? totals.fabricOut : totals.otherOut }
      return { data: [], total: fabric ? totals.fabricLow : totals.otherLow }
    }
    if (params.get('is_active') === 'eq.true') return { data: [], total: 8 }
    if (params.get('is_active') === 'eq.false') return { data: [], total: 2 }
    return { data: [], total: 10 }
  } })
  const data = await load('view=counts')
  assert.deepEqual(data, { all: 10, active: 8, inactive: 2, out: 4, low: 6 })

  const skuJoins = calls.filter(call => call.table === 'products' &&
    (call.params.get('select') || '').includes('empty_sku:product_skus!inner'))
  assert.equal(skuJoins.length, 4)
  const outCalls = skuJoins.filter(call => call.params.has('empty_sku.or'))
  const lowCalls = skuJoins.filter(call => !call.params.has('empty_sku.or'))
  assert.equal(outCalls.length, 2)
  assert.equal(lowCalls.length, 2)
  const outFabric = outCalls.find(call => call.params.get('collection') === 'eq.silk-fabric')
  const outOther = outCalls.find(call => call.params.get('collection') === 'neq.silk-fabric')
  const lowFabric = lowCalls.find(call => call.params.get('collection') === 'eq.silk-fabric')
  const lowOther = lowCalls.find(call => call.params.get('collection') === 'neq.silk-fabric')
  assert.ok(outFabric && outOther && lowFabric && lowOther)
  assert.match(outFabric.params.get('empty_sku.or'), /stock_qty\.lt\.1/)
  assert.match(outOther.params.get('empty_sku.or'), /stock_qty\.lte\.0/)
  assert.deepEqual(lowFabric.params.getAll('empty_sku.stock_qty'), ['gte.1', 'lte.6'])
  assert.deepEqual(lowOther.params.getAll('empty_sku.stock_qty'), ['gt.0', 'lte.6'])
  for (const call of skuJoins) {
    assert.equal(call.params.get('is_active'), 'not.is.false')
    assert.equal(call.params.get('empty_sku.is_active'), 'not.is.false')
    assert.equal(call.params.get('empty_sku.price_gbp'), 'gt.0')
    assert.ok(!(call.params.get('or') || '').includes('collection'))
    assert.ok(!(call.params.get('empty_sku.or') || '').includes('collection'))
  }
})

test('global warning list keeps a single non-split threshold query', async () => {
  const { calls, load } = setup({ respond: listRespond })
  await load('view=list&status=warning')
  const productCalls = calls.filter(call => call.table === 'products' &&
    (call.params.get('select') || '').includes('empty_sku:product_skus!inner'))
  assert.equal(productCalls.length, 1)
  assert.equal(productCalls[0].params.get('collection'), null)
  assert.equal(productCalls[0].params.get('empty_sku.or'), '(stock_qty.is.null,stock_qty.lte.6)')
})


test('global split-stock and search lists sort by name, position and created_at instead of id-union order', async () => {
  const { calls, load } = setup({ respond: listRespond })

  const byName = await load('view=list&status=low&pageSize=3&page=1&sort=name')
  assert.deepEqual(byName.products.map(row => row.id), ['o1', 'o2', 'f1'])
  assert.equal(byName.total, 3)

  const byPosition = await load('view=list&status=low&pageSize=3&page=1&sort=position')
  assert.deepEqual(byPosition.products.map(row => row.id), ['o2', 'f1', 'o1'])

  const newest = await load('view=list&status=out&q=Ribbon&pageSize=2&page=1')
  assert.deepEqual(newest.products.map(row => row.id), ['o1', 'o2'])
  assert.equal(newest.total, 2)

  const rowFetch = calls.find(call => call.table === 'products' && parseInIds(call.params.get('id')))
  assert.match(rowFetch.params.get('select') || '', /sort_order/)
})

test('fabric search candidate rows include sort columns before ordering', () => {
  const source = fs.readFileSync(path.join(__dirname, '../admin/api/products.js'), 'utf8')
  const match = /fetchProductsByIds\(ids, '([^']+)', filters/.exec(source)
  assert.ok(match, 'fabric candidate query present')
  for (const field of ['id', 'name', 'created_at', 'sort_order', 'specifications']) {
    assert.ok(match[1].split(',').map(value => value.trim()).includes(field), field)
  }
})
