const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
const load = (file, bindings, names) => {
  const source = read(file).replace(/^import .*$/gm, '').replace(/^export /gm, '')
  return new Function(...Object.keys(bindings), `${source};return {${names}}`)(...Object.values(bindings))
}
const fabric = load('lib/fabric.js', {}, 'FABRIC_COLLECTION,fabricPublishErrors,normalizeFabricDraftSkus,normalizeFabricSpecifications,productIsPubliclySellable')
const typesLib = require('../lib/fabric-types.js')
const { parseStockQuantity } = load('admin/lib/stock-quantity.js', {}, 'parseStockQuantity')

const VALID_PRODUCT_ID = '00000000-0000-4000-8000-000000000001'
const VALID_SKU_ID = '00000000-0000-4000-8000-000000000002'
const OTHER_SKU_ID = '00000000-0000-4000-8000-000000000003'

function api({ existing = null, rpcError = null } = {}) {
  const calls = []
  let existingReads = 0
  const supabase = {
    from(table) {
      if (table === 'fabric_types') {
        const query = {
          select() { return query },
          order() { return query },
          then(resolve, reject) { return Promise.resolve({ data: [], error: null }).then(resolve, reject) },
        }
        return query
      }
      const query = {
        select() { return query },
        eq() { return query },
        maybeSingle: async () => { existingReads++; return { data: existing, error: null } },
      }
      return query
    },
    rpc: async (name, args) => {
      calls.push({ name, args })
      if (rpcError) return { data: null, error: rpcError }
      return { data: { id: 'created-id', ok: true, deleted: 0, deactivated: 0 }, error: null }
    },
  }
  const bindings = {
    supabase,
    verifyAdmin: async () => ({ id: 'admin', email: 'admin@example.test' }),
    errorResponse: (error, options) => Response.json({ error: error?.message || 'error', tag: options?.tag }, { status: 500 }),
    cleanSearch: value => String(value || ''),
    pageRange: () => ({ page: 1, pageSize: 30, from: 0, to: 29 }),
    readSettings: async () => ({}),
    isMissingRpc: () => false,
    isMissingRelation: () => false,
    parseStockQuantity,
    revalidateCatalog: () => {},
    recordAdminAction: async () => {},
    canAccessInternalProductNames: async () => true,
    filterFabricCatalog: typesLib.filterFabricCatalog,
    fabricTypeChangeError: typesLib.fabricTypeChangeError,
    readAdminFabricTypes: async () => [],
    ...fabric,
    Response,
  }
  const source = read('admin/api/products.js').replace(/^import .*$/gm, '').replace(/^export /gm, '')
  const POST = new Function(...Object.keys(bindings), `${source};return POST`)(...Object.values(bindings))
  return { POST, calls, existingReads: () => existingReads }
}

const baseProduct = () => ({
  name: 'Silk Ribbon',
  slug: 'silk-ribbon',
  description: '',
  collection: 'fine-silk-ribbons',
  is_active: true,
  is_featured: false,
  sort_order: 0,
  images: [],
  attribute_config: [],
  specifications: [],
})
const baseSku = (overrides = {}) => ({
  attributes: {},
  colour: 'Pink',
  colour_hex: '#D4C5B0',
  width_mm: null,
  length_m: null,
  price_gbp: '12.50',
  stock_qty: 1,
  is_active: true,
  images: [],
  ...overrides,
})
const body = ({ action = 'create', product = {}, skus, deletedSkuIds = [] } = {}) => ({
  action,
  product: { ...baseProduct(), ...product },
  skus: skus === undefined ? [baseSku()] : skus,
  deletedSkuIds,
})
const request = payload => ({ json: async () => payload })

