const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const { storefrontCopy } = require('../lib/storefront-copy.js')

const fabricSource = read('lib/fabric.js').replace(/^import .*$/gm, '').replace(/^export /gm, '')
const fabric = new Function('storefrontCopy', `${fabricSource};return {
  FABRIC_COLLECTION, fabricPublishErrors, fabricColourNameMissing, fabricView,
  fabricColourLabels, normalizeColourName, colourSearchTerms, fabricColourSearchTerms
}`)(storefrontCopy)

const helpersSource = read('admin/pages/products/product-editor-helpers.js').replace(/^export /gm, '')
const helpers = new Function(`${helpersSource};return { fabricShadeError, skuColourValue }`)()

const { presentation } = require('../admin/pages/products/product-presentation.js')

const types = [{ value: 'Chiffon', slug: 'chiffon', nameEn: 'Chiffon', nameZh: '雪纺', isActive: true }]
const product = {
  id: 'fabric-validation',
  collection: 'silk-fabric',
  name: '19 Momme Silk Chiffon',
  slug: '19-momme-silk-chiffon',
  images: ['/cover.jpg'],
  specifications: [
    { key: 'Fabric type', value: 'Chiffon' },
    { key: 'Weight', value: '19 momme' },
    { key: 'Width', value: '114 cm' },
    { key: 'Max continuous cut', value: '5 m' },
  ],
  attribute_config: [{ name: 'Colour', options: [{ value: 'Pearl White', image: '/white.jpg' }] }],
}
const sku = (id, colour, extra = {}) => ({
  id, colour, attributes: { Colour: colour }, price_gbp: '20.00', stock_qty: 5,
  colour_hex: '#EFE7D9', images: [], is_active: true, ...extra,
})

test('fabric publish validation requires an explicit colour on every active SKU', () => {
  const errors = fabric.fabricPublishErrors(product, [
    sku('good', 'Pearl White'),
    sku('blank', ''),
  ], types)
  assert.ok(errors.some(error => /色号|名称/.test(error) && /启用/.test(error)))
  assert.ok(errors.some(error => error.includes('色号')))

  assert.deepEqual(fabric.fabricPublishErrors(product, [
    sku('good', 'Pearl White'),
    sku('inactive-blank', '', { is_active: false }),
  ], types), [])
})

test('fabric publish validation rejects duplicate colours after NFKC and whitespace normalisation', () => {
  const errors = fabric.fabricPublishErrors(product, [
    sku('a', 'Pearl  White'),
    sku('b', 'Ｐｅａｒｌ　Ｗｈｉｔｅ'),
  ], types)
  assert.ok(errors.some(error => error.includes('颜色重复')))
  assert.ok(errors.some(error => error.includes('Ｐｅａｒｌ')))
})

test('unmapped supplier Chinese colours block publishing without leaking the raw name', () => {
  const errors = fabric.fabricPublishErrors(product, [
    sku('mapped', '孔雀蓝'),
    sku('unmapped', '未映射新色'),
  ], types)
  assert.ok(errors.some(error => error.includes('颜色英文名缺失')))
  assert.ok(!errors.some(error => error.includes('未映射新色')))
})

test('editor fabric shade validation uses the same storefront normalisation', () => {
  const config = [{ name: 'Colour', options: [{ value: 'Pearl White' }] }]
  assert.equal(helpers.fabricShadeError([
    sku('a', 'Pearl White'),
    sku('b', 'Oyster'),
  ], config), '')
  assert.match(helpers.fabricShadeError([
    sku('a', 'Pearl  White'),
    sku('b', 'Pearl White'),
  ], config), /不同的色号/)
  assert.match(helpers.fabricShadeError([
    sku('a', 'Ｐｅａｒｌ　Ｗｈｉｔｅ'),
    sku('b', 'pearl white'),
  ], config), /不同的色号/)
  assert.match(helpers.fabricShadeError([sku('blank', '')], config), /不同的色号/)
  assert.equal(helpers.fabricShadeError([
    sku('a', 'Pearl White'),
    sku('b', 'Pearl White', { is_active: false }),
  ], config), '')
})

test('presentation warns about missing, duplicate and unmapped fabric colours', () => {
  const missingEnglish = presentation(product, [sku('unmapped', '未映射新色')], types)
  assert.ok(missingEnglish.issues.includes('颜色英文名缺失'))
  assert.deepEqual(missingEnglish.previews.map(preview => preview.label), ['Unnamed colour'])

  const blankShade = presentation(product, [sku('blank', '')], types)
  assert.ok(blankShade.issues.includes('缺少色号'))

  const duplicates = presentation(product, [
    sku('a', '珍珠白', { colour_hex: '#FF0000' }),
    sku('b', ' 珍珠白 ', { colour_hex: '#FF0000' }),
  ], types)
  assert.ok(duplicates.issues.includes('颜色名称重复'))
})

test('fabric exports a shared storefront normaliser and colour search expansion', () => {
  assert.equal(fabric.normalizeColourName('  Pearl\t\tWhite  '), 'pearl white')
  assert.equal(fabric.normalizeColourName('Ｐｅａｒｌ　Ｗｈｉｔｅ'), 'pearl white')

  const peacock = fabric.colourSearchTerms('Peacock Blue')
  assert.ok(peacock.includes('孔雀蓝'))
  assert.ok(peacock.includes('Peacock Blue'))
  assert.ok(fabric.colourSearchTerms('Shade 1').includes('1#'))
  assert.ok(fabric.colourSearchTerms('37#').includes('37#'))
  assert.deepEqual(fabric.colourSearchTerms('  '), [])
})

test('shared normaliser is wired into the SKU table, presentation and editor validation', () => {
  const table = read('admin/pages/products/ProductSkuTable.jsx')
  assert.match(table, /import \{[^}]*normalizeColourName[^}]*\} from '@\/lib\/fabric'/)
  assert.match(table, /export const normalizeFabricColourName = normalizeColourName/)
  assert.doesNotMatch(table, /function normalizeFabricColourName/)
  assert.doesNotMatch(table, /normalize\('NFKC'\)\.toLowerCase\(\)===/)

  const presentationSource = read('admin/pages/products/product-presentation.js')
  assert.match(presentationSource, /import \{[\s\S]*normalizeColourName[\s\S]*\} from '\.\.\/\.\.\/\.\.\/lib\/fabric\.js'/)
  assert.match(presentationSource, /const key = name => normalizeColourName\(name\)/)
  assert.doesNotMatch(presentationSource, /const key = name => clean\(name\)\.normalize\('NFKC'\)/)

  const editor = read('admin/pages/products/ProductEditor.jsx')
  assert.match(editor, /fabricColourNameMissing\(skuColourValue\(sku, attrConfig\)\)/)
  assert.match(editor, /颜色英文名缺失/)
  assert.match(editor, /fabricShadeError\(skus, attrConfig\)/)
  assert.doesNotMatch(editor, /const altered = skus\.filter\(k=>k\.is_active!==false && k\._shadeEdited\)/)
})
