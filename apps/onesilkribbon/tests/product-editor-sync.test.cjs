const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const source = fs.readFileSync(path.join(__dirname, '../admin/pages/products/product-editor-helpers.js'), 'utf8')
  .replace(/^export /gm, '')
const helpers = new Function(`${source};return {
  loadAttributeConfig, renameSkuAttribute, renameSkuOption,
  removeSkuAttribute, removeSkuOption, commitSkuOption, buildProductPayload,
  normalizeSpecifications, initialSpecifications, unpricedSkus
}`)()

const sku = (attributes, extra = {}) => ({
  id: extra.id, attributes, colour: 'Blue', price_gbp: '10.00', stock_qty: 1, ...extra,
})

test('loading options records the saved names and values used by each SKU', () => {
  const [config] = helpers.loadAttributeConfig([{
    name: 'Colour',
    options: [{ value: 'Blue', image: '/blue.jpg' }, 'Red'],
  }])
  assert.equal(config._originalName, 'Colour')
  assert.equal(config.options[0]._originalValue, 'Blue')
  assert.equal(config.options[1]._originalValue, 'Red')
  assert.equal(config.options[1].image, '')
})

test('renaming an option renames every SKU attribute key', () => {
  const skus = [sku({ Colour: 'Blue', Width: '90mm' }), sku({ Colour: 'Red', Width: '90mm' })]
  const next = helpers.renameSkuAttribute(skus, 'Colour', '颜色')
  assert.deepEqual(next.map(row => row.attributes), [
    { 颜色: 'Blue', Width: '90mm' },
    { 颜色: 'Red', Width: '90mm' },
  ])
  assert.equal(skus[0].attributes.Colour, 'Blue')
})

test('renaming onto an existing attribute leaves the SKU untouched for validation', () => {
  const skus = [sku({ Colour: 'Blue', Width: '90mm' })]
  assert.deepEqual(helpers.renameSkuAttribute(skus, 'Colour', 'Width')[0].attributes, {
    Colour: 'Blue', Width: '90mm',
  })
})

test('renaming an option value updates matching SKUs and the fabric shade', () => {
  const skus = [sku({ Colour: 'Blue' }), sku({ Colour: 'Red' })]
  const next = helpers.renameSkuOption(skus, 'Colour', 'Blue', 'Navy', { colour: true })
  assert.deepEqual(next[0].attributes, { Colour: 'Navy' })
  assert.equal(next[0].colour, 'Navy')
  assert.equal(next[0]._shadeEdited, true)
  assert.deepEqual(next[1], skus[1])
})

test('deleting an option removes its key; deleting a value removes those SKUs', () => {
  const skus = [sku({ Colour: 'Blue' }, { id: 'a' }), sku({ Colour: 'Red' }, { id: 'b' })]
  assert.deepEqual(helpers.removeSkuAttribute(skus, 'Colour').map(row => row.attributes), [{}, {}])

  const result = helpers.removeSkuOption(skus, 'Colour', 'Blue')
  assert.deepEqual(result.removedIds, ['a'])
  assert.deepEqual(result.next.map(row => row.id), ['b'])
})

test('a value typed into a SKU row becomes a selectable option', () => {
  const config = [{ name: 'Colour', options: [{ value: 'Blue', image: '/blue.jpg' }] }]
  const rows = [sku({ Colour: 'Blue' }, { id: 'a' }), sku({ Colour: 'Red' }, { id: 'b' })]
  const appended = helpers.commitSkuOption(config, rows, {
    rowIndex: 1, name: 'Colour', value: 'Red', previous: 'Blue',
  })
  assert.deepEqual(appended[0].options.map(option => option.value), ['Blue', 'Red'])
  assert.equal(appended[0].options[1]._originalValue, 'Red')
})

test('renaming the last SKU using an option renames the option and keeps its image', () => {
  const config = [{
    name: 'Colour',
    options: [
      { value: 'Blue', image: '/blue.jpg', _originalValue: 'Blue' },
      { value: 'Red', image: '/red.jpg', _originalValue: 'Red' },
    ],
  }]
  const rows = [sku({ Colour: 'Blue' }, { id: 'a' }), sku({ Colour: 'Red' }, { id: 'b' })]
  const next = helpers.commitSkuOption(config, rows, {
    rowIndex: 1, name: 'Colour', value: 'Crimson', previous: 'Red',
  })
  assert.deepEqual(next[0].options.map(option => option.value), ['Blue', 'Crimson'])
  assert.equal(next[0].options[1].image, '/red.jpg')
  assert.equal(next[0].options[1]._originalValue, 'Crimson')
})