test('price validation rejects negative, non-finite, excessive and over-precise values before RPC', async () => {
  const invalid = [-1, NaN, Infinity, -Infinity, 100000000, 'abc', '12.345', '10.999', '1e3', '0x10', '', null, true, {}, '100000000']
  for (const price_gbp of invalid) {
    const { POST, calls } = api()
    const response = await POST(request(body({ skus: [baseSku({ price_gbp })] })))
    assert.equal(response.status, 400, String(price_gbp))
    assert.match((await response.json()).error, /价格或库存无效/)
    assert.equal(calls.length, 0, `must not call RPC for ${String(price_gbp)}`)
  }
  const { POST, calls } = api()
  const ok = await POST(request(body({ skus: [baseSku({ price_gbp: '99999999.99' })] })))
  assert.equal(ok.status, 200)
  assert.equal(calls[0].args.p_skus[0].price_gbp, '99999999.99')
})

test('stock validation covers non-fabric fractions, missing baselines and SKU ids', async () => {
  for (const stock_qty of ['1.5', -1, 'abc', 1.25]) {
    const { POST, calls } = api()
    const response = await POST(request(body({ skus: [baseSku({ stock_qty })] })))
    assert.equal(response.status, 400, String(stock_qty))
    assert.equal(calls.length, 0)
  }

  const missingBaseline = api()
  const missing = await missingBaseline.POST(request(body({
    action: 'update',
    product: { id: VALID_PRODUCT_ID },
    skus: [baseSku({ id: VALID_SKU_ID, stock_qty: 2 })],
  })))
  assert.equal(missing.status, 409)
  assert.match((await missing.json()).error, /缺少加载时的库存/)
  assert.equal(missingBaseline.calls.length, 0)

  for (const skus of [
    [baseSku({ id: VALID_SKU_ID }), baseSku({ id: VALID_SKU_ID })],
    [baseSku({ id: 'sku-1' })],
    [baseSku({ id: OTHER_SKU_ID }), baseSku({ id: OTHER_SKU_ID })],
  ]) {
    const { POST, calls } = api()
    const response = await POST(request(body({
      action: 'update',
      product: { id: VALID_PRODUCT_ID },
      skus: skus.map(sku => ({ ...sku, loaded_stock_qty: sku.stock_qty })),
    })))
    assert.equal(response.status, 400)
    assert.equal(calls.length, 0)
  }

  const conflict = api()
  const conflictResponse = await conflict.POST(request(body({
    action: 'update',
    product: { id: VALID_PRODUCT_ID },
    skus: [baseSku({ id: VALID_SKU_ID, loaded_stock_qty: 1 })],
    deletedSkuIds: [VALID_SKU_ID],
  })))
  assert.equal(conflictResponse.status, 400)
  assert.equal(conflict.calls.length, 0)

  const badDelete = api()
  const badDeleteResponse = await badDelete.POST(request(body({ deletedSkuIds: ['not-a-uuid'] })))
  assert.equal(badDeleteResponse.status, 400)
  assert.equal(badDelete.calls.length, 0)

  const tooMany = api()
  const tooManyResponse = await tooMany.POST(request(body({ skus: Array.from({ length: 2001 }, baseSku) })))
  assert.equal(tooManyResponse.status, 400)
  assert.equal(tooMany.calls.length, 0)
})

test('type validation rejects non-array images/attribute_config and non-object SKU attributes', async () => {
  for (const images of [null, {}, 'a.jpg', 42, ['a.jpg', 2]]) {
    const { POST, calls } = api()
    const response = await POST(request(body({ product: { images } })))
    assert.equal(response.status, 400, `images=${JSON.stringify(images)}`)
    assert.ok((await response.json()).fields.includes('商品图片 images'))
    assert.equal(calls.length, 0)
  }
  for (const attribute_config of [null, {}, '[]', 42]) {
    const { POST, calls } = api()
    const response = await POST(request(body({ product: { attribute_config } })))
    assert.equal(response.status, 400, `attribute_config=${JSON.stringify(attribute_config)}`)
    assert.ok((await response.json()).fields.includes('规格选项 attribute_config'))
    assert.equal(calls.length, 0)
  }
  for (const attributes of [null, [], 'red', 42, undefined]) {
    const { POST, calls } = api()
    const sku = attributes === undefined ? (() => { const value = baseSku(); delete value.attributes; value.attributes = undefined; return value })() : baseSku({ attributes })
    const response = await POST(request(body({ product: { attribute_config: [] }, skus: [sku] })))
    assert.equal(response.status, 400, String(attributes))
    assert.equal(calls.length, 0)
  }
  const ok = api()
  const response = await ok.POST(request(body({ skus: [baseSku({ attributes: { Colour: 'Pink' } })] })))
  assert.equal(response.status, 200)
})

