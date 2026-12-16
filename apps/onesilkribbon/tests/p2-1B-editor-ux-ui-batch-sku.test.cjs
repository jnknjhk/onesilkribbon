const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { matrixValue } = require('../admin/pages/products/sku-matrix.js')

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
const source = read('admin/pages/products/BatchSkuModal.jsx')
const helpersSource = source
  .slice(source.indexOf('function fieldLabel(field, fabricMode) {'), source.indexOf('export default function BatchSkuModal'))
  .replace(/^export /gm, '')
const { planBatchAdjustment } = new Function('matrixValue', helpersSource + ';return { planBatchAdjustment }')(matrixValue)

const priceSku = (price_gbp, extra = {}) => ({ id: extra.id || 'sku-1', attributes: { Colour: 'Red' }, price_gbp, stock_qty: 5, ...extra })
const stockSku = (stock_qty, extra = {}) => ({ id: extra.id || 'sku-2', attributes: { Colour: 'Blue', Width: '10mm' }, price_gbp: '10', stock_qty, ...extra })
const plan = (skus, targets, options) => planBatchAdjustment({ skus, targets, fabricMode: false, ...options })

test('batch price set rejects three decimals instead of rounding silently', () => {
  const sku = priceSku('10')
  const result = plan([sku], [sku], { field: 'price_gbp', mode: 'set', value: '1.005' })
  assert.match(result.error, /价格最多两位小数/)
  assert.equal(result.nextSkus, undefined)

  const ok = plan([sku], [sku], { field: 'price_gbp', mode: 'set', value: '12.5' })
  assert.equal(ok.error, undefined)
  assert.equal(ok.nextSkus[0].price_gbp, '12.5')
  assert.deepEqual(ok.changes, [{ label: 'Red', before: '10', after: '12.5' }])
})

test('batch multiply never rounds fractional cents and rejects non-positive factors', () => {
  const ninthNine = priceSku('9.99')
  const invalid = plan([ninthNine], [ninthNine], { field: 'price_gbp', mode: 'multiply', value: '1.1' })
  assert.match(invalid.error, /无法精确计算/)

  const ten = priceSku('10')
  assert.equal(plan([ten], [ten], { field: 'price_gbp', mode: 'multiply', value: '1.1' }).nextSkus[0].price_gbp, '11')

  const eight = priceSku('8')
  assert.equal(plan([eight], [eight], { field: 'price_gbp', mode: 'multiply', value: '0.125' }).nextSkus[0].price_gbp, '1')

  for (const value of ['0', '-1.1']) {
    assert.match(plan([ten], [ten], { field: 'price_gbp', mode: 'multiply', value }).error, /倍数必须大于 0/)
  }
})

test('batch add uses exact decimals and reports rows clamped to zero', () => {
  const sku = priceSku('10.1')
  const added = plan([sku], [sku], { field: 'price_gbp', mode: 'add', value: '0.01' })
  assert.equal(added.nextSkus[0].price_gbp, '10.11')
  assert.match(plan([sku], [sku], { field: 'price_gbp', mode: 'add', value: '0.001' }).error, /价格最多两位小数/)

  const stock = stockSku(3)
  const reduced = plan([stock], [stock], { field: 'stock_qty', mode: 'add', value: '-5' })
  assert.equal(reduced.nextSkus[0].stock_qty, '0')
  assert.equal(reduced.clamped, 1)
  assert.match(plan([stock], [stock], { field: 'stock_qty', mode: 'set', value: '1.5' }).error, /整数/)
})

test('fabric stock only accepts 0.1 metre steps and keeps exact tenths', () => {
  const sku = stockSku('1.2')
  assert.match(plan([sku], [sku], { field: 'stock_qty', mode: 'set', value: '1.25', fabricMode: true }).error, /0\.1 米/)
  assert.equal(plan([sku], [sku], { field: 'stock_qty', mode: 'set', value: '1.5', fabricMode: true }).nextSkus[0].stock_qty, '1.5')
  assert.equal(plan([sku], [sku], { field: 'stock_qty', mode: 'add', value: '0.1', fabricMode: true }).nextSkus[0].stock_qty, '1.3')
  assert.equal(plan([sku], [sku], { field: 'stock_qty', mode: 'multiply', value: '0.5', fabricMode: true }).nextSkus[0].stock_qty, '0.6')
  assert.match(plan([sku], [sku], { field: 'stock_qty', mode: 'multiply', value: '0.3', fabricMode: true }).error, /无法精确计算/)
})

test('only targeted rows change, untouched rows keep identity, and no-op plans fail', () => {
  const first = priceSku('10', { id: 'a', attributes: { Colour: 'Red' } })
  const second = priceSku('9.99', { id: 'b', attributes: { Colour: 'Blue', Width: '10mm' } })
  const result = plan([first, second], [second], { field: 'price_gbp', mode: 'set', value: '12.5' })
  assert.equal(result.nextSkus[0], first)
  assert.equal(result.nextSkus[1].price_gbp, '12.5')
  assert.equal(result.changes.length, 1)
  assert.equal(result.changes[0].label, 'Blue / 10mm')
  assert.match(result.error === undefined ? '' : result.error, /^$/)

  const unchanged = plan([first], [first], { field: 'price_gbp', mode: 'set', value: '10' })
  assert.match(unchanged.error, /没有可应用的修改/)
  assert.match(plan([first], [first], { field: 'price_gbp', mode: 'set', value: '-1' }).error, /不能为负数/)
})

test('batch modal has a review step, explicit clamp/scope copy, undo and fabric unit labels', () => {
  assert.match(source, /核对修改/)
  assert.match(source, /应用 \{plan\?\.changes\?\.length \|\| 0\} 项修改/)
  assert.match(source, /撤销上次批量调整/)
  assert.match(source, /const canUndo = !!lastBatch && skus === lastBatch\.after/)
  assert.match(source, /全部 \$\{skus\.length\} 个规格（含停用）/)
  assert.match(source, /批量调整规格/)
  assert.match(source, /fieldLabel\('price_gbp', fabricMode\)/)
  assert.match(source, /fieldLabel\('stock_qty', fabricMode\)/)
  assert.match(source, /plan\.clamped > 0/)
  assert.doesNotMatch(source, /toFixed/)
})
