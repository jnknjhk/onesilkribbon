const test = require('node:test')
const assert = require('node:assert/strict')
const { createClient } = require('@supabase/supabase-js')
const fs = require('node:fs')
const path = require('node:path')
const { storefrontCopy } = require('../lib/storefront-copy.js')
const { supplierSearchTerms } = require('../admin/pages/products/product-presentation.js')

const read = name => fs.readFileSync(path.join(__dirname, '../admin/api', name + '.js'), 'utf8')
const code = (read('_helpers') + '\n' + read('products')).replace(/^import .*$/gm, '').replace(/^export /gm, '')
const fabricSource = fs.readFileSync(path.join(__dirname, '../lib/fabric.js'), 'utf8')
  .replace(/^import .*$/gm, '').replace(/^export /gm, '')
const { FABRIC_COLOUR_NAMES } = new Function('storefrontCopy', `${fabricSource};return {FABRIC_COLOUR_NAMES}`)(storefrontCopy)
const helpers = new Function(read('_helpers').replace(/^export /gm, '') + ';return {cleanSearch,pageRange,escapeLike}')()

const PRODUCT_ID = '00000000-0000-4000-8000-000000000001'

function setup({ names = false, respond = () => ({ data: [], count: 0 }) } = {}) {
  const calls = []
  const db = createClient('https://example.invalid', 'fixture', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async url => {
        const { pathname, searchParams } = new URL(url)
        const table = pathname.split('/').at(-1)
        calls.push({ table, params: searchParams, url })
        const result = table === 'settings'
          ? { data: [{ key: 'low_stock_threshold', value: '6' }], count: 1 }
          : respond(table, searchParams)
        const data = result?.data ?? result ?? []
        const count = result?.count ?? (Array.isArray(data) ? data.length : 0)
        return Response.json(data, { headers: { 'Content-Range': '*/' + count } })
      },
    },
  })
  const get = new Function(
    'verifyAdmin', 'supabase', 'canAccessInternalProductNames', 'FABRIC_COLLECTION', 'FABRIC_COLOUR_NAMES',
    'errorResponse', 'supplierSearchTerms', 'storefrontCopy', code + ';return GET',
  )(
    async () => ({}), db, async () => names, 'silk-fabric', FABRIC_COLOUR_NAMES,
    error => { throw error }, supplierSearchTerms, storefrontCopy,
  )
  return {
    calls,
    get,
    load: async query => {
      const response = await get(new Request('https://example.invalid/api/admin/products?' + query))
      return { status: response.status, body: await response.json() }
    },
  }
}

const stockProductRow = (overrides = {}) => ({
  id: 'sku-1', product_id: 'p1', colour: 'Peacock Blue', colour_hex: '#0F7C8C', attributes: {},
  stock_qty: 5, price_gbp: 20, is_active: true, sku_code: 'Silk-A',
  products: { name: '19 Momme Silk', slug: 'silk', is_active: true, collection: 'silk-fabric' },
  ...overrides,
})

test('cleanSearch preserves literal underscores and escapes LIKE wildcards', () => {
  assert.equal(helpers.cleanSearch('a_b'), 'a\\_b')
  assert.equal(helpers.cleanSearch('50%'), '50\\%')
  assert.equal(helpers.cleanSearch('a,b(c)"d\\e'), 'a b c  d e')
  assert.equal(helpers.cleanSearch('a*b_c'), 'a b\\_c')
  assert.equal(helpers.cleanSearch('x'.repeat(150)).length, 100)
})

test('pageRange caps enormous page numbers while keeping size limits', () => {
  const huge = helpers.pageRange(new URLSearchParams('page=999999999&pageSize=100'))
  assert.equal(huge.page, 10000)
  assert.equal(huge.pageSize, 100)
  assert.equal(huge.from, (10000 - 1) * 100)
  assert.equal(huge.to, 10000 * 100 - 1)
  assert.equal(helpers.pageRange(new URLSearchParams('page=-3')).page, 1)
  assert.equal(helpers.pageRange(new URLSearchParams('pageSize=1000')).pageSize, 100)
})

test('GET rejects invalid ids, invalid productId and enormous pages before querying', async () => {
  for (const query of ['id=not-a-uuid', 'view=stock&productId=bad', 'page=999999999']) {
    const { calls, load } = setup()
    const { status, body } = await load(query)
    assert.equal(status, 400, query)
    assert.ok(body.error)
    assert.equal(calls.length, 0, `${query} must not query PostgREST`)
  }
})

test('attention view caps candidate scans and does not read SKUs when the cap is exceeded', async () => {
  const rows = Array.from({ length: 501 }, (_, index) => ({ id: 'p' + index, name: 'Product', collection: 'other' }))
  const { calls, load } = setup({ respond: table => table === 'products' ? { data: rows, count: rows.length } : { data: [], count: 0 } })
  const { status, body } = await load('status=attention')
  assert.equal(status, 400)
  assert.match(body.error, /超过 500/)
  assert.equal(calls.filter(call => call.table === 'product_skus').length, 0)
  const productsCall = calls.find(call => call.table === 'products')
  assert.equal(productsCall.params.get('limit'), '501')
})

