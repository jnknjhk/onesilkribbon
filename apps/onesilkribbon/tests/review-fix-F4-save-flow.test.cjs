const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const helpers = require('../admin/pages/products/product-editor-helpers.js')

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8').replace(/\r\n/g, '\n')
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

// Execute the real `async function save()` body from ProductEditor.jsx with
// fake state/API plumbing. This verifies the component's save flow behavior
// (mounted editor, request_id reuse, refresh lock) rather than only source text.
function saveHarness({ isNew = false, product = { id: 'prod-1' }, onSaved, api, skus = [] } = {}) {
  const editor = read('admin/pages/products/ProductEditor.jsx')
  const start = editor.indexOf('  async function save() {')
  const end = editor.indexOf('\n  async function doDelete() {')
  assert.ok(start >= 0 && end > start, 'save() markers exist')
  const source = editor.slice(start, end)
  const calls = { errors: [], saving: [], needsReload: [], reveal: [], toasts: [], confirm: [], saved: 0, ambiguous: [] }
  const saveAttempt = { current: null }
  const ambiguousSaveRef = { current: false }
  let requestCount = 0
  const randomRequestId = () => `00000000-0000-4000-8000-${String(++requestCount).padStart(12, '0')}`
  const state = {
    form: { name: 'Silk' }, images: [], attrConfig: [], specifications: [], skus, deletedSkuIds: [],
  }
  const buildProductPayload = ({ form, skus: payloadSkus }) => ({
    action: isNew ? 'create' : 'update',
    product: { name: form.name, ...(isNew ? {} : { id: product.id }) },
    skus: payloadSkus,
  })
  const toast = {
    success: text => calls.toasts.push(text),
    error: text => calls.toasts.push('ERROR:' + text),
  }
  const factory = new Function(
    'setConfirm', 'needsReload', 'setSaving', 'setError', 'buildProductPayload', 'isNew', 'product',
    'form', 'images', 'attrConfig', 'specifications', 'skus', 'deletedSkuIds', 'saveAttempt',
    'requestIdForAttempt', 'randomRequestId', 'api', 'saveFailureRecovery', 'describeSaveError',
    'revealSection', 'markSaved', 'toast', 'onSaved', 'setNeedsReload',
    'ambiguousSaveRef', 'markAmbiguousSave',
    `${source}; return save`,
  )
  const run = factory(
    value => calls.confirm.push(value),
    false,
    value => calls.saving.push(value),
    value => calls.errors.push(value),
    buildProductPayload,
    isNew,
    product,
    state.form, state.images, state.attrConfig, state.specifications, state.skus, state.deletedSkuIds,
    saveAttempt,
    helpers.requestIdForAttempt,
    randomRequestId,
    api,
    helpers.saveFailureRecovery,
    helpers.describeSaveError,
    section => calls.reveal.push(section),
    () => { calls.saved += 1 },
    toast,
    onSaved,
    value => calls.needsReload.push(value),
    ambiguousSaveRef,
    value => { ambiguousSaveRef.current = value; calls.ambiguous.push(value) },
  )
  return { run, calls, saveAttempt, state, ambiguousSaveRef }
}

test('ambiguous save failure keeps editor mounted and retries with the same request_id', async () => {
  const bodies = []
  let savedCalls = 0
  const api = async (url, options) => {
    bodies.push(options.body)
    if (bodies.length === 1) throw new TypeError('Failed to fetch')
    return { ok: true }
  }
  const harness = saveHarness({
    api,
    onSaved: async () => { savedCalls += 1; return true },
  })

  await harness.run()
  assert.equal(bodies.length, 1)
  assert.equal(savedCalls, 0, 'ambiguous failure must not reload/unmount/close the editor')
  assert.equal(harness.calls.saved, 0)
  assert.equal(harness.calls.needsReload.length, 0)
  assert.equal(harness.calls.saving.at(-1), false)
  assert.match(harness.calls.errors.at(-1), /修改仍保留/)
  assert.equal(harness.calls.toasts.length, 0)
  assert.ok(harness.saveAttempt.current?.requestId, 'save attempt/request_id is retained')

  await harness.run()
  assert.equal(bodies.length, 2)
  assert.match(bodies[0].request_id, UUID_PATTERN)
  assert.equal(bodies[0].request_id, bodies[1].request_id)
  assert.equal(savedCalls, 1, 'only confirmed success refreshes the editor')
  assert.equal(harness.calls.saved, 1)
  assert.equal(harness.calls.needsReload.length, 0)
  assert.equal(harness.saveAttempt.current, null)
})

