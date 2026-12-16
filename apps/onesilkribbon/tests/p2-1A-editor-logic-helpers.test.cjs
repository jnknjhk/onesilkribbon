const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const source = fs.readFileSync(
  path.resolve(__dirname, '../admin/pages/products/product-editor-helpers.js'),
  'utf8'
).replace(/^export /gm, '')
const helpers = new Function(`${source};return {
  skuColourValue, normalizeSkuAttributes, parseDimensionValue, widthMmValue, lengthMValue,
  nextNameSlug, isValidProductSlug, optionConfigError, duplicateSkuRowError,
  fabricShadeError, describeSaveError, saveFailureRecovery, attributeKey,
  buildCombos, buildSkuRows, buildProductPayload
}`)()

const form = (overrides = {}) => ({
  name: 'Silk Ribbon', slug: 'silk-ribbon', description: '', collection: 'fine-silk-ribbons',
  active: true, featured: false, sort_order: 0, ...overrides,
})

const payloadFor = ({ attrConfig, skus, form: formOverrides = {} }) => helpers.buildProductPayload({
  isNew: false, product: { id: 'prod-1' }, form: form({ ...formOverrides }), images: [],
  attrConfig, specifications: [], skus, deletedSkuIds: [],
})

test('fabric shade validation checks every active SKU, not only rows edited this session', () => {
  const config = [{ name: 'Colour', options: [{ value: 'Red' }, { value: 'Blue' }] }]
  assert.equal(helpers.fabricShadeError([
    { is_active: true, colour: 'Red', attributes: { Colour: 'Red' } },
    { is_active: true, colour: 'Blue', attributes: { Colour: 'Blue' } },
  ], config), '')
  assert.match(helpers.fabricShadeError([
    { is_active: true, colour: 'Red', attributes: { Colour: 'Red' } },
    { is_active: true, colour: 'Red', attributes: { Colour: 'Red' } },
  ], config), /不同的色号/)
  assert.match(helpers.fabricShadeError([
    { is_active: true, colour: '默认', attributes: { Colour: '' } },
  ], config), /不同的色号/)
  assert.equal(helpers.fabricShadeError([
    { is_active: true, colour: 'Red', attributes: { Colour: 'Red' } },
    { is_active: false, colour: 'Red', attributes: { Colour: 'Red' } },
  ], config), '')
  assert.equal(helpers.fabricShadeError([
    { is_active: true, colour: '', attributes: { color: 'Ivory' } },
  ], [{ name: 'color', options: [{ value: 'Ivory' }] }]), '')
})

test('dimension columns accept only strict mm/m values and ignore inch or yard options', () => {
  assert.equal(helpers.parseDimensionValue('90mm', 'mm'), 90)
  assert.equal(helpers.parseDimensionValue('90 mm', 'mm'), 90)
  assert.equal(helpers.parseDimensionValue('10', 'mm'), 10)
  assert.equal(helpers.parseDimensionValue('0.5"', 'mm'), null)
  assert.equal(helpers.parseDimensionValue('1 Yard', 'm'), null)
  assert.equal(helpers.parseDimensionValue('10m', 'm'), 10)
  assert.equal(helpers.parseDimensionValue('135 cm', 'mm'), null)
  assert.equal(helpers.parseDimensionValue('7.5mm', 'mm'), null)
  assert.equal(helpers.widthMmValue({ Width: '0.5"' }, 12), null)
  assert.equal(helpers.widthMmValue({}, 90), 90)
  assert.equal(helpers.widthMmValue({ 宽度: '20' }, 90), 20)
  assert.equal(helpers.lengthMValue({ Length: '1 Yard' }, 5), null)
  assert.equal(helpers.lengthMValue({}, 3), 3)

  const payload = payloadFor({
    attrConfig: [
      { name: 'Colour', options: [{ value: 'Red' }] },
      { name: 'Width', options: [{ value: '0.5"' }] },
      { name: 'Length', options: [{ value: '1 Yard' }] },
    ],
    skus: [{
      id: 'sku-1', _loaded_stock_qty: 2,
      attributes: { Colour: 'Red', Width: '0.5"', Length: '1 Yard' },
      price_gbp: '5.00', stock_qty: 2, is_active: true, images: [],
    }],
  })
  assert.equal(payload.skus[0].width_mm, null)
  assert.equal(payload.skus[0].length_m, null)
  assert.equal(payload.skus[0].colour, 'Red')
})