test('stock search rejects over 500 matching products and single-character queries skip scanning', async () => {
  const { calls, load } = setup({
    respond: table => table === 'products'
      ? { data: Array.from({ length: 501 }, (_, index) => ({ id: 'p' + index })), count: 501 }
      : { data: [], count: 0 },
  })
  const limited = await load('view=stock&q=Silk')
  assert.equal(limited.status, 400)
  assert.match(limited.body.error, /超过 500/)
  assert.equal(calls.filter(call => call.table === 'product_skus').length, 0)

  const single = setup()
  const result = await single.load('view=stock&q=a')
  assert.equal(result.status, 200)
  assert.deepEqual(result.body.skus, [])
  assert.equal(result.body.total, 0)
  assert.match(result.body.hint, /至少 2 个字符/)
  assert.equal(single.calls.filter(call => call.table === 'products' || call.table === 'product_skus').length, 0)
})

test('stock searches page on immutable SKU ids and sort the matched rows in memory', async () => {
  const { calls, load } = setup({
    respond: table => {
      if (table === 'products') return { data: [{ id: 'p1' }], count: 1 }
      return {
        data: [
          stockProductRow({ id: 'sku-a', sku_code: 'Silk-B', stock_qty: 10 }),
          stockProductRow({ id: 'sku-b', sku_code: 'Silk-A', stock_qty: 2 }),
        ],
        count: 2,
      }
    },
  })
  const { status, body } = await load('view=stock&q=Silk&sort=qty&pageSize=1')
  assert.equal(status, 200)
  assert.equal(body.total, 2)
  assert.deepEqual(body.skus.map(row => row.id), ['sku-b'])
  const skuQuery = calls.find(call => call.table === 'product_skus').params
  assert.equal(skuQuery.get('order'), 'id.asc')
  assert.ok(!skuQuery.get('order').includes('stock_qty'))
  assert.ok(!skuQuery.get('order').includes('sku_code'))
})

test('colour search expands English names and shade codes to stored raw colours', async () => {
  for (const [query, expected] of [
    ['Peacock%20Blue', '孔雀蓝'],
    ['Classic%20Red', '中国红'],
    ['Shade%2037', '37#'],
  ]) {
    const list = setup()
    const listResult = await list.load('view=list&q=' + query)
    assert.equal(listResult.status, 200)
    const productQuery = list.calls.find(call => call.table === 'products').params
    assert.ok(productQuery.get('or').includes(expected), `${query} -> ${expected}`)
    const skuQuery = list.calls.find(call => call.table === 'product_skus').params
    assert.ok(skuQuery.get('or').includes(expected), `${query} -> ${expected}`)
    assert.equal(productQuery.get('colour_match.or'), null)
  }

  const stock = setup({
    respond: table => {
      if (table === 'products') return { data: [{ id: 'p1' }], count: 1 }
      return {
        data: [stockProductRow({ colour: '孔雀蓝', sku_code: 'silk-1' })],
        count: 1,
      }
    },
  })
  const result = await stock.load('view=stock&q=Peacock%20Blue')
  assert.equal(result.status, 200)
  assert.equal(result.body.total, 1)
  assert.equal(result.body.skus[0].colour, '孔雀蓝')
  const productQuery = stock.calls.find(call => call.table === 'products').params
  assert.ok(productQuery.get('or').includes('孔雀蓝'))
})

test('stock colour filtering also checks legacy colour keys stored in SKU attributes', async () => {
  const { load } = setup({
    respond: table => {
      if (table === 'products') return { data: [{ id: 'p1' }], count: 1 }
      return {
        data: [stockProductRow({ colour: '默认', attributes: { COLOR: 'China Red' }, sku_code: 'silk-1' })],
        count: 1,
      }
    },
  })
  const result = await load('view=stock&q=China%20Red')
  assert.equal(result.status, 200)
  assert.equal(result.body.total, 1)
  assert.equal(result.body.skus[0].sku_code, 'silk-1')
})

test('SKU reads over the safety cap return an actionable 422 instead of a generic 500', async () => {
  const pageRow = { id: '00000000-0000-4000-8000-0000000000aa', product_id: PRODUCT_ID }
  const { load } = setup({
    respond: table => table === 'products'
      ? { data: { id: PRODUCT_ID }, count: 1 }
      : { data: new Array(1000).fill(pageRow), count: 100001 },
  })
  const { status, body } = await load('id=' + PRODUCT_ID)
  assert.equal(status, 422)
  assert.equal(body.code, 'sku_result_too_large')
  assert.match(body.error, /10 万行/)
})

test('existing complete SKU lists still load for a single product', async () => {
  const rows = [
    { id: 'sku-1', product_id: PRODUCT_ID },
    { id: 'sku-2', product_id: PRODUCT_ID },
    { id: 'sku-3', product_id: PRODUCT_ID },
  ]
  const { load } = setup({
    respond: table => table === 'products'
      ? { data: { id: PRODUCT_ID }, count: 1 }
      : { data: rows, count: rows.length },
  })
  const { status, body } = await load('id=' + PRODUCT_ID)
  assert.equal(status, 200)
  assert.deepEqual(body.skus.map(row => row.id), ['sku-1', 'sku-2', 'sku-3'])
})
