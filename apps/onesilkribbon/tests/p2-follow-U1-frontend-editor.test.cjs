const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')

const helpersSource = read('admin/pages/products/product-editor-helpers.js').replace(/^export /gm, '')
const helpers = new Function(`${helpersSource};return {
  isValidProductSlug, isValidProductCollection, sellableSkuError, SELLABLE_SKU_ERROR,
  randomRequestId, requestIdForAttempt, fabricShadeError, buildProductPayload
}`)()

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const v4Pattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

test('save request ids stay stable for the same logical attempt and change after edits', () => {
  let calls = 0
  const generate = () => `id-${++calls}`
  const first = helpers.requestIdForAttempt(null, 'payload-1', generate)
  assert.deepEqual(first, { signature: 'payload-1', requestId: 'id-1' })
  const retry = helpers.requestIdForAttempt(first, 'payload-1', generate)
  assert.equal(retry, first)
  assert.equal(calls, 1)
  const edited = helpers.requestIdForAttempt(retry, 'payload-2', generate)
  assert.equal(edited.requestId, 'id-2')
  assert.equal(edited.signature, 'payload-2')
  const fresh = helpers.requestIdForAttempt(null, 'payload-2', generate)
  assert.equal(fresh.requestId, 'id-3')
})

test('request id generator always returns a UUID even without crypto.randomUUID', () => {
  assert.equal(
    helpers.randomRequestId({ randomUUID: () => '12345678-ABCD-4000-8000-000000000000' }),
    '12345678-abcd-4000-8000-000000000000',
  )
  const bytes = helpers.randomRequestId({
    getRandomValues: array => { for (let index = 0; index < array.length; index++) array[index] = index * 7 },
  })
  assert.match(bytes, v4Pattern)
  const fallback = helpers.randomRequestId({})
  assert.match(fallback, uuidPattern)
  assert.match(fallback, v4Pattern)
})

test('product editor sends a reusable top-level request_id and resets it only after confirmed success', () => {
  const editor = read('admin/pages/products/ProductEditor.jsx')
  assert.match(editor, /const saveAttempt = useRef\(null\)/)
  assert.match(editor, /requestIdForAttempt\(saveAttempt\.current, signature, randomRequestId\)/)
  assert.match(editor, /const body = \{ \.\.\.payload, request_id: saveAttempt\.current\.requestId \}/)
  assert.match(editor, /saveAttempt\.current = null/)
  assert.match(editor, /applyEditorUpdate\(ref\.current, update\)/)
  assert.match(editor, /if \(!result\.changed\) return false/)
  assert.doesNotMatch(editor, /clearSaveAttempt/)
  assert.doesNotMatch(editor, /setDirty\(true\)/)
})

test('editor mirrors the server non-catalogue sellable-SKU rule for active listings', () => {
  assert.equal(helpers.sellableSkuError({ active: true, catalogueOnly: false }, []), helpers.SELLABLE_SKU_ERROR)
  assert.equal(helpers.sellableSkuError({ active: true, catalogueOnly: false }, [
    { is_active: false, price_gbp: '10.00' },
  ]), helpers.SELLABLE_SKU_ERROR)
  assert.equal(helpers.sellableSkuError({ active: true, catalogueOnly: false }, [
    { is_active: true, price_gbp: '0' },
  ]), helpers.SELLABLE_SKU_ERROR)
  assert.equal(helpers.sellableSkuError({ active: true, catalogueOnly: false }, [
    { is_active: true, price_gbp: '12.50' },
  ]), '')
  assert.equal(helpers.sellableSkuError({ active: false, catalogueOnly: false }, []), '')
  assert.equal(helpers.sellableSkuError({ active: true, catalogueOnly: true }, []), '')
  assert.equal(helpers.sellableSkuError({ active: true, catalogueOnly: false }, [
    { is_active: true, price_gbp: '12.50' },
  ]), '')

  const editor = read('admin/pages/products/ProductEditor.jsx')
  assert.match(editor, /sellableSkuError\(\{ active: form\.active, catalogueOnly \}, skus\)/)
  assert.match(helpers.SELLABLE_SKU_ERROR, /上架商品至少需要一个启用且价格大于 0 的规格/)
})

