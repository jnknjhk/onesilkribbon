const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {
  productIsPubliclySellable, sellablePublicProducts, fabricPublishErrors,
  FABRIC_COLLECTION,
} = require('../lib/fabric.js')
const { presentation } = require('../admin/pages/products/product-presentation.js')

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8').replace(/\r\n/g, '\n')
const load = (file, bindings, names) => {
  const source = read(file).replace(/^import .*$/gm, '').replace(/^export /gm, '')
  return new Function(...Object.keys(bindings), `${source};return {${names}}`)(...Object.values(bindings))
}
const { parseStockQuantity } = load('admin/lib/stock-quantity.js', {}, 'parseStockQuantity')
const typesLib = require('../lib/fabric-types.js')
const fabricBindings = load(
  'lib/fabric.js', {},
  'FABRIC_COLLECTION,fabricPublishErrors,normalizeFabricDraftSkus,normalizeFabricSpecifications,productIsPubliclySellable',
)

const product = {
  id: 'product-1', name: 'Silk Ribbon', slug: 'silk-ribbon', collection: 'fine-silk-ribbons',
  is_active: true, images: ['cover.jpg'], attribute_config: [], specifications: [],
}
const sku = (overrides = {}) => ({
  id: 'sku-1', colour: 'Pink', attributes: { Colour: 'Pink' }, price_gbp: 12,
  stock_qty: 1, is_active: true, images: [], ...overrides,
})

test('public sellability requires an active product with a positive-price active SKU', () => {
  assert.equal(productIsPubliclySellable(product, [sku()]), true)
  assert.equal(productIsPubliclySellable(product, [sku({ price_gbp: '12.50' })]), true)
  assert.equal(productIsPubliclySellable(product, [sku({ price_gbp: 0 })]), false)
  assert.equal(productIsPubliclySellable(product, [sku({ price_gbp: '' })]), false)
  assert.equal(productIsPubliclySellable(product, [sku({ price_gbp: 'abc' })]), false)
  assert.equal(productIsPubliclySellable(product, [sku({ is_active: false })]), false)
  assert.equal(productIsPubliclySellable(product, []), false)
  assert.equal(productIsPubliclySellable({ ...product, is_active: false }, [sku()]), false)
  assert.equal(productIsPubliclySellable(null, [sku()]), false)
  assert.equal(productIsPubliclySellable(product, [
    sku({ is_active: false }),
    sku({ id: 'sku-2', price_gbp: 0 }),
    sku({ id: 'sku-3', price_gbp: '22.00' }),
  ]), true)
})

test('fabric catalogue-only listings need at least one colour option and remain displayable without a sale SKU', () => {
  const listing = {
    ...product,
    collection: FABRIC_COLLECTION,
    specifications: [
      { key: 'Fabric type', value: 'Chiffon' },
      { key: 'Catalogue only', value: 'Yes' },
    ],
    attribute_config: [{ name: 'Colour', options: [{ value: '03#特黑色' }] }],
  }
  assert.equal(productIsPubliclySellable(listing, []), true)
  assert.equal(productIsPubliclySellable(listing, [sku({ is_active: false, price_gbp: 0 })]), true)
  assert.equal(productIsPubliclySellable(listing, [sku({ is_active: true, price_gbp: 0 })]), true)
  assert.equal(productIsPubliclySellable({ ...listing, is_active: false }, []), false)
  assert.equal(productIsPubliclySellable({ ...listing, attribute_config: [] }, []), false, 'no catalogue colours')
  assert.equal(productIsPubliclySellable({ ...listing, attribute_config: [{ name: 'Colour', options: [] }] }, []), false)
  assert.equal(productIsPubliclySellable({ ...product, collection: FABRIC_COLLECTION }, []), false, 'normal fabric needs a sale SKU')
  assert.equal(productIsPubliclySellable({ ...listing, specifications: [{ key: 'Fabric type', value: 'Chiffon' }] }, []), false)
})

