const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const helpers = require('../admin/pages/products/product-editor-helpers.js')
const matrix = require('../admin/pages/products/sku-matrix.js')

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8').replace(/\r\n/g, '\n')
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const V4_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

test('#4 SKU reveal uses stable row keys, clears hiding search and selects the right page', () => {
  assert.equal(helpers.skuRowKey({ id: 'sku-1', _temp_id: 22 }), 'sku-1')
  assert.equal(helpers.skuRowKey({ _temp_id: 22 }), '22')
  assert.equal(helpers.skuRowKey({}, 4), '4')
  assert.equal(helpers.clampPage(5, 2), 2)
  assert.equal(helpers.clampPage(0, 3), 1)
  assert.equal(helpers.clampPage(2, 1), 1)

  const skus = Array.from({ length: 250 }, (_, i) => ({
    id: `sku-${i}`, attributes: { Colour: i % 2 ? 'Blue' : 'Red' },
  }))
  const red = sku => sku.attributes.Colour === 'Red'
  const last = helpers.planSkuReveal({ skus, key: 'sku-249', pageSize: 100, matches: () => true })
  assert.equal(last.found, true)
  assert.equal(last.page, 3)
  assert.equal(last.position, 249)
  assert.equal(last.index, 249)

  // Target hidden by the current search: clear the search and page the full list.
  const hidden = helpers.planSkuReveal({ skus, query: 'red', key: 'sku-249', pageSize: 100, matches: red })
  assert.equal(hidden.query, '')
  assert.equal(hidden.page, 3)

  // Target visible inside the filtered list keeps the search and uses filtered position.
  const filtered = helpers.planSkuReveal({ skus, query: 'red', key: 'sku-248', pageSize: 100, matches: red })
  assert.equal(filtered.query, 'red')
  assert.equal(filtered.position, 124)
  assert.equal(filtered.page, 2)
  assert.equal(helpers.planSkuReveal({ skus, key: 'missing' }).found, false)

  const table = read('admin/pages/products/ProductSkuTable.jsx')
  assert.match(table, /data-variant-key=\{rowKey\}/)
  assert.match(table, /const \[pendingReveal, setPendingReveal\] = useState\(null\)/)
  assert.match(table, /planSkuReveal\(\{/)
  assert.match(table, /clampPage\(page, pageCount\)/)
  assert.match(table, /if \(next !== page\) setPage\(next\)/)
  assert.match(table, /node\.getAttribute\?\.\('data-variant-key'\) === key/)
  assert.doesNotMatch(table, /\.item\?\.\(index\)/)

  const editor = read('admin/pages/products/ProductEditor.jsx')
  assert.match(editor, /setSkuReveal\(\{ key: skuRowKey\(sku, index\), nonce: skuRevealNonce\.current \}\)/)
  assert.match(editor, /setSkuReveal\(\{ key, nonce: skuRevealNonce\.current \}\)/)
  assert.match(editor, /reveal=\{skuReveal\}/)
  assert.doesNotMatch(editor, /querySelectorAll\('\[data-variant\]'\)/)
})

test('#5 matrix batch scope preserves blank (未填写) filters and matches visible rows exactly', () => {
  const matrixSource = read('admin/pages/products/SkuMatrix.jsx')
  const scopeSource = matrixSource
    .slice(matrixSource.indexOf('export function matrixBatchScope'), matrixSource.indexOf('export default function SkuMatrix'))
    .replace(/^export /gm, '')
  const { matrixBatchScope } = new Function(`${scopeSource}; return { matrixBatchScope }`)()

  assert.deepEqual(matrixBatchScope({
    axes: ['Length', 'Width', 'Colour'],
    dimensions: [
      { name: 'Colour', options: ['', 'Red'], selected: '' },
      { name: 'Width', options: ['10mm'], selected: '10mm' },
    ],
    rows: ['', '5m'],
  }, {}, '1'), { Colour: '', Width: '10mm', Length: '5m' })
  assert.deepEqual(matrixBatchScope({
    axes: ['Length', 'Width', 'Colour'],
    dimensions: [{ name: 'Colour', options: ['', 'Red'], selected: '' }],
    rows: ['', '5m'],
  }, {}, '0'), { Colour: '', Length: '' })

  const names = ['Colour', 'Width', 'Length']
  const skus = []
  for (const Colour of ['', 'Red']) {
    for (const Width of ['10', '20']) {
      for (const Length of ['', '3m']) {
        skus.push({
          id: `${Colour || 'blank'}-${Width}-${Length || 'blank'}`,
          attributes: { Colour, Width, Length }, stock_qty: 1, price_gbp: 5, is_active: true,
        })
      }
    }
  }
  const model = matrix.matrixModel(skus, names, {})
  assert.equal(model.dimensions[0].name, 'Length')
  assert.equal(model.dimensions[0].selected, '')
  assert.deepEqual(model.rows, ['', 'Red'])
  const scopeAllRows = matrixBatchScope(model, {}, '')
  assert.deepEqual(scopeAllRows, { Length: '' })
  assert.deepEqual(matrix.batchFilterTargets(skus, scopeAllRows), skus.filter(k => k.attributes.Length === ''))
  const scopeBlankRow = matrixBatchScope(model, {}, '0')
  assert.deepEqual(scopeBlankRow, { Length: '', Colour: '' })
  assert.deepEqual(matrix.batchFilterTargets(skus, scopeBlankRow),
    skus.filter(k => k.attributes.Length === '' && k.attributes.Colour === ''))
  const scopeRedRow = matrixBatchScope(model, {}, '1')
  assert.deepEqual(scopeRedRow, { Length: '', Colour: 'Red' })
  assert.deepEqual(matrix.batchFilterTargets(skus, scopeRedRow),
    skus.filter(k => k.attributes.Length === '' && k.attributes.Colour === 'Red'))

  // Batch modal selects: '' sentinel is "全部"; blank option is encoded separately.
  assert.notEqual(matrix.encodeBatchFilterOption(''), matrix.BATCH_FILTER_ALL)
  assert.equal(matrix.decodeBatchFilterOption(matrix.encodeBatchFilterOption('Red')), 'Red')
  let filter = {}
  filter = matrix.setBatchFilterOption(filter, 'Colour', matrix.encodeBatchFilterOption(''))
  assert.deepEqual(filter, { Colour: '' })
  assert.equal(matrix.batchFilterSummary(filter), 'Colour=未填写')
  assert.deepEqual(matrix.batchFilterTargets(skus, filter), skus.filter(k => k.attributes.Colour === ''))
  filter = matrix.setBatchFilterOption(filter, 'Length', matrix.encodeBatchFilterOption('3m'))
  assert.deepEqual(matrix.batchFilterSummary(filter), 'Colour=未填写，Length=3m')
  filter = matrix.setBatchFilterOption(filter, 'Colour', matrix.BATCH_FILTER_ALL)
  assert.deepEqual(filter, { Length: '3m' })
  assert.deepEqual(matrix.normalizeBatchFilter({ Colour: '', Width: null, Length: undefined }), { Colour: '' })
  assert.deepEqual(matrix.batchFilterTargets(skus, {}), skus)

  // ProductEditor.openBatch must keep blank values in the matrix scope.
  const editor = read('admin/pages/products/ProductEditor.jsx')
  const start = editor.indexOf('  function openBatch(scope) {')
  const end = editor.indexOf('\n\n  const draftProduct =', start)
  assert.ok(start >= 0 && end > start)
  let scopeValue
  let openValue
  const openBatch = new Function('setBatchScope', 'setBatchOpen',
    `${editor.slice(start, end)}; return openBatch`)(value => { scopeValue = value }, value => { openValue = value })
  openBatch({ Colour: '', Length: '3m' })
  assert.deepEqual(scopeValue, { Colour: '', Length: '3m' })
  assert.equal(openValue, true)
  openBatch(null)
  assert.equal(scopeValue, null)
  openBatch({})
  assert.equal(scopeValue, null)

  const modal = read('admin/pages/products/BatchSkuModal.jsx')
  assert.match(modal, /const targets = batchFilterTargets\(skus, filter\)/)
  assert.match(modal, /const scoped = Object\.keys\(filter\)\.length > 0/)
  assert.match(modal, /<option value=\{BATCH_FILTER_ALL\}>全部<\/option>/)
  assert.match(modal, /未填写/)
})

test('#6 single-character product search is not applied or written to the URL', () => {
  assert.equal(helpers.activeProductQuery('a'), '')
  assert.equal(helpers.activeProductQuery(' a '), '')
  assert.equal(helpers.activeProductQuery(''), '')
  assert.equal(helpers.activeProductQuery('ab'), 'ab')
  assert.equal(helpers.activeProductQuery(' silk '), 'silk')
  assert.equal(helpers.productSearchPatch('a', ''), null)
  assert.deepEqual(helpers.productSearchPatch('ab', ''), { q: 'ab', page: 1 })
  assert.deepEqual(helpers.productSearchPatch('a', 'ab'), { q: '', page: 1 })
  assert.equal(helpers.productSearchPatch('', ''), null)
  assert.deepEqual(helpers.productSearchPatch('', 'ab'), { q: '', page: 1 })

  const list = read('admin/pages/products/ProductList.jsx')
  assert.match(list, /const q = activeProductQuery\(rawQ\)\.toLowerCase\(\)/)
  assert.match(list, /const patch = productSearchPatch\(search, get\('q'\)\)/)
  assert.match(list, /if \(!patch\) return/)
  assert.doesNotMatch(list, /if \(search !== get\('q'\)\) set\(\{ q: search, page: 1 \}\)/)
  assert.match(list, /<SearchInput value=\{search\} onChange=\{setSearch\} placeholder="名称、颜色、规格" minLength=\{2\}/)
  const page = read('admin/pages/products/ProductsPage.jsx')
  assert.match(page, /const q = activeProductQuery\(get\('q'\)\)/)
})

test('#7 duplicate create is idempotent: request_id reused on ambiguous retry, suffix changes only on 409', async () => {
  const source = read('admin/pages/products/product-duplicate.js')
    .replace(/^import .*$/gm, '').replace(/^export /gm, '')
  const load = api => new Function('api',
    `${source}; return { duplicateProduct, buildDuplicateBody, copySuffix, duplicateRequestId }`)(api)
  const product = {
    id: 'prod-1', name: 'Silk Ribbon', slug: 'silk-ribbon', description: 'Soft',
    care_instructions: 'Hand wash cold', collection: 'fine-silk-ribbons', sort_order: 2,
    images: ['a.jpg'], attribute_config: [], specifications: [], internal_name: '',
  }
  const skus = [{
    id: 'sku-1', attributes: { Colour: 'Red' }, colour: 'Red', colour_hex: '#FF0000',
    width_mm: null, length_m: null, price_gbp: '12.50', stock_qty: 3, is_active: true, images: [],
  }]

  const body = load(async () => ({})).buildDuplicateBody(product, skus, 'abcd1234')
  assert.match(body.request_id, UUID_PATTERN)
  assert.equal(body.product.request_id, undefined)
  assert.equal(body.action, 'create')
  const loader = load(async () => ({}))
  assert.match(loader.duplicateRequestId({}), UUID_PATTERN)
  assert.match(loader.duplicateRequestId({}), V4_PATTERN)
  assert.match(loader.duplicateRequestId({
    getRandomValues: array => { for (let i = 0; i < array.length; i++) array[i] = i * 7 },
  }), V4_PATTERN)

  // Lost response: retry with the same request_id and the same slug.
  const calls = []
  let posts = 0
  const api = async (url, options = {}) => {
    calls.push({ url, options })
    if (!options.method) return { product, skus }
    if (options.method === 'POST') {
      posts += 1
      if (posts === 1) throw new TypeError('Failed to fetch')
      return { id: 'copy-id' }
    }
    if (options.method === 'PATCH') return {}
    throw new Error('unexpected call')
  }
  assert.equal(await load(api).duplicateProduct('prod-1'), 'copy-id')
  assert.equal(posts, 2)
  const retryBodies = calls.filter(call => call.options.method === 'POST').map(call => call.options.body)
  assert.equal(retryBodies[0].request_id, retryBodies[1].request_id)
  assert.match(retryBodies[0].request_id, UUID_PATTERN)
  assert.equal(retryBodies[0].product.slug, retryBodies[1].product.slug)

  // Explicit slug 409: retry with a fresh suffix; only that case changes the URL.
  const slugCalls = []
  let slugPosts = 0
  const slugApi = async (url, options = {}) => {
    slugCalls.push({ url, options })
    if (!options.method) return { product, skus }
    if (options.method === 'POST') {
      slugPosts += 1
      if (slugPosts === 1) {
        throw Object.assign(new Error('这个商品网址已经被另一个商品用了，请换一个'), { status: 409 })
      }
      return { id: 'copy-2' }
    }
    return {}
  }
  assert.equal(await load(slugApi).duplicateProduct('prod-1'), 'copy-2')
  assert.equal(slugPosts, 2)
  const slugBodies = slugCalls.filter(call => call.options.method === 'POST').map(call => call.options.body)
  assert.notEqual(slugBodies[0].product.slug, slugBodies[1].product.slug)
  assert.equal(slugBodies[0].request_id, slugBodies[1].request_id)

  // Ambiguous failure is retried only once, then surfaced without changing suffix.
  const failBodies = []
  let failPosts = 0
  const failApi = async (url, options = {}) => {
    if (!options.method) return { product, skus }
    failPosts += 1
    failBodies.push(options.body)
    throw new TypeError('Failed to fetch')
  }
  await assert.rejects(() => load(failApi).duplicateProduct('prod-1'), /Failed to fetch/)
  assert.equal(failPosts, 2)
  assert.equal(failBodies[0].request_id, failBodies[1].request_id)
  assert.equal(failBodies[0].product.slug, failBodies[1].product.slug)
})

test('#8 Tabs and TabPanel share a fallback prefix and only active tabs reference rendered panels', () => {
  const ui = read('admin/ui/index.jsx')
  const start = ui.indexOf('const TabsPrefixCtx = createContext(null)')
  const end = ui.indexOf('export function Tabs(')
  assert.ok(start >= 0 && end > start)
  const helperSource = ui.slice(start, end).replace(/^export /gm, '')
  const { DEFAULT_TABS_PREFIX, tabsPrefixFor, tabsTabAria, tabsPanelAria } = new Function(
    'createContext', `${helperSource}; return { DEFAULT_TABS_PREFIX, tabsPrefixFor, tabsTabAria, tabsPanelAria }`,
  )(() => ({ value: null }))

  assert.equal(tabsPrefixFor(undefined, null), DEFAULT_TABS_PREFIX)
  assert.equal(tabsPrefixFor(undefined, undefined), DEFAULT_TABS_PREFIX)
  assert.equal(tabsPrefixFor('profit-filter', null), 'profit-filter')
  assert.equal(tabsPrefixFor(undefined, 'ctx-prefix'), 'ctx-prefix')

  const defaultPrefix = tabsPrefixFor(undefined, null)
  const defaultTab = tabsTabAria(defaultPrefix, 'all', true)
  const defaultPanel = tabsPanelAria(tabsPrefixFor(undefined, null), 'all')
  assert.equal(defaultTab['aria-controls'], defaultPanel.id)
  assert.equal(defaultPanel['aria-labelledby'], defaultTab.id)

  const active = tabsTabAria('profit-filter', 'all', true)
  const inactive = tabsTabAria('profit-filter', 'missing', false)
  const panel = tabsPanelAria('profit-filter', 'all')
  assert.equal(active.id, 'profit-filter-tab-all')
  assert.equal(active.role, 'tab')
  assert.equal(active['aria-selected'], true)
  assert.equal(active.tabIndex, 0)
  assert.equal(active['aria-controls'], panel.id)
  assert.equal(panel.id, 'profit-filter-panel-all')
  assert.equal(panel.role, 'tabpanel')
  assert.equal(panel['aria-labelledby'], active.id)
  assert.equal(inactive['aria-selected'], false)
  assert.equal(inactive.tabIndex, -1)
  assert.equal('aria-controls' in inactive, false, 'inactive conditional panel is absent, so no dangling aria-controls')
  assert.equal('aria-controls' in tabsTabAria('profit-filter', 'all', false), false)

  assert.match(ui, /\.\.\.tabsTabAria\(prefix, t\.key, active\)/)
  assert.match(ui, /\{\.\.\.tabsPanelAria\(prefix, tabKey\)\}/)
  assert.match(ui, /const contextPrefix = useContext\(TabsPrefixCtx\)/)
  assert.doesNotMatch(ui, /const autoId = useId\(\)\n  const prefix = idPrefix \|\| autoId/)
  const profit = read('admin/pages/products/ProductProfit.jsx')
  assert.match(profit, /<Tabs idPrefix="profit-filter"/)
  assert.match(profit, /<TabPanel idPrefix="profit-filter" tabKey=\{selection\?\.key \|\| 'all'\}>/)
})

test('#9 duplicateSkuRowError mirrors server duplicate rules for legacy and incomplete rows', () => {
  const config = [
    { name: 'Colour', options: [{ value: 'Red' }, { value: 'Blue' }] },
    { name: 'Size', options: [{ value: 'S' }, { value: 'M' }] },
  ]
  const dup = helpers.duplicateSkuRowError([
    { attributes: { Colour: 'Red', Size: 'S' } },
    { attributes: { Size: 'S', Colour: 'Red' }, is_active: false },
  ], config)
  assert.equal(dup.index, 1)
  assert.equal(dup.firstIndex, 0)
  assert.equal(helpers.duplicateSkuRowError([
    { attributes: { Colour: 'Red', Size: 'S' } },
    { attributes: { Colour: 'Red', Size: 'M' } },
  ], config), null)
  // Empty/legacy attribute_config is accepted by the API.
  assert.equal(helpers.duplicateSkuRowError([
    { attributes: { Colour: 'Red', Size: 'S' } },
    { attributes: { Colour: 'Red', Size: 'S' } },
  ], []), null)
  assert.equal(helpers.duplicateSkuRowError([
    { attributes: { Colour: 'Red', Size: 'S' } },
  ], undefined), null)
  // Incomplete inactive drafts are skipped by the server (complete=false).
  assert.equal(helpers.duplicateSkuRowError([
    { attributes: { Colour: 'Red' }, is_active: false },
    { attributes: { Colour: 'Red' }, is_active: false },
  ], config), null)
  assert.equal(helpers.duplicateSkuRowError([
    { attributes: { Colour: 'Red', Size: '' }, is_active: false },
    { attributes: { Colour: 'Red', Size: '' }, is_active: false },
  ], config), null)
  // Unknown option values are incomplete too (server rejects them separately).
  assert.equal(helpers.duplicateSkuRowError([
    { attributes: { Colour: 'Green', Size: 'S' } },
    { attributes: { Colour: 'Green', Size: 'S' } },
  ], config), null)
  const trimmedConfig = [{ name: 'Colour', options: [{ value: ' Red ' }] }]
  assert.equal(helpers.duplicateSkuRowError([
    { attributes: { Colour: 'Red' } }, { attributes: { Colour: 'Red' } },
  ], trimmedConfig)?.index, 1)
  assert.match(read('admin/pages/products/ProductEditor.jsx'), /duplicateSkuRowError\(skus, attrConfig\)/)
})

test('#10 buildSkuRows normalizes inherited null stock_qty to 0', () => {
  const inheritedNull = {
    id: 'sku-1', attributes: { Colour: 'Blue' }, price_gbp: '12.50', stock_qty: null,
    images: [], is_active: true, _loaded_stock_qty: null,
  }
  const renamed = helpers.buildSkuRows([inheritedNull], [{ Colour: 'Navy' }])
  assert.equal(renamed.next[0].attributes.Colour, 'Navy')
  assert.equal(renamed.next[0].id, undefined)
  assert.equal(renamed.next[0].price_gbp, '12.50')
  assert.equal(renamed.next[0].stock_qty, 0)
  assert.deepEqual(renamed.removedIds, ['sku-1'])

  const missingStock = { id: 'sku-2', attributes: { Colour: 'Red' }, price_gbp: '5.00' }
  const renamedMissing = helpers.buildSkuRows([missingStock], [{ Colour: 'Crimson' }])
  assert.equal(renamedMissing.next[0].stock_qty, 0)
})
