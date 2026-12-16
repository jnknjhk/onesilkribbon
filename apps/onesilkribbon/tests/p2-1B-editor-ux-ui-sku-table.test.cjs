const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
const source = read('admin/pages/products/ProductSkuTable.jsx')
const helpersSource = source
  .slice(source.indexOf('const PAGE_SIZE = 100'), source.indexOf('const SkuRow = memo('))
  .replace(/^export /gm, '')

const { normalizeColourName } = require('../lib/fabric.js')
const colourField = name => /^(colou?r|颜色)$/i.test(name?.trim())
const fabricSkuColour = sku => {
  const direct = String(sku?.colour ?? '').trim()
  if (direct && !/^(默认|default)$/i.test(direct)) return direct
  for (const key of ['Colour', 'Color', '颜色']) {
    const value = String(sku?.attributes?.[key] ?? '').trim()
    if (value && !/^(默认|default)$/i.test(value)) return value
  }
  return ''
}
const variantImage = (product, sku) => sku.variantImage ?? null
const helpers = new Function(
  'variantImage', 'colourField', 'fabricSkuColour', 'normalizeColourName',
  helpersSource + ';return { normalizeFabricColourName, skuThumbnail, skuRowLabel }'
)(variantImage, colourField, fabricSkuColour, normalizeColourName)

test('fabric SKU thumbnail matches option images with the storefront whitespace normalisation', () => {
  const product = {
    attribute_config: [{
      name: 'Colour',
      options: [
        { value: 'Pearl White', image: '/pearl.jpg' },
        { value: 'Ivory', image: '' },
      ],
    }],
    images: ['/cover.jpg'],
  }
  assert.equal(helpers.normalizeFabricColourName('  Pearl\t\tWhite  '), 'pearl white')
  assert.equal(helpers.normalizeFabricColourName('Ｐｅａｒｌ　Ｗｈｉｔｅ'), 'pearl white')
  assert.equal(helpers.skuThumbnail(product, { colour: 'Pearl  White', attributes: { Colour: 'Pearl  White' } }, true), '/pearl.jpg')
  assert.equal(helpers.skuThumbnail(product, { colour: 'Pearl  White', images: ['/sku.jpg'], attributes: {} }, true), '/sku.jpg')
  assert.equal(helpers.skuThumbnail(product, { colour: 'Unknown', attributes: {} }, true), undefined)
  assert.equal(helpers.skuThumbnail(product, { variantImage: '/variant.jpg', colour: 'Pearl White' }, false), '/variant.jpg')
})

test('row labels include all attribute values without repeating the colour', () => {
  assert.equal(helpers.skuRowLabel({ colour: 'Red', attributes: { Colour: 'Red', Width: '10mm' } }), 'Red / 10mm')
  assert.equal(helpers.skuRowLabel({ colour: '默认', attributes: { Colour: 'Blue' } }), 'Blue')
  assert.equal(helpers.skuRowLabel({ colour: '', attributes: { Width: '90mm' } }), '90mm')
  assert.equal(helpers.skuRowLabel({ colour: '', attributes: {}, sku_code: 'SKU-9' }), 'SKU-9')
  assert.equal(helpers.skuRowLabel({ colour: '', attributes: {} }), '该规格')
})

test('SKU table confirms deletes, paginates large lists and gives each row accessible names', () => {
  assert.match(source, /const PAGE_SIZE = 100/)
  assert.match(source, /memo\(function SkuRow/)
  assert.match(source, /useDeferredValue\(query\)/)
  assert.match(source, /const pageRows = rows\.length > PAGE_SIZE \? rows\.slice/)
  assert.match(source, /<Pager page=\{currentPage\}/)
  assert.match(source, /style=\{\{ maxHeight: 'min\(60dvh, 720px\)'/)

  assert.match(source, /<ConfirmDialog open=\{!!pendingDelete\} title="删除规格" danger/)
  assert.match(source, /没有订单记录的规格会被永久删除；有订单记录的只会停用/)
  assert.match(source, /if \(sku\.id\) setPendingDelete\(sku\)/)
  assert.match(source, /else latest\.current\.onRemove\(i\)/)
  assert.match(source, /const index = latest\.current\.skus\.indexOf\(sku\)/)
  assert.match(source, /aria-label=\{'管理规格图片 ' \+ rowLabel\}/)

  assert.match(source, /aria-label=\{attrLabel \+ ' ' \+ rowLabel\}/)
  assert.match(source, /aria-label=\{\[fabricMode \? '价格 \(£\/米\)' : '价格 \(£\)', rowLabel\]\.join\(' '\)\}/)
  assert.match(source, /aria-label=\{\[fabricMode \? '库存（米）' : '库存', rowLabel\]\.join\(' '\)\}/)
  assert.match(source, /aria-label=\{'删除规格 ' \+ rowLabel\}/)
  assert.match(source, /aria-label=\{'选择色值 ' \+ rowLabel\}/)
  assert.match(source, /aria-label=\{'色值 ' \+ rowLabel\}/)
  assert.doesNotMatch(source, /aria-label="删除 SKU"/)
})

test('fabric thumbnail helper reuses the shared storefront colour normalisation export', () => {
  assert.match(source, /import \{[^}]*normalizeColourName[^}]*\} from '@\/lib\/fabric'/)
  assert.match(source, /export const normalizeFabricColourName = normalizeColourName/)
  assert.match(source, /normalizeFabricColourName/)
  assert.doesNotMatch(source, /normalize\('NFKC'\)\.toLowerCase\(\)===/)
  assert.doesNotMatch(source, /function normalizeFabricColourName/)
})
