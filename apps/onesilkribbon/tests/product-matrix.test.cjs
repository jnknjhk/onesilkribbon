const test = require('node:test')
const assert = require('node:assert/strict')
const {matrixModel, planMatrix, applyMatrix, matrixValue} = require('../admin/pages/products/sku-matrix.js')
const {loadSku,buildSkuRows} = require('../admin/pages/products/product-editor-helpers.js')

const names = ['Colour','Width','Length']
const skus = ['1m','5m'].flatMap(Length => ['Red','White'].flatMap(Colour => ['10','25'].map(Width => loadSku({
  id: [Length,Colour,Width].join('-'), attributes: {Width,Length,Colour}, stock_qty: 12, price_gbp: 5, is_active:true,
}))))
const model = matrixModel(skus, names, {Length:'5m'})

test('spreadsheet paste updates only the visible slice and retains stock baselines and blanks', () => {
  const field = 'stock_qty'
  const changes = planMatrix({model,skus,field,fabric:true,row:0,col:0,text:'1.2\t2\r\n\t4.1\r\n'})
  const next = applyMatrix(skus,field,changes)
  assert.deepEqual(next.map(k => k.stock_qty), [12,12,12,12,1.2,2,12,4.1])
  assert.equal(next[4]._loaded_stock_qty,12)
  assert.equal(next[4].id, '5m-Red-10')
  assert.equal(skus[4].stock_qty,12)
})
test('matrix rejects ambiguous mappings, disabled, missing and out-of-range cells', () => {
  assert.ok(matrixModel([skus[0],skus[0]],names).duplicate)
  const plan = {skus,model,row:0,col:0,text:'7\t8',field:'price_gbp'}
  const disabled = skus.map((k,i) => i === 5 ? {...k,is_active:false} : k)
  assert.throws(() => planMatrix({...plan,skus:disabled}))
  assert.throws(() => planMatrix({...plan,col:1}))
  const sparse = skus.filter((_,i) => i !== 5)
  assert.throws(() => planMatrix({...plan,skus:sparse,model:matrixModel(sparse,names,{Length:'5m'})}))
  assert.equal(planMatrix({...plan,text:'3',fill:'row',skus:disabled}).length,1)
  assert.deepEqual(planMatrix({...plan,text:'3',fill:'col'}).map(c => c.index),[4,6])
})
test('fractional units only apply to fabric and invalid prices are never rounded silently', () => {
  assert.equal(matrixValue('1.2','stock_qty',false),null)
  assert.equal(matrixValue('1.2','stock_qty',true),1.2)
  assert.equal(matrixValue('1.02','stock_qty',true),null)
  for (const bad of ['-1','5.999','1e2','£7','']) assert.equal(matrixValue(bad,'price_gbp'),null)
  assert.equal(matrixValue('5.90','price_gbp'),5.9)
})
test('regenerating identical attributes in a different JSON key order retains the original SKU', () => {
  const result = buildSkuRows([skus[0]],[{Colour:'Red',Width:'10',Length:'1m'}])
  assert.equal(result.next[0],skus[0])
  assert.deepEqual(result.removedIds,[])
})