test('client slug and collection validation stays consistent with the server slug rules', () => {
  assert.equal(helpers.isValidProductSlug('mulberry-silk-ribbon'), true)
  for (const bad of ['', 'Silk', 'silk ribbon', 'a&b', '<silk>', 'silk/ribbon', 'silk#top', '-silk', 'silk--ribbon', 'new', 'a'.repeat(81)]) {
    assert.equal(helpers.isValidProductSlug(bad), false, bad)
  }
  assert.equal(helpers.isValidProductCollection('silk-fabric'), true)
  assert.equal(helpers.isValidProductCollection('fine-silk-ribbons'), true)
  for (const bad of ['', 'Silk Fabric', 'silk&fabric', 'silk/fabric', '-silk', 'a'.repeat(81)]) {
    assert.equal(helpers.isValidProductCollection(bad), false, bad)
  }
  const editor = read('admin/pages/products/ProductEditor.jsx')
  assert.match(editor, /isValidProductSlug\(slug\)/)
  assert.match(editor, /isValidProductCollection\(collection\)/)
  const server = read('admin/api/products.js')
  assert.match(server, /RESERVED_PRODUCT_SLUGS = new Set\(\['new'\]\)/)
  assert.match(server, /\/\^\[a-z0-9\]\+\(\?:-\[a-z0-9\]\+\)\*\$\/\.test\(slug\)/)
  assert.match(server, /slug\.length > 80/)
})

test('duplicate copies carry duplicate_from, care instructions and copy costs disclosure', async () => {
  const duplicateSource = read('admin/pages/products/product-duplicate.js')
    .replace(/^import .*$/gm, '').replace(/^export /gm, '')
  const load = api => new Function('api', `${duplicateSource};return { duplicateProduct, buildDuplicateBody, copySuffix }`)(api)
  const product = {
    id: 'prod-1', name: 'Silk Ribbon', slug: 'silk-ribbon', description: 'Soft',
    care_instructions: 'Hand wash cold', collection: 'fine-silk-ribbons', sort_order: 2,
    images: ['a.jpg'], attribute_config: [], specifications: [], internal_name: '真丝缎',
  }
  const skus = [{
    id: 'sku-1', attributes: { Colour: 'Red' }, colour: 'Red', colour_hex: '#FF0000',
    width_mm: null, length_m: null, price_gbp: '12.50', stock_qty: 3, is_active: true, images: [],
  }]
  const body = load(async () => ({})).buildDuplicateBody(product, skus, 'abcd1234')
  assert.equal(body.product.duplicate_from, 'prod-1')
  assert.equal(body.product.care_instructions, 'Hand wash cold')
  assert.equal(body.product.is_active, false)
  assert.equal(body.product.slug, 'silk-ribbon-copy-abcd1234')

  const calls = []
  let posts = 0
  const api = async (url, options = {}) => {
    calls.push({ url, options })
    if (!options.method && url.startsWith('/api/admin/products?id=')) return { product, skus }
    if (options.method === 'POST') { posts++; return { id: 'copy-id' } }
    if (options.method === 'PATCH') return { internal_name: options.body.internal_name }
    throw new Error('unexpected call')
  }
  assert.equal(await load(api).duplicateProduct('prod-1'), 'copy-id')
  assert.equal(posts, 1)
  const create = calls.find(call => call.options.method === 'POST')
  assert.equal(create.options.body.product.duplicate_from, 'prod-1')
  assert.deepEqual(calls.find(call => call.options.method === 'PATCH').options.body, {
    id: 'copy-id', internal_name: '真丝缎',
  })

  const editor = read('admin/pages/products/ProductEditor.jsx')
  assert.match(editor, /规格的价格、库存、图片和成本会一起复制/)
  assert.doesNotMatch(editor, /成本不会复制/)
})

test('visible product editor copy uses 规格 consistently', () => {
  const editor = read('admin/pages/products/ProductEditor.jsx')
  const options = read('admin/pages/products/ProductOptionsCard.jsx')
  const list = read('admin/pages/products/ProductList.jsx')
  const modal = read('admin/pages/products/BatchSkuModal.jsx')
  assert.match(editor, /已生成 \$\{next\.length\} 个规格组合/)
  assert.match(editor, /title="重新生成规格"/)
  assert.match(editor, /title="有规格价格是 0"/)
  assert.match(editor, /个现有规格不在新组合里/)
  assert.match(editor, /个启用中的规格价格是 0/)
  assert.match(options, /按选项生成规格/)
  assert.doesNotMatch(options, /按选项生成 SKU/)
  assert.match(list, /placeholder="名称、颜色、规格"/)
  assert.match(modal, /批量调整规格/)
  for (const source of [editor, options, list, modal]) {
    assert.doesNotMatch(source, /(?:toast\.(?:success|error)|title=|message=|placeholder=|aria-label=)[^\n]*SKU/)
  }
})

