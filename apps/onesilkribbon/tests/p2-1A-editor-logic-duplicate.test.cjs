const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const source = fs.readFileSync(
  path.resolve(__dirname, '../admin/pages/products/product-duplicate.js'),
  'utf8'
).replace(/^import .*$/gm, '').replace(/^export /gm, '')
const load = api => new Function('api', `${source};return { duplicateProduct, buildDuplicateBody, copySuffix }`)(api)

const product = {
  id: 'prod-1', name: 'Silk Ribbon', slug: 'silk-ribbon', description: 'Soft',
  care_instructions: 'Hand wash cold', collection: 'fine-silk-ribbons', sort_order: 2,
  images: ['a.jpg'], attribute_config: [{ name: 'Colour', options: [{ value: 'Red', image: 'r.jpg' }] }],
  specifications: [{ key: 'Material', value: 'Silk' }], internal_name: '真丝缎',
}
const skus = [{
  id: 'sku-1', product_id: 'prod-1', sku_code: 'silk-ribbon-red',
  attributes: { Colour: 'Red', Width: '0.5"', Length: '1 Yard' },
  colour: 'Red', colour_hex: '#FF0000', width_mm: null, length_m: null,
  price_gbp: '12.50', stock_qty: 3, is_active: true, images: ['r.jpg'],
  _loaded_stock_qty: 3, created_at: '2026-01-01T00:00:00Z',
}]

test('copy suffix is long and random instead of four millisecond digits', () => {
  const { buildDuplicateBody, copySuffix } = load(async () => ({}))
  assert.equal(copySuffix({ randomUUID: () => '12345678-abcd-4000-8000-000000000000' }), '12345678')
  const first = buildDuplicateBody(product, skus)
  const second = buildDuplicateBody(product, skus)
  assert.match(first.product.slug, /^silk-ribbon-copy-[a-z0-9]{8,10}$/)
  assert.match(second.product.slug, /^silk-ribbon-copy-[a-z0-9]{8,10}$/)
  assert.notEqual(first.product.slug, second.product.slug)
  const explicit = buildDuplicateBody(product, skus, 'abcd1234')
  assert.equal(explicit.product.slug, 'silk-ribbon-copy-abcd1234')
})

test('duplicate payload copies care instructions and SKU fields without ids or baselines', () => {
  const { buildDuplicateBody } = load(async () => ({}))
  const body = buildDuplicateBody(product, skus, 'abcd1234')
  assert.equal(body.action, 'create')
  assert.equal(body.product.id, undefined)
  assert.equal(body.product.name, 'Silk Ribbon (Copy)')
  assert.equal(body.product.slug, 'silk-ribbon-copy-abcd1234')
  assert.equal(body.product.description, 'Soft')
  assert.equal(body.product.care_instructions, 'Hand wash cold')
  assert.equal(body.product.collection, 'fine-silk-ribbons')
  assert.equal(body.product.is_active, false)
  assert.deepEqual(body.product.images, ['a.jpg'])
  assert.deepEqual(body.product.attribute_config, product.attribute_config)
  assert.deepEqual(body.product.specifications, product.specifications)
  assert.deepEqual(body.skus, [{
    attributes: skus[0].attributes,
    colour: 'Red', colour_hex: '#FF0000', width_mm: null, length_m: null,
    price_gbp: '12.50', stock_qty: 3, is_active: true, images: ['r.jpg'],
  }])
  assert.equal(body.skus[0].id, undefined)
  assert.equal(body.skus[0]._loaded_stock_qty, undefined)
  assert.equal(buildDuplicateBody({ ...product, care_instructions: undefined }, skus, 'abcd1234').product.care_instructions, null)
})

test('duplicate retries once with a fresh slug after a URL conflict and copies internal name', async () => {
  let postCount = 0
  const calls = []
  const api = async (url, options = {}) => {
    calls.push({ url, options })
    if (!options.method && url.startsWith('/api/admin/products?id=')) return { product, skus }
    if (options.method === 'POST' && options.body?.action === 'create') {
      postCount++
      if (postCount === 1) {
        throw Object.assign(new Error('这个商品网址已经被另一个商品用了，请换一个'), { status: 409 })
      }
      return { id: 'copy-id' }
    }
    if (options.method === 'PATCH') return { internal_name: options.body.internal_name }
    throw new Error('unexpected API call')
  }
  const id = await load(api).duplicateProduct('prod-1')
  assert.equal(id, 'copy-id')
  assert.equal(postCount, 2)
  const posts = calls.filter(call => call.options.method === 'POST')
  assert.notEqual(posts[0].options.body.product.slug, posts[1].options.body.product.slug)
  assert.equal(posts[0].options.body.product.care_instructions, 'Hand wash cold')
  const patch = calls.find(call => call.options.method === 'PATCH')
  assert.deepEqual(patch.options.body, { id: 'copy-id', internal_name: '真丝缎' })
})

test('a non-slug 409 is not retried and a product without an internal name skips PATCH', async () => {
  let postCount = 0
  const api = async (url, options = {}) => {
    if (!options.method) return { product: { ...product, internal_name: '' }, skus }
    if (options.method === 'POST') {
      postCount++
      throw Object.assign(new Error('商品或 SKU 编码重复，请重试'), { status: 409 })
    }
    throw new Error('unexpected API call')
  }
  await assert.rejects(() => load(api).duplicateProduct('prod-1'), /SKU 编码重复/)
  assert.equal(postCount, 1)

  const patchCalls = []
  const apiNoName = async (url, options = {}) => {
    if (!options.method) return { product: { ...product, internal_name: undefined }, skus }
    if (options.method === 'POST') return { id: 'copy-id' }
    patchCalls.push(options)
    return {}
  }
  assert.equal(await load(apiNoName).duplicateProduct('prod-1'), 'copy-id')
  assert.deepEqual(patchCalls, [])
})