test('null stock on a new SKU is normalised to zero while existing SKUs keep null semantics', async () => {
  const create = api()
  const created = await create.POST(request(body({ skus: [baseSku({ stock_qty: null })] })))
  assert.equal(created.status, 200)
  assert.equal(create.calls.length, 1)
  assert.equal(create.calls[0].args.p_skus[0].stock_qty, 0)

  const update = api()
  const updated = await update.POST(request(body({
    action: 'update',
    product: { id: VALID_PRODUCT_ID },
    skus: [baseSku({ id: VALID_SKU_ID, stock_qty: null, loaded_stock_qty: null })],
  })))
  assert.equal(updated.status, 200)
  assert.equal(update.calls[0].args.p_skus[0].stock_qty, null)
})

test('slug, name and description are validated server-side', async () => {
  for (const slug of ['', '   ', 'Bad-Slug', 'bad slug', 'bad/slug', 'bad?x', 'bad#x', 'a--b', '-a', 'a-', 'new', 'a'.repeat(81), 'a_b', null, 123]) {
    const { POST, calls } = api()
    const response = await POST(request(body({ product: { slug } })))
    assert.equal(response.status, 400, `slug=${JSON.stringify(slug)}`)
    assert.ok((await response.json()).fields.includes('商品网址 slug'))
    assert.equal(calls.length, 0)
  }
  const trimmed = api()
  const trimmedResponse = await trimmed.POST(request(body({ product: { slug: '  silk-ribbon  ' } })))
  assert.equal(trimmedResponse.status, 200)
  assert.equal(trimmed.calls[0].args.p_product.slug, 'silk-ribbon')

  for (const name of ['', '   ', null, 123, 'x'.repeat(201), ['Silk']]) {
    const { POST, calls } = api()
    const response = await POST(request(body({ product: { name } })))
    assert.equal(response.status, 400, `name=${JSON.stringify(name)}`)
    assert.ok((await response.json()).fields.includes('商品名称 name'))
    assert.equal(calls.length, 0)
  }
  const longest = api()
  assert.equal((await longest.POST(request(body({ product: { name: 'x'.repeat(200) } })))).status, 200)

  for (const description of [null, 123, {}, 'x'.repeat(20001)]) {
    const { POST, calls } = api()
    const response = await POST(request(body({ product: { description } })))
    assert.equal(response.status, 400, `description length=${String(description).length}`)
    assert.ok((await response.json()).fields.includes('商品描述 description'))
    assert.equal(calls.length, 0)
  }
  const longDescription = api()
  assert.equal((await longDescription.POST(request(body({ product: { description: 'x'.repeat(20000) } })))).status, 200)
})

test('is_active only accepts booleans or explicit true/false strings and treats null as omitted', async () => {
  for (const is_active of [0, 1, 'no', 'yes', {}, [], 'TRUE']) {
    const { POST, calls } = api()
    const response = await POST(request(body({ product: { is_active } })))
    assert.equal(response.status, 400, `is_active=${JSON.stringify(is_active)}`)
    assert.ok((await response.json()).fields.includes('上架状态 is_active'))
    assert.equal(calls.length, 0)
  }
  const stringFalse = api()
  assert.equal((await stringFalse.POST(request(body({ product: { is_active: 'false' } })))).status, 200)
  assert.equal(stringFalse.calls[0].args.p_product.is_active, false)

  const stringTrue = api()
  assert.equal((await stringTrue.POST(request(body({ product: { is_active: 'true' } })))).status, 200)
  assert.equal(stringTrue.calls[0].args.p_product.is_active, true)

  const nullDraft = api()
  assert.equal((await nullDraft.POST(request(body({ product: { is_active: null } })))).status, 200)
  assert.equal(nullDraft.calls[0].args.p_product.is_active, true)

  const nullUpdate = api({ existing: { collection: 'fine-silk-ribbons', is_active: false, specifications: [], attribute_config: [] } })
  const response = await nullUpdate.POST(request(body({ action: 'update', product: { id: VALID_PRODUCT_ID, is_active: null } })))
  assert.equal(response.status, 200)
  assert.ok(nullUpdate.existingReads() >= 1)
  assert.equal(nullUpdate.calls[0].args.p_product.is_active, false)
})