test('stock editor profit retry reloads profit instead of opening the cost modal', () => {
  const stockEditor = read('admin/pages/products/ProductStockEditor.jsx')
  assert.match(stockEditor, /aria-label=\{'重试加载成本 ' \+ k\.sku_code\} onClick=\{\(\) => reloadProfit\?\.\(\)\}>重试<\/Button>/)
  assert.match(stockEditor, /aria-label=\{'编辑成本 ' \+ k\.sku_code\} onClick=\{\(\) => setCostSku\(k\)\}/)
  assert.doesNotMatch(stockEditor, /profitError \? '重试' :/)
  assert.doesNotMatch(stockEditor, /aria-label=\{'编辑成本 ' \+ k\.sku_code\} onClick=\{\(\) => setCostSku\(k\)\}>\s*\{profitError \? '重试'/)
})

test('matrix batch scope is passed to the batch modal with an explicit all-SKUs option', () => {
  const matrix = read('admin/pages/products/SkuMatrix.jsx')
  const scopeSource = matrix
    .slice(matrix.indexOf('export function matrixBatchScope'), matrix.indexOf('export default function SkuMatrix'))
    .replace(/^export /gm, '')
  const { matrixBatchScope } = new Function(`${scopeSource};return { matrixBatchScope }`)()
  const model = {
    axes: ['Length', 'Width', 'Colour'],
    dimensions: [
      { name: 'Colour', options: ['Red', 'Blue'], selected: 'Red' },
      { name: 'Width', options: ['10mm'], selected: '10mm' },
    ],
    rows: ['5m', '10m'],
  }
  assert.deepEqual(matrixBatchScope(model, {}, '1'), { Colour: 'Red', Width: '10mm', Length: '10m' })
  assert.deepEqual(matrixBatchScope(model, {}, ''), { Colour: 'Red', Width: '10mm' })
  assert.deepEqual(matrixBatchScope({ axes: ['Length', 'Width'], dimensions: [], rows: ['5m'] }, {}, ''), {})
  assert.match(matrix, /onClick=\{\(\) => onBatch\?\.\(matrixBatchScope\(model, filters, group\)\)\}/)

  const editor = read('admin/pages/products/ProductEditor.jsx')
  assert.match(editor, /function openBatch\(scope\)/)
  assert.match(editor, /onBatch=\{openBatch\}/)
  assert.match(editor, /onBatch=\{\(\)=>openBatch\(null\)\}/)
  assert.match(editor, /initialFilter=\{batchScope \|\| \{\}\}/)

  const modal = read('admin/pages/products/BatchSkuModal.jsx')
  assert.match(modal, /initialFilter = \{\}/)
  assert.match(modal, /const \[filterOverride, setFilterOverride\] = useState\(null\)/)
  assert.match(modal, /const filter = filterOverride \?\? normalizeFilter\(initialFilter\)/)
  assert.match(modal, /setFilterOverride\(null\)/)
  assert.match(modal, /当前范围：\{scopeSummary\}，共 \{targets\.length\} 个规格。/)
  assert.match(modal, /改为全部 \{skus\.length\} 个规格/)
  assert.match(modal, /按筛选条件选中的 \$\{targets\.length\} \/ \$\{skus\.length\} 个规格\$\{scopeSummary \? `（\$\{scopeSummary\}）` : ''\}/)
})

test('SearchInput supports a minimum-length hint and product search uses it', () => {
  const ui = read('admin/ui/index.jsx')
  assert.match(ui, /export function SearchInput\(\{ value, onChange, placeholder = '搜索…', style, minLength = 0, minLengthHint \}\)/)
  assert.match(ui, /const belowMin = minLength > 1 && textLength > 0 && textLength < minLength/)
  assert.match(ui, /minLengthHint \|\| `至少输入 \$\{minLength\} 个字符`/)
  assert.match(ui, /aria-describedby=\{belowMin \? hintId : undefined\}/)
  assert.match(ui, /data-min-length=\{minLength \|\| undefined\}/)
  const list = read('admin/pages/products/ProductList.jsx')
  assert.match(list, /<SearchInput value=\{search\} onChange=\{setSearch\} placeholder="名称、颜色、规格" minLength=\{2\}/)
})
