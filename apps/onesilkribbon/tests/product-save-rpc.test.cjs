const fabric = require('../lib/fabric.js')
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const source = fs.readFileSync(
  path.resolve(__dirname, '../admin/api/products.js'),
  'utf8'
).replace(/^import .*$/gm, '').replace(/^export /gm, '')

const stockQuantitySource = fs.readFileSync(
  path.resolve(__dirname, '../admin/lib/stock-quantity.js'),
  'utf8'
).replace(/^export /gm, '')
const { parseStockQuantity } = new Function(stockQuantitySource + ';return { parseStockQuantity }')()

test('the product route uses the real stock quantity parser', () => {
  for (const invalid of [true, false, [], {}, '1e2', '1.5', ' ', 2147483648, Infinity, NaN, -1]) {
    assert.equal(parseStockQuantity(invalid), null, String(invalid))
  }
  assert.equal(parseStockQuantity('12'), 12)
  assert.equal(parseStockQuantity(1.5), null)
  assert.equal(parseStockQuantity(1.5, { allowFraction: true }), 1.5)
  assert.equal(parseStockQuantity(0.1, { allowFraction: true }), 0.1)
  assert.equal(parseStockQuantity(-3, { allowNegative: true }), -3)
})

test('invalid stock values are rejected by the route before the save RPC', async () => {
  let called = false
  const { POST } = compile({
    rpc: async () => { called = true; return { data: { id: '00000000-0000-4000-8000-000000000001' }, error: null } },
    from: () => { throw new Error('legacy table write must not run') },
  })
  for (const invalid of [true, '1e2', 2147483648, 1.5]) {
    const response = await POST({ json: async () => createBody({
      skus: [{
        attributes: {}, colour: 'Blue', colour_hex: '#123456', width_mm: null, length_m: null,
        price_gbp: '10.00', stock_qty: invalid, is_active: true, images: [],
      }],
    }) })
    assert.equal(response.status, 400, String(invalid))
  }
  assert.equal(called, false)
})

function compile({ rpc, from }) {
  return new Function(
    'supabase', 'verifyAdmin', 'errorResponse', 'parseStockQuantity',
    'cleanSearch', 'pageRange', 'readSettings', 'revalidateCatalog',
    'isMissingRpc', 'recordAdminAction',
    'FABRIC_COLLECTION', 'fabricPublishErrors', 'normalizeFabricDraftSkus', 'normalizeFabricSpecifications',
    'productIsPubliclySellable',
    source + ';return { POST }'
  )(
    { rpc, from },
    async () => ({ email: 'admin@example.com' }),
    () => Response.json({ error: 'Operation failed safely' }, { status: 500 }),
    parseStockQuantity,
    q => String(q || ''),
    () => ({ page: 1, pageSize: 30, from: 0, to: 29 }),
    async () => ({}),
    async () => {},
    error => error?.code === 'PGRST202' || error?.code === '42883',
    async () => {},
    fabric.FABRIC_COLLECTION,
    fabric.fabricPublishErrors,
    fabric.normalizeFabricDraftSkus,
    fabric.normalizeFabricSpecifications,
    fabric.productIsPubliclySellable
  )
}

const defaultSku = () => ({
  attributes: {}, colour: 'Blue', colour_hex: '#123456', width_mm: null, length_m: null,
  price_gbp: '10.00', stock_qty: 1, is_active: true, images: [],
})
const createBody = (overrides = {}) => ({
  action: 'create',
  product: { name: 'Silk', slug: 'silk', description: '', collection: 'fine-silk-ribbons', is_active: true, is_featured: false, sort_order: 0, images: [], attribute_config: [], specifications: [] },
  skus: overrides.skus ?? [defaultSku()],
  deletedSkuIds: [],
  ...overrides,
})