test('ambiguous create failure also retries idempotently with the same request_id', async () => {
  const bodies = []
  let savedId = null
  const api = async (url, options) => {
    bodies.push(options.body)
    if (bodies.length === 1) throw new TypeError('Failed to fetch')
    return { id: 'new-id' }
  }
  const harness = saveHarness({
    isNew: true,
    product: 'new',
    api,
    onSaved: async id => { savedId = id },
  })

  await harness.run()
  assert.equal(savedId, null)
  assert.ok(harness.saveAttempt.current?.requestId)
  await harness.run()
  assert.equal(savedId, 'new-id')
  assert.equal(bodies.length, 2)
  assert.equal(bodies[0].request_id, bodies[1].request_id)
  assert.equal(harness.calls.saved, 1)
  assert.equal(harness.calls.needsReload.length, 0)
  assert.equal(harness.saveAttempt.current, null)
})

test('definite server rejection shows the mapped section error without reloading', async () => {
  let savedCalls = 0
  const api = async () => {
    throw Object.assign(new Error('规格价格或库存无效'), {
      status: 400, data: { fields: ['SKU 每米价/库存'] },
    })
  }
  const harness = saveHarness({ api, onSaved: async () => { savedCalls += 1; return true } })
  await harness.run()
  assert.equal(savedCalls, 0)
  assert.equal(harness.calls.reveal.at(-1), 'variants')
  assert.match(harness.calls.errors.at(-1), /^保存失败：规格价格或库存无效/)
  assert.equal(harness.calls.saving.at(-1), false)
  assert.equal(harness.calls.needsReload.length, 0)
})

test('post-save refresh failure locks editing until a successful reload', async () => {
  const refreshed = []
  const harness = saveHarness({
    api: async () => ({ ok: true, deactivated: 2 }),
    onSaved: async id => { refreshed.push(id); return false },
  })
  await harness.run()
  assert.deepEqual(refreshed, ['prod-1'])
  assert.equal(harness.calls.saved, 1)
  assert.equal(harness.saveAttempt.current, null)
  assert.deepEqual(harness.calls.needsReload, [true])
  assert.equal(harness.calls.saving.at(-1), false)
  assert.match(harness.calls.toasts.at(-1), /已保存。2 个删掉的规格有历史订单/)

  const thrown = saveHarness({
    api: async () => ({ ok: true }),
    onSaved: async () => { throw new Error('offline') },
  })
  await thrown.run()
  assert.deepEqual(thrown.calls.needsReload, [true])
  assert.equal(thrown.calls.saving.at(-1), false)
  assert.equal(thrown.saveAttempt.current, null)

  const missing = saveHarness({ api: async () => ({ ok: true }), onSaved: undefined })
  await missing.run()
  assert.deepEqual(missing.calls.needsReload, [true], 'an existing product without refresh callback cannot stay stale')

  const closed = saveHarness({ api: async () => ({ ok: true }), onSaved: () => {} })
  await closed.run()
  assert.deepEqual(closed.calls.needsReload, [], 'QuickProduct closes after confirmed save')
})