test('configured colour attribute wins over stale aliases and handles lowercase names', () => {
  const dual = payloadFor({
    attrConfig: [{ name: 'Colour', options: [{ value: 'Ivory' }] }],
    skus: [{
      id: 'sku-1', _loaded_stock_qty: 1, colour: 'Old',
      attributes: { 颜色: 'Old', Colour: 'Ivory' }, price_gbp: '5.00', stock_qty: 1, is_active: true,
    }],
  })
  assert.equal(dual.skus[0].colour, 'Ivory')
  assert.deepEqual(dual.skus[0].attributes, { Colour: 'Ivory' })

  const lowercase = payloadFor({
    attrConfig: [{ name: 'color', options: [{ value: 'Ivory' }] }],
    skus: [{
      id: 'sku-1', _loaded_stock_qty: 1,
      attributes: { color: 'Ivory' }, price_gbp: '5.00', stock_qty: 1, is_active: true,
    }],
  })
  assert.equal(lowercase.skus[0].colour, 'Ivory')
  assert.deepEqual(lowercase.skus[0].attributes, { color: 'Ivory' })

  const aliased = payloadFor({
    attrConfig: [{ name: 'Colour', options: [{ value: 'Ivory' }] }],
    skus: [{
      id: 'sku-1', _loaded_stock_qty: 1,
      attributes: { ' 颜色 ': 'Ivory' }, price_gbp: '5.00', stock_qty: 1, is_active: true,
    }],
  })
  assert.equal(aliased.skus[0].colour, 'Ivory')
  assert.deepEqual(aliased.skus[0].attributes, { Colour: 'Ivory' })
})

test('untrimmed option names and SKU attribute keys are normalized together', () => {
  const combos = helpers.buildCombos([{ name: ' Colour ', options: [{ value: ' Red ' }] }])
  assert.deepEqual(combos, [{ Colour: 'Red' }])

  const payload = payloadFor({
    attrConfig: [{ name: ' Colour ', options: [{ value: ' Red ' }] }],
    skus: [{
      id: 'sku-1', _loaded_stock_qty: 1,
      attributes: { ' Colour ': 'Red' }, price_gbp: '5.00', stock_qty: 1, is_active: true,
    }],
  })
  assert.deepEqual(payload.product.attribute_config, [{ name: 'Colour', options: [{ value: 'Red', image: '' }] }])
  assert.deepEqual(payload.skus[0].attributes, { Colour: 'Red' })
})