test('sellablePublicProducts accepts maps, plain objects and resolvers', () => {
  const zero = { ...product, id: 'zero' }
  const listed = {
    ...product, id: 'listed', collection: FABRIC_COLLECTION,
    specifications: [{ key: 'Catalogue only', value: 'Yes' }],
    attribute_config: [{ name: 'Colour', options: ['Oyster'] }],
  }
  const sellable = { ...product, id: 'sellable' }
  const rows = [zero, listed, sellable]
  const map = new Map([
    ['zero', [sku({ price_gbp: 0 })]],
    ['sellable', [sku()]],
  ])
  assert.deepEqual(sellablePublicProducts(rows, map).map(row => row.id), ['listed', 'sellable'])
  assert.deepEqual(sellablePublicProducts(rows, { zero: [sku({ price_gbp: 0 })], sellable: [sku()] }).map(row => row.id), ['listed', 'sellable'])
  assert.deepEqual(sellablePublicProducts(rows, row => row.id === 'sellable' ? [sku()] : []).map(row => row.id), ['listed', 'sellable'])
})

test('fabric publication treats catalogue-only listings consistently when only zero-price SKUs exist', () => {
  const listing = {
    collection: FABRIC_COLLECTION,
    specifications: [
      { key: 'Fabric type', value: 'Chiffon' },
      { key: 'Weight', value: '19 momme' },
      { key: 'Width', value: '114 cm' },
      { key: 'Catalogue only', value: 'Yes' },
    ],
    attribute_config: [{ name: 'Colour', options: ['Oyster'] }],
  }
  const types = [{ value: 'Chiffon', slug: 'chiffon', nameEn: 'Chiffon', nameZh: '雪纺', isActive: true }]
  const zeroSku = sku({ price_gbp: 0, stock_qty: 0, is_active: true })
  assert.deepEqual(fabricPublishErrors(listing, [], types), [])
  assert.deepEqual(fabricPublishErrors(listing, [zeroSku], types), [])
  assert.deepEqual(fabricPublishErrors(listing, [{ ...zeroSku, is_active: false }], types), [])
  assert.ok(fabricPublishErrors({ ...listing, attribute_config: [] }, [], types)
    .some(field => field.includes('目录色号')))
  assert.ok(fabricPublishErrors(listing, [{ ...zeroSku, price_gbp: 20 }], types)
    .some(field => field.includes('最大连续裁剪')))
})

test('admin presentation warns when an active listing is not publicly sellable', () => {
  const activeNoSku = presentation({ ...product, is_active: true }, [])
  assert.ok(activeNoSku.issues.includes('缺少可售规格'))
  const draftNoSku = presentation({ ...product, is_active: false }, [])
  assert.equal(draftNoSku.issues.includes('缺少可售规格'), false)
  const editorDraft = presentation({ ...product, active: false }, [])
  assert.equal(editorDraft.issues.includes('缺少可售规格'), false)
  const activeZero = presentation({ ...product, is_active: true }, [sku({ price_gbp: 0 })])
  assert.ok(activeZero.issues.includes('缺少可售规格'))
  const sellable = presentation({ ...product, is_active: true }, [sku()])
  assert.equal(sellable.issues.includes('缺少可售规格'), false)

  const catalogue = {
    ...product,
    collection: FABRIC_COLLECTION,
    is_active: true,
    specifications: [{ key: 'Catalogue only', value: 'Yes' }],
    attribute_config: [{ name: 'Colour', options: ['Oyster'] }],
  }
  assert.equal(presentation(catalogue, []).issues.includes('缺少可售规格'), false)
  const emptyCatalogue = { ...catalogue, attribute_config: [] }
  assert.ok(presentation(emptyCatalogue, []).issues.includes('缺少可售规格'))
})