test('product create uses the atomic RPC and does not touch tables directly', async () => {
  let rpcCall = null
  const { POST } = compile({
    rpc: async (name, params) => { rpcCall = { name, params }; return { data: { id: '00000000-0000-4000-8000-000000000001', deleted: 0, deactivated: 0 }, error: null } },
    from: () => { throw new Error('legacy table write must not run') },
  })
  const body = createBody()
  body.product.id = 'must-not-be-sent'
  const response = await POST({ json: async () => body })
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { id: '00000000-0000-4000-8000-000000000001' })
  assert.equal(rpcCall.name, 'admin_save_product')
  assert.equal(rpcCall.params.p_product.slug, 'silk')
  assert.equal(rpcCall.params.p_product.id, undefined)
  assert.equal(rpcCall.params.p_skus.length, 1)
  assert.equal(rpcCall.params.p_skus[0].price_gbp, '10.00')
  assert.deepEqual(rpcCall.params.p_deleted_sku_ids, [])
})

test('product update uses the atomic RPC and reports removed SKUs', async () => {
  let rpcCall = null
  const { POST } = compile({
    rpc: async (name, params) => { rpcCall = { name, params }; return { data: { ok: true, deleted: 2, deactivated: 1 }, error: null } },
    from: () => { throw new Error('legacy table write must not run') },
  })
  const body = createBody({
    action: 'update',
    product: { ...createBody().product, id: '00000000-0000-4000-8000-000000000001' },
  })
  const response = await POST({ json: async () => body })
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { ok: true, deleted: 2, deactivated: 1 })
  assert.equal(rpcCall.name, 'admin_save_product')
  assert.equal(rpcCall.params.p_product.id, '00000000-0000-4000-8000-000000000001')
})

test('atomic business errors are returned without falling back to legacy writes', async () => {
  const { POST } = compile({
    rpc: async () => ({ data: null, error: { code: 'P0001', message: 'stock_conflict' } }),
    from: () => { throw new Error('legacy table write must not run') },
  })
  const body = createBody({
    action: 'update',
    product: { ...createBody().product, id: '00000000-0000-4000-8000-000000000001' },
  })
  const response = await POST({ json: async () => body })
  assert.equal(response.status, 409)
  assert.match((await response.json()).error, /库存/)
})

test('a missing RPC fails closed without legacy table writes', async () => {
  const { POST } = compile({
    rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.admin_save_product' } }),
    from: () => { throw new Error('legacy table write must not run') },
  })
  const response = await POST({ json: async () => createBody() })
  assert.equal(response.status, 500)
})

const configuredBody = overrides => {
  const product = {
    ...createBody().product,
    ...overrides.product,
    attribute_config: overrides.attribute_config ?? [
      { name: 'Colour', options: [{ value: 'Blue', image: '' }, { value: 'Red', image: '' }] },
      { name: 'Width', options: [{ value: '90mm', image: '' }] },
    ],
  }
  return createBody({ product, skus: overrides.skus ?? [], ...(overrides.rest || {}) })
}
const configuredSku = (attributes, extra = {}) => ({
  attributes, colour: 'Blue', colour_hex: '#123456', width_mm: null, length_m: null,
  price_gbp: '10.00', stock_qty: 1, is_active: true, images: [], ...extra,
})

test('stale SKU attributes are rejected before the atomic save', async () => {
  let called = false
  const { POST } = compile({
    rpc: async () => { called = true; return { data: { id: '00000000-0000-4000-8000-000000000001' }, error: null } },
    from: () => { throw new Error('legacy table write must not run') },
  })
  const response = await POST({ json: async () => configuredBody({
    skus: [configuredSku({ Colour: 'Blue', Width: '90mm', Size: 'M' })],
  }) })
  assert.equal(response.status, 400)
  assert.match((await response.json()).error, /已删除的选项：Size/)
  assert.equal(called, false)
})

test('active SKUs must use a configured value for every option', async () => {
  const { POST } = compile({
    rpc: async () => { throw new Error('must not save') },
    from: () => { throw new Error('legacy table write must not run') },
  })
  const blank = await POST({ json: async () => configuredBody({
    skus: [configuredSku({ Colour: '', Width: '90mm' })],
  }) })
  assert.equal(blank.status, 400)
  assert.match((await blank.json()).error, /缺少选项「Colour」/)

  const stale = await POST({ json: async () => configuredBody({
    skus: [configuredSku({ Colour: 'Green', Width: '90mm' })],
  }) })
  assert.equal(stale.status, 400)
  assert.match((await stale.json()).error, /Green.*不在选项列表中/)
})