test('regenerating SKUs inherits price/stock on a unique one-attribute rename and reuses archived rows', () => {
  const old = {
    id: 'sku-1', attributes: { Colour: 'Blue' }, colour: 'Blue',
    price_gbp: '12.50', stock_qty: 7, images: ['x.jpg'], colour_hex: '#112233',
    is_active: false, _loaded_stock_qty: 7,
  }
  const renamed = helpers.buildSkuRows([old], [{ Colour: 'Navy' }])
  assert.equal(renamed.next.length, 1)
  assert.equal(renamed.next[0].id, undefined)
  assert.equal(renamed.next[0].attributes.Colour, 'Navy')
  assert.equal(renamed.next[0].price_gbp, '12.50')
  assert.equal(renamed.next[0].stock_qty, 7)
  assert.deepEqual(renamed.next[0].images, ['x.jpg'])
  assert.notEqual(renamed.next[0].images, old.images)
  assert.equal(renamed.next[0].colour_hex, '#112233')
  assert.equal(renamed.next[0].is_active, false)
  assert.equal(renamed.next[0].colour, 'Navy')
  assert.deepEqual(renamed.removedIds, ['sku-1'])

  const added = helpers.buildSkuRows(
    [{ id: 'sku-2', attributes: { Colour: 'Red' }, price_gbp: '5.00', stock_qty: 3 }],
    [{ Colour: 'Red', Width: '10' }],
  )
  assert.equal(added.next[0].price_gbp, '5.00')
  assert.equal(added.next[0].stock_qty, 3)
  assert.equal(added.next[0].id, undefined)

  const ambiguous = helpers.buildSkuRows(
    [
      { id: 'a', attributes: { Colour: 'Red' }, price_gbp: '5.00' },
      { id: 'b', attributes: { Colour: 'Blue' }, price_gbp: '6.00' },
    ],
    [{ Colour: 'Crimson' }, { Colour: 'Navy' }],
  )
  assert.deepEqual(ambiguous.next.map(row => row.price_gbp), ['', ''])

  const archived = {
    id: 'sku-9', attributes: { Colour: 'Blue' }, price_gbp: '8.00', stock_qty: 4, _loaded_stock_qty: 4,
  }
  const readded = helpers.buildSkuRows(
    [{ id: 'sku-1', attributes: { Colour: 'Red' }, price_gbp: '5.00' }],
    [{ Colour: 'Red' }, { Colour: 'Blue' }],
    [archived],
  )
  assert.equal(readded.next[1], archived)
  assert.deepEqual(readded.removedIds, [])
})

test('option config validation rejects unnamed, duplicated and image-only rows instead of dropping them', () => {
  assert.equal(helpers.optionConfigError([{ name: '', options: [{ value: '', image: '' }] }]), '')
  assert.match(helpers.optionConfigError([{ name: ' ', options: [{ value: 'Red' }] }]), /第 1 个选项.*选项名称/)
  assert.match(helpers.optionConfigError([{ name: 'Colour', options: [{ value: 'Red' }, { value: 'Red' }] }]), /重复的选项值：Red/)
  assert.match(helpers.optionConfigError([{ name: 'Colour', options: [{ value: '', image: '/a.jpg' }] }]), /有图片缺少选项值/)
  assert.match(helpers.optionConfigError([{ name: 'Size', options: [{ value: ' ', image: '' }] }]), /还没有选项值/)
  assert.match(helpers.optionConfigError([
    { name: 'Colour', options: [{ value: 'Red' }] },
    { name: 'Colour', options: [{ value: 'Blue' }] },
  ]), /选项名称重复：Colour/)
  assert.equal(helpers.optionConfigError([
    { name: 'Colour', options: [{ value: 'Red', image: '/r.jpg' }, { value: '', image: '' }] },
  ]), '')
})

test('duplicate SKU rows mirror server rules: complete configured combinations only', () => {
  const config = [
    { name: 'Colour', options: [{ value: 'Red' }, { value: 'Blue' }] },
    { name: 'Width', options: [{ value: '10' }] },
  ]
  assert.equal(helpers.duplicateSkuRowError([{ attributes: {} }, { attributes: {} }], config), null)
  const duplicate = helpers.duplicateSkuRowError([
    { attributes: { Colour: 'Red', Width: '10' } },
    { attributes: { Width: '10', Colour: 'Red' }, is_active: false },
  ], config)
  assert.equal(duplicate.index, 1)
  assert.equal(duplicate.firstIndex, 0)
  assert.equal(duplicate.message, '第 2 行与第 1 行规格相同')
  assert.equal(helpers.duplicateSkuRowError([{ attributes: { Colour: 'Red', Width: '10' } }, { attributes: { Colour: 'Blue', Width: '10' } }], config), null)

  // Empty attribute_config (legacy) and incomplete rows (e.g. inactive drafts)
  // are accepted by the API, so the client must not block them either.
  assert.equal(helpers.duplicateSkuRowError([
    { attributes: { Colour: 'Red' } }, { attributes: { Colour: 'Red' } },
  ], []), null)
  assert.equal(helpers.duplicateSkuRowError([
    { attributes: { Colour: 'Red' }, is_active: false },
    { attributes: { Colour: 'Red' }, is_active: false },
  ], config), null)
  assert.equal(helpers.duplicateSkuRowError([
    { attributes: { Colour: 'Red', Width: '10' } },
    { attributes: { Colour: 'Red', Width: '' }, is_active: false },
  ], config), null)
  assert.equal(helpers.duplicateSkuRowError([
    { attributes: { Colour: 'Red', Width: '99' } },
    { attributes: { Colour: 'Red', Width: '99' } },
  ], config), null)
})