function api() {
  const calls = []
  const supabase = {
    from(table) {
      if (table === 'fabric_types') {
        const query = {
          select() { return query },
          order() { return query },
          then(resolve, reject) {
            return Promise.resolve({
              data: [{ id: 't-1', value: 'Chiffon', slug: 'chiffon', name_zh: '雪纺', name_en: 'Chiffon', position: 10, is_active: true }],
              error: null,
            }).then(resolve, reject)
          },
        }
        return query
      }
      return {
        select: () => ({
          eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
        }),
      }
    },
    rpc: async (name, args) => {
      calls.push({ name, args })
      return { data: { id: 'created-id' }, error: null }
    },
  }
  const bindings = {
    supabase,
    verifyAdmin: async () => ({ id: 'admin' }),
    errorResponse: (error, options) => Response.json({ error: error?.message || 'error', tag: options?.tag }, { status: 500 }),
    cleanSearch: value => value,
    pageRange: () => ({}),
    readSettings: async () => ({}),
    isMissingRpc: () => false,
    isMissingRelation: () => false,
    parseStockQuantity,
    revalidateCatalog: () => {},
    recordAdminAction: async () => {},
    canAccessInternalProductNames: async () => true,
    filterFabricCatalog: typesLib.filterFabricCatalog,
    fabricTypeChangeError: typesLib.fabricTypeChangeError,
    readAdminFabricTypes: async () => [
      { value: 'Chiffon', slug: 'chiffon', nameEn: 'Chiffon', nameZh: '雪纺', position: 10, isActive: true },
    ],
    ...fabricBindings,
    Response,
  }
  const source = read('admin/api/products.js').replace(/^import .*$/gm, '').replace(/^export /gm, '')
  const POST = new Function(...Object.keys(bindings), `${source};return POST`)(...Object.values(bindings))
  return { POST, calls }
}
const request = body => ({ json: async () => body })
const baseProduct = (overrides = {}) => ({
  name: 'Silk Ribbon', slug: 'silk-ribbon', description: '', collection: 'fine-silk-ribbons',
  is_active: true, is_featured: false, sort_order: 0, images: [], attribute_config: [], specifications: [],
  ...overrides,
})

test('admin save validation rejects active non-sellable products while allowing catalogue-only fabric listings', async () => {
  for (const skus of [[], [sku({ is_active: false })], [sku({ price_gbp: '0' })]]) {
    const { POST, calls } = api()
    const response = await POST(request({
      action: 'create', product: baseProduct(),
      skus: skus.map(row => {
        const { id: _id, ...rest } = row
        return { ...rest, stock_qty: 1 }
      }),
      deletedSkuIds: [],
    }))
    assert.equal(response.status, 400)
    assert.match((await response.json()).error, /至少需要一个启用且价格大于 0 的规格/)
    assert.equal(calls.length, 0)
  }

  const catalogueProduct = baseProduct({
    name: '19 Momme Silk Chiffon', slug: '19-momme-silk-chiffon', collection: FABRIC_COLLECTION,
    attribute_config: [{ name: 'Colour', options: ['Oyster'] }],
    specifications: [
      { key: 'Fabric type', value: 'Chiffon' },
      { key: 'Weight', value: '19 momme' },
      { key: 'Width', value: '114 cm' },
      { key: 'Catalogue only', value: 'Yes' },
    ],
  })
  const catalogue = api()
  const catalogueResponse = await catalogue.POST(request({
    action: 'create', product: catalogueProduct,
    skus: [{ attributes: { Colour: 'Oyster' }, colour: 'Oyster', price_gbp: '0', stock_qty: 0, is_active: true }],
    deletedSkuIds: [],
  }))
  assert.equal(catalogueResponse.status, 200)
  assert.equal(catalogue.calls.length, 1)

  const emptyCatalogue = api()
  const emptyCatalogueResponse = await emptyCatalogue.POST(request({
    action: 'create', product: { ...catalogueProduct, attribute_config: [] },
    skus: [], deletedSkuIds: [],
  }))
  assert.equal(emptyCatalogueResponse.status, 400)
  assert.ok((await emptyCatalogueResponse.json()).fields.some(field => field.includes('目录色号')))
  assert.equal(emptyCatalogue.calls.length, 0)
})