test('duplicate SKU combinations and duplicate option values are rejected', async () => {
  let calls = 0
  const { POST } = compile({
    rpc: async () => { calls++; return { data: { id: '00000000-0000-4000-8000-000000000001' }, error: null } },
    from: () => { throw new Error('legacy table write must not run') },
  })
  const duplicateSku = await POST({ json: async () => configuredBody({
    skus: [
      configuredSku({ Colour: 'Blue', Width: '90mm' }),
      configuredSku({ Colour: 'Blue', Width: '90mm' }),
    ],
  }) })
  assert.equal(duplicateSku.status, 400)
  assert.match((await duplicateSku.json()).error, /重复的规格组合/)

  const duplicateOption = await POST({ json: async () => configuredBody({
    attribute_config: [{ name: 'Colour', options: [{ value: 'Blue', image: '' }, { value: 'Blue', image: '' }] }],
    skus: [configuredSku({ Colour: 'Blue' })],
  }) })
  assert.equal(duplicateOption.status, 400)
  assert.match((await duplicateOption.json()).error, /重复的选项值/)
  assert.equal(calls, 0)
})

test('every configured option needs a sellable SKU', async () => {
  let saved = false
  const { POST } = compile({
    rpc: async () => { saved = true; return { data: { id: '00000000-0000-4000-8000-000000000001' }, error: null } },
    from: () => { throw new Error('legacy table write must not run') },
  })
  const missingOption = await POST({ json: async () => configuredBody({
    skus: [configuredSku({ Colour: 'Blue', Width: '90mm' })],
  }) })
  assert.equal(missingOption.status, 400)
  assert.match((await missingOption.json()).error, /Red.*没有对应的启用规格/)
  assert.equal(saved, false)

  const complete = await POST({ json: async () => configuredBody({
    skus: [
      configuredSku({ Colour: 'Blue', Width: '90mm' }),
      configuredSku({ Colour: 'Red', Width: '90mm' }),
    ],
  }) })
  assert.equal(complete.status, 200)
  assert.equal(saved, true)
})

test('legacy imported SKUs with no attributes can still be saved', async () => {
  let saved = false
  const { POST } = compile({
    rpc: async () => { saved = true; return { data: { id: '00000000-0000-4000-8000-000000000001' }, error: null } },
    from: () => { throw new Error('legacy table write must not run') },
  })
  const response = await POST({ json: async () => configuredBody({
    skus: [configuredSku({}, { sku_code: 'silk-blue-90mm' })],
  }) })
  assert.equal(response.status, 200)
  assert.equal(saved, true)
})

test('an inactive draft may keep incomplete SKU values until it is published', async () => {
  let saved = false
  const { POST } = compile({
    rpc: async () => { saved = true; return { data: { id: '00000000-0000-4000-8000-000000000001' }, error: null } },
    from: () => { throw new Error('legacy table write must not run') },
  })
  const response = await POST({ json: async () => configuredBody({
    product: { is_active: false },
    skus: [configuredSku({ Colour: '', Width: '' })],
  }) })
  assert.equal(response.status, 200)
  assert.equal(saved, true)
})