test('slug validation and auto-generation protect manual or non-Latin product names', () => {
  assert.equal(helpers.isValidProductSlug('mulberry-silk-ribbon'), true)
  for (const bad of ['', 'Mulberry', 'silk ribbon', 'silk/ribbon', '-silk', 'silk--ribbon', '丝带', 'new', 'a'.repeat(81)]) {
    assert.equal(helpers.isValidProductSlug(bad), false, bad)
  }
  assert.equal(helpers.nextNameSlug('', 'Mulberry Silk Ribbon', { isNew: true }), 'mulberry-silk-ribbon')
  assert.equal(helpers.nextNameSlug('my-custom', 'New Name', { isNew: true, slugTouched: true }), 'my-custom')
  assert.equal(helpers.nextNameSlug('kept-slug', '中文名称', { isNew: true }), 'kept-slug')
  assert.equal(helpers.nextNameSlug('existing', 'New Name', { isNew: false }), 'existing')
})

test('save errors map server fields to an editor section and include field details', () => {
  const specs = Object.assign(new Error('规格参数 specifications 必须是数组'), {
    status: 400, data: { fields: ['规格参数 specifications'] },
  })
  const specInfo = helpers.describeSaveError(specs)
  assert.equal(specInfo.section, 'specifications')
  assert.match(specInfo.message, /^保存失败：规格参数 specifications/)

  const options = Object.assign(new Error('选项名称重复：Size'), {
    status: 400, data: { fields: ['规格选项'] },
  })
  const optionInfo = helpers.describeSaveError(options)
  assert.equal(optionInfo.section, 'options')
  assert.match(optionInfo.message, /（规格选项）$/)

  const sku = Object.assign(new Error('规格价格或库存无效；库存请填写 0 或正整数'), {
    status: 400, data: { fields: ['SKU 每米价/库存'] },
  })
  const skuInfo = helpers.describeSaveError(sku)
  assert.equal(skuInfo.section, 'variants')
  assert.match(skuInfo.message, /SKU 每米价\/库存/)

  assert.equal(helpers.describeSaveError(new Error('这个商品网址已经被另一个商品用了')).section, 'slug')
  assert.equal(helpers.describeSaveError(new Error('保存失败')).section, 'variants')
})

test('ambiguous save failures keep edits mounted for idempotent retry while validation errors do not reload', () => {
  const rejected = Object.assign(new Error('规格价格或库存无效'), { status: 400 })
  assert.deepEqual(helpers.saveFailureRecovery(rejected, { isNew: false }), {
    ambiguous: false, reload: false, message: '保存失败：规格价格或库存无效',
  })
  const network = new TypeError('Failed to fetch')
  const existing = helpers.saveFailureRecovery(network, { isNew: false })
  assert.equal(existing.ambiguous, true)
  assert.equal(existing.reload, false)
  assert.match(existing.message, /修改仍保留/)
  assert.match(existing.message, /同一个保存请求编号/)
  const creating = helpers.saveFailureRecovery(network, { isNew: true })
  assert.equal(creating.ambiguous, true)
  assert.equal(creating.reload, false)
  assert.match(creating.message, /不会重复创建/)
})