test('active non-fabric products require at least one enabled SKU with a positive price', async () => {
  for (const skus of [
    [],
    [baseSku({ is_active: false })],
    [baseSku({ price_gbp: '0' })],
    [baseSku({ price_gbp: '0.00', is_active: true }), baseSku({ is_active: false })],
  ]) {
    const { POST, calls } = api()
    const response = await POST(request(body({ skus })))
    assert.equal(response.status, 400)
    assert.match((await response.json()).error, /至少需要一个启用且价格大于 0 的规格/)
    assert.equal(calls.length, 0)
  }
  const draft = api()
  const draftResponse = await draft.POST(request(body({ product: { is_active: false }, skus: [] })))
  assert.equal(draftResponse.status, 200)

  const update = api()
  const updateResponse = await update.POST(request(body({ action: 'update', product: { id: VALID_PRODUCT_ID }, skus: [] })))
  assert.equal(updateResponse.status, 400)

  const unpublish = api()
  const unpublishResponse = await unpublish.POST(request(body({
    action: 'update', product: { id: VALID_PRODUCT_ID, is_active: false }, skus: [],
  })))
  assert.equal(unpublishResponse.status, 200)
})

test('invalid bodies, ids and JSON are rejected with 4xx without touching the save RPC', async () => {
  const invalidJson = api()
  const badJson = await invalidJson.POST({ json: async () => { throw new SyntaxError('Unexpected token') } })
  assert.equal(badJson.status, 400)
  assert.deepEqual(await badJson.json(), { error: '无效的商品信息' })
  assert.equal(invalidJson.calls.length, 0)

  for (const payload of [
    body({ action: 'update', product: { id: 'prod-1' } }),
    { action: 'delete', product: { id: 'prod-1' } },
    body({ product: { id: VALID_PRODUCT_ID } }),
  ]) {
    const { POST, calls } = api()
    const response = await POST(request(payload))
    if (payload.action === 'create') {
      // create ignores any supplied product id (the save RPC inserts a new row)
      assert.equal(response.status, 200)
      assert.equal(calls[0].args.p_product.id, undefined)
    } else {
      assert.equal(response.status, 400)
      assert.equal(calls.length, 0)
    }
  }
})

test('atomic save errors map to the expected status codes and messages', async () => {
  const cases = [
    [{ code: '23505', message: 'duplicate key value violates unique constraint "products_slug_key"' }, 409, /网址/],
    [{ code: '23505', message: 'duplicate key value violates unique constraint "product_skus_sku_code_key"' }, 409, /重复/],
    [{ code: 'P0001', message: 'product_conflict' }, 409, /另一个页面或设备/],
    [{ code: 'P0001', message: 'product_not_found' }, 404, /不存在/],
    [{ code: 'P0001', message: 'stock_conflict' }, 409, /库存/],
    [{ code: 'P0001', message: 'sku_not_found' }, 409, /规格已变化/],
    [{ code: 'P0001', message: 'sku_conflict' }, 409, /规格已变化/],
    [{ code: 'P0001', message: 'sku_duplicate' }, 400, /无效或重复/],
    [{ code: 'P0001', message: 'invalid_product' }, 400, /无效或重复/],
  ]
  for (const [rpcError, status, pattern] of cases) {
    const { POST } = api({ rpcError })
    const response = await POST(request(body()))
    assert.equal(response.status, status, rpcError.message)
    assert.match((await response.json()).error, pattern)
  }
})