test('editor locks sections and retry/save controls after a refresh failure', () => {
  const editor = read('admin/pages/products/ProductEditor.jsx')
  assert.match(editor, /inert=\{needsReload \|\| ambiguousSave\}/)
  assert.match(editor, /if \(needsReload\) return/)
  assert.match(editor, /const reloadWarning = '商品已保存，但刷新最新数据失败/)
  assert.match(editor, /disabled=\{needsReload \|\|/)
  assert.match(editor, /if \(!onSaved\) \{\s*if \(!isNew\) setNeedsReload\(true\)/)
  assert.doesNotMatch(editor, /recovery\.reload/)
})

test('ProductEditorPage only remounts the editor after a successful post-save refresh', async () => {
  const source = read('admin/pages/products/ProductEditorPage.jsx')
  const start = source.indexOf('export default function ProductEditorPage({ id }) {')
  const end = source.indexOf('\n  if (isNew) {')
  assert.ok(start >= 0 && end > start)
  const header = source.indexOf(') {', start)
  const body = source.slice(header + 3, end)
  const states = []
  let stateIndex = 0
  const useState = initial => {
    const index = stateIndex++
    if (!(index in states)) states[index] = initial
    return [states[index], next => { states[index] = typeof next === 'function' ? next(states[index]) : next }]
  }
  const component = new Function(
    'id', 'useRouter', 'useCallback', 'useEffect', 'useState', 'api', 'encodeURIComponent',
    `${body}\n  return { refreshAfterSave, retry }`,
  )
  let fail = true
  const api = async () => {
    if (fail) throw new Error('offline')
    return { product: { id: 'product-1' }, skus: [] }
  }
  const page = component(
    'product-1', () => ({}), fn => fn, () => {}, useState, api, encodeURIComponent,
  )
  assert.equal(await page.refreshAfterSave(), false)
  assert.equal(states[2], 0, 'version/remount key unchanged when reload fails')
  assert.match(states[1], /offline/)
  assert.equal(states[0], null)

  fail = false
  assert.equal(await page.refreshAfterSave(), true)
  assert.equal(states[2], 1, 'successful reload remounts with fresh data')
  assert.equal(states[1], '')
  assert.deepEqual(states[0], { product: { id: 'product-1' }, skus: [] })
  assert.match(source, /onSaved=\{refreshAfterSave\}/)
})

test('no-op setter updates preserve dirty state, errors and the save request_id', () => {
  const attrConfig = helpers.loadAttributeConfig([{
    name: 'Colour', options: [{ value: 'Red', image: '' }],
  }])
  const skus = [helpers.loadSku({
    id: 'sku-1', attributes: { Colour: 'Red' }, stock_qty: 3, price_gbp: '10.00', is_active: true,
  })]
  const untouched = helpers.applyEditorUpdate(attrConfig, list => helpers.commitSkuOption(list, skus, {
    rowIndex: 0, name: 'Colour', value: 'Red', previous: 'Red',
  }))
  assert.equal(untouched.changed, false)
  assert.equal(untouched.value, attrConfig)
  assert.equal(helpers.commitSkuOption(attrConfig, skus, {
    rowIndex: 0, name: 'Colour', value: ' Blue ', previous: 'Blue',
  }), attrConfig)

  const form = { name: 'Silk', slug: 'silk' }
  const sameForm = helpers.applyEditorUpdate(form, current => ({ ...current }))
  assert.equal(sameForm.changed, false)
  assert.equal(sameForm.value, form)

  const initial = { form, images: [], specifications: [{ key: '', value: '' }], attrConfig, skus, deletedSkuIds: [] }
  const baseline = helpers.editorStateSnapshot(initial)
  const added = helpers.applyEditorUpdate(skus, list => [
    ...list, { ...helpers.createSku(attrConfig), _shadeEdited: false },
  ])
  assert.equal(added.changed, true)
  assert.notEqual(helpers.editorStateSnapshot({ ...initial, skus: added.value }), baseline)
  const removed = helpers.applyEditorUpdate(added.value, list => list.filter((_, index) => index !== list.length - 1))
  assert.equal(removed.changed, true)
  assert.equal(helpers.editorStateSnapshot({ ...initial, skus: removed.value }), baseline, 'add+remove returns to clean')

  const edited = helpers.applyEditorUpdate(form, current => ({ ...current, name: 'Changed' }))
  assert.equal(edited.changed, true)
  const reverted = helpers.applyEditorUpdate(edited.value, current => ({ ...current, name: 'Silk' }))
  assert.equal(reverted.changed, true)
  assert.equal(helpers.editorStateSnapshot({ ...initial, form: reverted.value }), baseline, 'revert returns to clean')

  const attempt = { signature: 'same-payload', requestId: 'id-1' }
  assert.equal(helpers.requestIdForAttempt(attempt, 'same-payload', () => 'id-2'), attempt)

  const editor = read('admin/pages/products/ProductEditor.jsx')
  const slice = editor.slice(editor.indexOf('function applySlice'), editor.indexOf('const setForm ='))
  assert.ok(slice.indexOf('if (!result.changed) return false') !== -1)
  assert.ok(slice.indexOf("setError('')") > slice.indexOf('if (!result.changed) return false'))
  assert.doesNotMatch(slice, /clearSaveAttempt|setDirty/)
  assert.doesNotMatch(editor, /clearSaveAttempt/)
  assert.match(editor, /const dirty = currentSnapshot !== baseline/)
})