test('blank prices are blocked for active SKUs but normalized for inactive ones', async () => {
  let call = null
  const { POST } = compile({
    rpc: async (name, params) => {
      call = { name, params }
      return { data: { id: '00000000-0000-4000-8000-000000000001' }, error: null }
    },
    from: () => { throw new Error('legacy table write must not run') },
  })
  const sku = extra => ({
    attributes: {}, colour: 'Blue', colour_hex: '#123456', width_mm: null, length_m: null,
    price_gbp: '', stock_qty: '', is_active: true, images: [], ...extra,
  })

  const active = await POST({ json: async () => createBody({ skus: [sku()] }) })
  assert.equal(active.status, 400)
  assert.match((await active.json()).error, /价格或库存无效/)

  const inactive = await POST({ json: async () => createBody({
    skus: [sku({ is_active: false }), sku({ colour: 'Red', price_gbp: '5.00', stock_qty: '1' })],
  }) })
  assert.equal(inactive.status, 200)
  assert.equal(call.params.p_skus[0].price_gbp, 0)
  assert.equal(call.params.p_skus[0].stock_qty, 0)

  const zero = await POST({ json: async () => createBody({
    skus: [sku({ price_gbp: '0', stock_qty: '1' }), sku({ colour: 'Red', price_gbp: '5.00', stock_qty: '1' })],
  }) })
  assert.equal(zero.status, 200)
  assert.equal(call.params.p_skus[0].price_gbp, '0')
})

test('updates send the loaded version to the versioned save function', async () => {
  const calls = []
  const { POST } = compile({
    rpc: async (name, params) => {
      calls.push({ name, params })
      return { data: { ok: true, deleted: 0, deactivated: 0 }, error: null }
    },
    from: () => { throw new Error('legacy table write must not run') },
  })
  const body = createBody({
    action: 'update',
    product: { ...createBody().product, id: '00000000-0000-4000-8000-000000000001', loaded_updated_at: '2026-12-14T10:00:00.123456+00:00' },
  })
  const response = await POST({ json: async () => body })
  assert.equal(response.status, 200)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].name, 'admin_save_product_versioned')
  assert.equal(calls[0].params.p_loaded_updated_at, '2026-12-14T10:00:00.123456+00:00')
})

test('a stale product version is reported as a conflict', async () => {
  const { POST } = compile({
    rpc: async () => ({ data: null, error: { code: 'P0001', message: 'product_conflict' } }),
    from: () => { throw new Error('legacy table write must not run') },
  })
  const body = createBody({
    action: 'update',
    product: { ...createBody().product, id: '00000000-0000-4000-8000-000000000001', loaded_updated_at: '2026-12-14T10:00:00+00:00' },
  })
  const response = await POST({ json: async () => body })
  assert.equal(response.status, 409)
  assert.match((await response.json()).error, /另一个页面或设备/)
})

test('the versioned function falls back during rollout, but rejects a malformed version', async () => {
  const calls = []
  const { POST } = compile({
    rpc: async (name, params) => {
      calls.push(name)
      if (name === 'admin_save_product_versioned') {
        return { data: null, error: { code: 'PGRST202', message: 'not found' } }
      }
      return { data: { ok: true }, error: null }
    },
    from: () => { throw new Error('legacy table write must not run') },
  })
  const update = version => createBody({
    action: 'update',
    product: { ...createBody().product, id: '00000000-0000-4000-8000-000000000001', loaded_updated_at: version },
  })
  assert.equal((await POST({ json: async () => update('2026-12-14T10:00:00+00:00') })).status, 200)
  assert.deepEqual(calls, ['admin_save_product_versioned', 'admin_save_product'])

  const invalid = await POST({ json: async () => update('not-a-date') })
  assert.equal(invalid.status, 400)
  assert.match((await invalid.json()).error, /版本信息无效/)
})

test('product delete uses the atomic RPC and keeps soft-deleted history', async () => {
  let rpcCall = null
  const { POST } = compile({
    rpc: async (name, params) => { rpcCall = { name, params }; return { data: { ok: true, softDeleted: true, orderItemCount: 3 }, error: null } },
    from: () => { throw new Error('legacy table write must not run') },
  })
  const body = createBody({ action: 'delete', product: { id: '00000000-0000-4000-8000-000000000001' } })
  const response = await POST({ json: async () => body })
  assert.equal(response.status, 200)
  const result = await response.json()
  assert.equal(result.softDeleted, true)
  assert.match(result.message, /3 条历史订单/)
  assert.equal(rpcCall.name, 'admin_delete_product')
  assert.equal(rpcCall.params.p_product_id, '00000000-0000-4000-8000-000000000001')
})