test('an existing option value is not duplicated', () => {
  const config = [{ name: 'Colour', options: [{ value: 'Blue' }, { value: 'Red' }] }]
  const rows = [sku({ Colour: 'Blue' })]
  assert.equal(helpers.commitSkuOption(config, rows, {
    rowIndex: 0, name: 'Colour', value: 'Red', previous: 'Blue',
  }), config)
})

test('a fabric colour typed without an option creates one', () => {
  const next = helpers.commitSkuOption([], [sku({ Colour: 'Natural' })], {
    rowIndex: 0, name: 'Colour', value: 'Natural', previous: '', shade: true,
  })
  assert.deepEqual(next, [{ name: 'Colour', options: [{ value: 'Natural', image: '', _originalValue: 'Natural' }] }])
})

test('blank prices block saving while zero prices only need confirmation', () => {
  const rows = [
    { is_active: true, price_gbp: '' },
    { is_active: true, price_gbp: '0' },
    { is_active: true, price_gbp: '12.50' },
    { is_active: false, price_gbp: '' },
  ]
  const { blank, zero } = helpers.unpricedSkus(rows)
  assert.deepEqual(blank, [rows[0]])
  assert.deepEqual(zero, [rows[1]])
})

test('legacy object and string specifications are normalized without losing entries', () => {
  assert.deepEqual(helpers.normalizeSpecifications({ Material: 'Mulberry Silk', Width: '114 cm' }), [
    { key: 'Material', value: 'Mulberry Silk' },
    { key: 'Width', value: '114 cm' },
  ])
  assert.deepEqual(helpers.normalizeSpecifications(['Material: Silk', 'Hand wash']), [
    { key: 'Material', value: 'Silk' },
    { key: 'Hand wash', value: '' },
  ])
  assert.deepEqual(helpers.normalizeSpecifications('{"Material":"Silk"}'), [{ key: 'Material', value: 'Silk' }])
  assert.deepEqual(helpers.normalizeSpecifications(null), [])
  assert.deepEqual(helpers.initialSpecifications({ specifications: { Material: 'Silk' } }, false), [
    { key: 'Material', value: 'Silk' },
  ])
  assert.deepEqual(helpers.initialSpecifications({ specifications: {} }, false), [{ key: '', value: '' }])
})

test('a payload built from legacy object specifications stays an array', () => {
  const payload = helpers.buildProductPayload({
    isNew: false,
    product: { id: 'prod-1', updated_at: '2026-12-14T10:00:00+00:00' },
    form: { name: 'Silk', slug: 'silk', description: '', collection: 'ribbons', active: true, featured: false, sort_order: 0 },
    images: [],
    attrConfig: [],
    specifications: { Material: 'Silk', Width: '114 cm' },
    skus: [],
    deletedSkuIds: [],
  })
  assert.deepEqual(payload.product.specifications, [
    { key: 'Material', value: 'Silk' },
    { key: 'Width', value: '114 cm' },
  ])
  assert.equal(payload.product.loaded_updated_at, '2026-12-14T10:00:00+00:00')
})

test('the saved payload drops editor-only original values', () => {
  const attrConfig = helpers.loadAttributeConfig([{
    name: 'Colour',
    options: [{ value: 'Blue', image: '/blue.jpg' }],
  }])
  attrConfig[0].name = 'Color'
  const payload = helpers.buildProductPayload({
    isNew: false,
    product: { id: 'prod-1' },
    form: { name: 'Silk', slug: 'silk', description: '', collection: 'ribbons', active: true, featured: false, sort_order: 0 },
    images: [],
    attrConfig,
    specifications: [],
    skus: [],
    deletedSkuIds: [],
  })
  assert.deepEqual(payload.product.attribute_config, [
    { name: 'Color', options: [{ value: 'Blue', image: '/blue.jpg' }] },
  ])
})
