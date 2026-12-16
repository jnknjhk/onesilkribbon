const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const helpers = require('../admin/pages/products/product-editor-helpers.js')
const matrix = require('../admin/pages/products/sku-matrix.js')

// ── Finding 1: deferred-search SKU reveal ────────────────────────────────
function createSkuTableHarness(props, initialDeferred = '') {
  const source = read('admin/pages/products/ProductSkuTable.jsx')
  const start = source.indexOf('export default function ProductSkuTable(')
  const end = source.indexOf('\n  return <Card', start)
  assert.ok(start >= 0 && end > start, 'ProductSkuTable component shape changed')
  const body = source.slice(start, end).replace('export default function ProductSkuTable', 'function ProductSkuTable')
  const states = []
  const refs = []
  const depHistory = []
  const cleanups = []
  let pendingEffects = []
  let frames = []
  let nextFrameId = 1
  let stateIndex = 0
  let refIndex = 0
  let effectIndex = 0
  let dirty = false
  let view
  const env = { deferredQuery: initialDeferred, props }

  const useState = initial => {
    const index = stateIndex++
    if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial
    return [states[index], next => {
      const value = typeof next === 'function' ? next(states[index]) : next
      if (!Object.is(value, states[index])) {
        states[index] = value
        dirty = true
      }
    }]
  }
  const useRef = initial => {
    const index = refIndex++
    if (!(index in refs)) refs[index] = { current: initial }
    return refs[index]
  }
  const useEffect = (callback, deps) => {
    pendingEffects.push({ index: effectIndex++, callback, deps })
  }
  const useMemo = fn => fn()
  const useCallback = fn => fn
  const useDeferredValue = value => env.deferredQuery === undefined ? value : env.deferredQuery
  const requestAnimationFrame = callback => {
    const id = nextFrameId++
    frames.push({ id, callback })
    return id
  }
  const cancelAnimationFrame = id => {
    const index = frames.findIndex(frame => frame.id === id)
    if (index !== -1) frames.splice(index, 1)
  }
  const fabricSkuColour = sku => {
    const direct = String(sku?.colour ?? '').trim()
    if (direct && !/^(默认|default)$/i.test(direct)) return direct
    for (const key of ['Colour', 'Color', '颜色']) {
      const value = String(sku?.attributes?.[key] ?? '').trim()
      if (value && !/^(默认|default)$/i.test(value)) return value
    }
    return ''
  }
  const Component = new Function(
    'useState', 'useEffect', 'useRef', 'useMemo', 'useCallback', 'useDeferredValue',
    'planSkuReveal', 'clampPage', 'skuRowKey', 'fabricColourDisplayName', 'fabricSkuColour',
    'requestAnimationFrame', 'cancelAnimationFrame', 'PAGE_SIZE',
    `${body}
  return {
    query, page, currentPage, pageCount, pageRows, pendingReveal, rows,
    setQuery: search, setPage,
  }
}
return ProductSkuTable`,
  )(
    useState, useEffect, useRef, useMemo, useCallback, useDeferredValue,
    helpers.planSkuReveal, helpers.clampPage, helpers.skuRowKey,
    value => String(value ?? ''), fabricSkuColour, requestAnimationFrame, cancelAnimationFrame, 100,
  )

  function renderOnce() {
    stateIndex = 0
    refIndex = 0
    effectIndex = 0
    pendingEffects = []
    view = Component(env.props)
    const effects = pendingEffects
    pendingEffects = []
    for (const effect of effects) {
      const previous = depHistory[effect.index]
      const changed = !effect.deps || !previous || effect.deps.length !== previous.length ||
        effect.deps.some((value, index) => !Object.is(value, previous[index]))
      if (!changed) continue
      if (typeof cleanups[effect.index] === 'function') cleanups[effect.index]()
      depHistory[effect.index] = effect.deps ? [...effect.deps] : null
      cleanups[effect.index] = effect.callback()
    }
  }
  function settle(limit = 30) {
    dirty = false
    renderOnce()
    let renders = 0
    while (dirty && renders++ < limit) {
      dirty = false
      renderOnce()
    }
    assert.ok(renders < limit, 'SKU table state did not settle')
    return view
  }
  return {
    get view() { return view },
    env,
    refs,
    settle,
    frameCount: () => frames.length,
    flushFrames() {
      const pending = frames
      frames = []
      for (const frame of pending) frame.callback()
      return settle()
    },
  }
}

function revealScenario() {
  const focused = []
  const scrolled = []
  const skus = Array.from({ length: 150 }, (_, index) => ({
    id: `sku-${index}`,
    attributes: { Colour: index < 100 ? 'Red' : 'Blue' },
    price_gbp: '10.00',
    stock_qty: 1,
    is_active: true,
  }))
  const props = {
    product: { collection: 'fine-silk-ribbons', attribute_config: [] },
    skus,
    attrNames: ['Colour'],
    fabricMode: false,
    deletedSkuIds: [],
    reveal: null,
    onUpdate() {}, onUpdateAttr() {}, onCommitAttr() {}, onRemove() {}, onAdd() {}, onBatch() {},
  }
  const harness = createSkuTableHarness(props, '')
  harness.settle()
  harness.view.setQuery('Red')
  harness.view.setPage(1)
  harness.env.deferredQuery = 'Red'
  harness.settle()
  assert.equal(harness.view.pageCount, 1)
  assert.equal(harness.view.pageRows.length, 100)
  const container = {
    keys: [],
    querySelectorAll() {
      return container.keys.map(key => {
        const input = { focus() { focused.push(key) } }
        return {
          getAttribute(name) { return name === 'data-variant-key' ? key : null },
          scrollIntoView(options) { scrolled.push([key, options]) },
          querySelector(selector) { return selector === 'input' ? input : null },
        }
      })
    },
  }
  harness.refs[0].current = container
  return { harness, props, container, focused, scrolled }
}

test('G3-1 adding a SKU while a filtered search is deferred still reveals and focuses it', () => {
  const { harness, props, container, focused, scrolled } = revealScenario()
  const added = {
    _temp_id: 'new-sku',
    attributes: { Colour: '' },
    price_gbp: '10.00',
    stock_qty: 0,
    is_active: true,
  }
  props.skus = [...props.skus, added]
  props.reveal = { key: 'new-sku', nonce: 1 }
  harness.settle()

  assert.equal(harness.view.query, '', 'reveal clears the hiding search')
  assert.equal(harness.view.page, 2, 'clamp must not pull the target page back while deferred search is old')
  assert.equal(harness.view.pendingReveal?.key, 'new-sku')
  assert.equal(harness.env.deferredQuery, 'Red')

  harness.env.deferredQuery = ''
  harness.settle()
  assert.equal(harness.view.pageCount, 2)
  assert.equal(harness.view.currentPage, 2)
  assert.ok(harness.view.pageRows.some(row => row.key === 'new-sku'), 'target row is rendered on the settled page')

  container.keys = harness.view.pageRows.map(row => row.key)
  harness.flushFrames()
  assert.ok(focused.includes('new-sku'), 'revealed row input receives focus')
  assert.ok(scrolled.some(([key]) => key === 'new-sku'), 'revealed row is scrolled into view')
  assert.equal(harness.view.pendingReveal, null)
})

test('G3-1 validation reveal on a row hidden by a deferred search lands on the right page', () => {
  const { harness, props, container, focused, scrolled } = revealScenario()
  props.reveal = { key: 'sku-149', nonce: 1 }
  harness.settle()

  assert.equal(harness.view.query, '')
  assert.equal(harness.view.page, 2)
  assert.equal(harness.view.pendingReveal?.key, 'sku-149')

  harness.env.deferredQuery = ''
  harness.settle()
  assert.equal(harness.view.currentPage, 2)
  assert.ok(harness.view.pageRows.some(row => row.key === 'sku-149'))
  container.keys = harness.view.pageRows.map(row => row.key)
  harness.flushFrames()
  assert.ok(focused.includes('sku-149'))
  assert.ok(scrolled.some(([key]) => key === 'sku-149'))
  assert.equal(harness.view.pendingReveal, null)
})

test('G3-1 reveal for a missing key clears a stale pendingReveal instead of leaving it stuck', () => {
  const { harness, props } = revealScenario()
  props.reveal = { key: 'sku-149', nonce: 1 }
  harness.settle()
  assert.equal(harness.view.pendingReveal?.key, 'sku-149')

  props.reveal = { key: 'missing-sku', nonce: 2 }
  harness.settle()
  assert.equal(harness.view.pendingReveal, null)
})

// ── Finding 2: ambiguous save retains request_id / blocks edits ───────────
function editorMutationHarness(form = { name: 'Silk', slug: 'silk-ribbon' }) {
  const editor = read('admin/pages/products/ProductEditor.jsx')
  const start = editor.indexOf('  function applySlice(ref, setState, update) {')
  const end = editor.indexOf('  function sidebarSetForm', start)
  assert.ok(start >= 0 && end > start, 'applySlice source shape changed')
  const source = editor.slice(start, end)
  const calls = { errors: [], states: [] }
  const refs = {
    formRef: { current: form },
    imagesRef: { current: [] },
    specificationsRef: { current: [] },
    attrConfigRef: { current: [] },
    skusRef: { current: [] },
    deletedSkuIdsRef: { current: [] },
  }
  const noopState = name => value => calls.states.push([name, value])
  const ambiguousSaveRef = { current: false }
  let error = ''
  const setError = value => {
    error = value
    calls.errors.push(value)
  }
  const factory = new Function(
    'ambiguousSaveRef', 'applyEditorUpdate', 'setError',
    'formRef', 'setFormState', 'imagesRef', 'setImagesState',
    'specificationsRef', 'setSpecificationsState', 'attrConfigRef', 'setAttrConfigState',
    'skusRef', 'setSkusState', 'deletedSkuIdsRef', 'setDeletedSkuIdsState',
    `${source}; return { setForm, setImages, setSpecifications, setAttrConfig, setSkus, setDeletedSkuIds }`,
  )
  const api = factory(
    ambiguousSaveRef, helpers.applyEditorUpdate, setError,
    refs.formRef, noopState('form'), refs.imagesRef, noopState('images'),
    refs.specificationsRef, noopState('specifications'), refs.attrConfigRef, noopState('attrConfig'),
    refs.skusRef, noopState('skus'), refs.deletedSkuIdsRef, noopState('deletedSkuIds'),
  )
  return {
    api,
    calls,
    refs,
    ambiguousSaveRef,
    getError: () => error,
    setErrorValue: value => { error = value },
  }
}

function saveHarness({ isNew = true, product = 'new', api, onSaved, skus = [], form = { name: 'Silk' } } = {}) {
  const editor = read('admin/pages/products/ProductEditor.jsx')
  const start = editor.indexOf('  async function save() {')
  const end = editor.indexOf('\n  async function doDelete() {')
  assert.ok(start >= 0 && end > start, 'save() markers exist')
  const source = editor.slice(start, end)
  const calls = { errors: [], saving: [], needsReload: [], reveal: [], toasts: [], ambiguous: [], saved: 0 }
  const saveAttempt = { current: null }
  const ambiguousSaveRef = { current: false }
  let requestCount = 0
  const randomRequestId = () => `00000000-0000-4000-8000-${String(++requestCount).padStart(12, '0')}`
  const state = { form, images: [], attrConfig: [], specifications: [], skus, deletedSkuIds: [] }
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
    value => { calls.confirm = value },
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
  return { run, calls, saveAttempt, ambiguousSaveRef, state }
}

test('G3-2 ambiguous create/update keeps the original request_id, warning and blocked mutations until retry succeeds', async () => {
  const scenarios = [
    { isNew: true, product: 'new', response: { id: 'new-id' }, expectedSavedId: 'new-id' },
    { isNew: false, product: { id: 'prod-1' }, response: { ok: true }, expectedSavedId: 'prod-1' },
  ]
  for (const scenario of scenarios) {
    const bodies = []
    let savedId = null
    const api = async (url, options) => {
      bodies.push(options.body)
      if (bodies.length === 1) throw new TypeError('Failed to fetch')
      return scenario.response
    }
    const harness = saveHarness({
      isNew: scenario.isNew,
      product: scenario.product,
      api,
      onSaved: async id => { savedId = id },
    })

    await harness.run()
    assert.equal(bodies.length, 1)
    assert.equal(savedId, null)
    assert.equal(harness.ambiguousSaveRef.current, true)
    assert.deepEqual(harness.calls.ambiguous, [true])
    assert.match(harness.calls.errors.at(-1), /修改仍保留/)
    const attempt = harness.saveAttempt.current
    assert.ok(attempt?.requestId, 'ambiguous request_id is retained')

    // A real editor mutation callback is refused and leaves warning/state intact.
    const mutation = editorMutationHarness({ name: 'Silk' })
    mutation.ambiguousSaveRef.current = harness.ambiguousSaveRef.current
    const warning = harness.calls.errors.at(-1)
    mutation.setErrorValue(warning)
    const changed = mutation.api.setForm(current => ({ ...current, name: 'Edited' }))
    assert.equal(changed, false)
    assert.equal(mutation.refs.formRef.current.name, 'Silk')
    assert.equal(mutation.getError(), warning, 'warning stays until the server resolves the attempt')
    assert.equal(mutation.calls.errors.includes(''), false)

    // Even bypassing the UI gate with a changed payload must not mint a new request_id.
    harness.state.form.name = 'Edited'
    await harness.run()
    assert.equal(bodies.length, 1, 'changed payload is refused while the previous attempt is unresolved')
    assert.equal(harness.saveAttempt.current, attempt)
    assert.match(harness.calls.errors.at(-1), /还没有确认结果/)

    // Retrying the unchanged payload reuses the original request_id.
    harness.state.form.name = 'Silk'
    await harness.run()
    assert.equal(bodies.length, 2)
    assert.equal(bodies[0].request_id, bodies[1].request_id)
    assert.equal(savedId, scenario.expectedSavedId)
    assert.equal(harness.ambiguousSaveRef.current, false)
    assert.deepEqual(harness.calls.ambiguous, [true, false])
    assert.equal(harness.saveAttempt.current, null)
    assert.equal(harness.calls.errors.at(-1), '', 'confirmed success clears the warning')
  }
})

test('G3-5 onAliasDirty only reacts to real boolean changes and preserves the unresolved warning', () => {
  const editor = read('admin/pages/products/ProductEditor.jsx')
  assert.match(editor, /onAliasDirty=\{handleAliasDirty\}/)
  assert.doesNotMatch(editor, /onAliasDirty=\{v=>\{setAliasDirty\(v\);setError\(''\)\}\}/)
  const start = editor.indexOf('  function handleAliasDirty(value) {')
  const end = editor.indexOf('  // Editing a draft field', start)
  assert.ok(start >= 0 && end > start, 'handleAliasDirty source shape changed')
  const source = editor.slice(start, end)
  const state = { dirty: false, error: 'old error', dirtyCalls: 0, errorCalls: [] }
  const aliasDirtyRef = { current: false }
  const ambiguousSaveRef = { current: false }
  const setAliasDirty = value => { state.dirty = value; state.dirtyCalls += 1 }
  const setError = value => { state.error = value; state.errorCalls.push(value) }
  const handleAliasDirty = new Function(
    'aliasDirtyRef', 'ambiguousSaveRef', 'setAliasDirty', 'setError',
    `${source}; return handleAliasDirty`,
  )(aliasDirtyRef, ambiguousSaveRef, setAliasDirty, setError)

  handleAliasDirty(false)
  assert.equal(state.dirtyCalls, 0)
  assert.equal(state.error, 'old error', 'no-op callback must not clear an existing error')

  handleAliasDirty(true)
  assert.equal(state.dirty, true)
  assert.equal(state.dirtyCalls, 1)
  assert.equal(state.error, '')

  state.error = 'new error'
  handleAliasDirty(true)
  assert.equal(state.dirtyCalls, 1)
  assert.equal(state.error, 'new error')

  state.error = 'ambiguous warning'
  ambiguousSaveRef.current = true
  handleAliasDirty(false)
  assert.equal(state.dirty, false)
  assert.equal(state.dirtyCalls, 2)
  assert.equal(state.error, 'ambiguous warning', 'unresolved ambiguous warning is not cleared')

  // applySlice no-op / ambiguity gate leaves errors and state untouched.
  const mutation = editorMutationHarness({ name: 'Silk' })
  mutation.setErrorValue('existing warning')
  assert.equal(mutation.api.setForm(current => ({ ...current })), false)
  assert.equal(mutation.getError(), 'existing warning')
  mutation.ambiguousSaveRef.current = true
  assert.equal(mutation.api.setForm(current => ({ ...current, name: 'Changed' })), false)
  assert.equal(mutation.refs.formRef.current.name, 'Silk')
  assert.equal(mutation.getError(), 'existing warning')
})

// ── Finding 3: manual duplicate retries reuse pending attempt ─────────────
function loadDuplicateModule(api) {
  const source = read('admin/pages/products/product-duplicate.js')
    .replace(/^import .*$/gm, '')
    .replace(/^export /gm, '')
  return new Function('api',
    `${source}; return { duplicateProduct, buildDuplicateBody, copySuffix, duplicateRequestId, clearDuplicateAttempt }`)(api)
}

test('G3-3 manual duplicate retries reuse request_id and suffix until confirmed', async () => {
  const product = {
    id: 'prod-1', name: 'Silk Ribbon', slug: 'silk-ribbon', description: 'Soft',
    care_instructions: 'Hand wash cold', collection: 'fine-silk-ribbons', sort_order: 2,
    images: ['a.jpg'], attribute_config: [], specifications: [], internal_name: '',
  }
  const skus = [{
    id: 'sku-1', attributes: { Colour: 'Red' }, colour: 'Red', colour_hex: '#FF0000',
    width_mm: null, length_m: null, price_gbp: '12.50', stock_qty: 3, is_active: true, images: [],
  }]
  const postBodies = []
  let ok = false
  const api = async (url, options = {}) => {
    if (!options.method) return { product, skus }
    if (options.method === 'POST') {
      postBodies.push(options.body)
      if (!ok) throw new TypeError('Failed to fetch')
      return { id: 'copy-id' }
    }
    if (options.method === 'PATCH') return {}
    throw new Error('unexpected call')
  }
  const mod = loadDuplicateModule(api)

  // First manual attempt fails twice (initial + single ambiguous retry).
  await assert.rejects(() => mod.duplicateProduct('prod-1'), /Failed to fetch/)
  assert.equal(postBodies.length, 2)
  assert.equal(postBodies[0].request_id, postBodies[1].request_id)
  assert.equal(postBodies[0].product.slug, postBodies[1].product.slug)

  // Merchant clicks duplicate again: same request_id and suffix must be reused.
  ok = true
  assert.equal(await mod.duplicateProduct('prod-1'), 'copy-id')
  assert.equal(postBodies.length, 3)
  for (const body of postBodies.slice(1)) {
    assert.equal(body.request_id, postBodies[0].request_id)
    assert.equal(body.product.slug, postBodies[0].product.slug)
  }

  // Confirmed success clears the pending attempt: a later copy is a new request.
  assert.equal(await mod.duplicateProduct('prod-1'), 'copy-id')
  assert.equal(postBodies.length, 4)
  assert.notEqual(postBodies[3].request_id, postBodies[0].request_id)
  assert.notEqual(postBodies[3].product.slug, postBodies[0].product.slug)
})

test('G3-3 slug 409 rotates suffix once, persists it across manual retry, and definite errors/abandonment clear', async () => {
  const product = {
    id: 'prod-1', name: 'Silk Ribbon', slug: 'silk-ribbon', description: '', collection: 'fine-silk-ribbons',
    sort_order: 0, images: [], attribute_config: [], specifications: [], internal_name: '',
  }
  const skus = []

  // 409 slug collision rotates suffix, subsequent ambiguous failures keep it.
  const slugBodies = []
  let slugMode = 'fail'
  const slugApi = async (url, options = {}) => {
    if (!options.method) return { product, skus }
    slugBodies.push(options.body)
    if (slugBodies.length === 1) {
      throw Object.assign(new Error('这个商品网址已经被另一个商品用了，请换一个'), { status: 409 })
    }
    if (slugMode === 'fail') throw new TypeError('Failed to fetch')
    return { id: 'copy-id' }
  }
  const slugMod = loadDuplicateModule(slugApi)
  await assert.rejects(() => slugMod.duplicateProduct('prod-1'), /Failed to fetch/)
  assert.equal(slugBodies.length, 3)
  assert.notEqual(slugBodies[0].product.slug, slugBodies[1].product.slug)
  assert.equal(slugBodies[1].product.slug, slugBodies[2].product.slug)
  assert.equal(slugBodies[0].request_id, slugBodies[2].request_id)
  slugMode = 'ok'
  assert.equal(await slugMod.duplicateProduct('prod-1'), 'copy-id')
  assert.equal(slugBodies[3].request_id, slugBodies[0].request_id)
  assert.equal(slugBodies[3].product.slug, slugBodies[1].product.slug, 'manual retry keeps the rotated suffix')

  // Definite error clears the pending attempt.
  const definiteBodies = []
  let definiteFail = true
  const definiteApi = async (url, options = {}) => {
    if (!options.method) return { product, skus }
    definiteBodies.push(options.body)
    if (definiteFail) throw Object.assign(new Error('商品信息无效'), { status: 400 })
    return { id: 'copy-2' }
  }
  const definiteMod = loadDuplicateModule(definiteApi)
  await assert.rejects(() => definiteMod.duplicateProduct('prod-1'), /商品信息无效/)
  definiteFail = false
  assert.equal(await definiteMod.duplicateProduct('prod-1'), 'copy-2')
  assert.equal(definiteBodies.length, 2)
  assert.notEqual(definiteBodies[1].request_id, definiteBodies[0].request_id)

  // Explicit abandonment clears the pending attempt as well.
  const abandonBodies = []
  let allow = false
  const abandonApi = async (url, options = {}) => {
    if (!options.method) return { product, skus }
    abandonBodies.push(options.body)
    if (!allow) throw new TypeError('Failed to fetch')
    return { id: 'copy-3' }
  }
  const abandonMod = loadDuplicateModule(abandonApi)
  await assert.rejects(() => abandonMod.duplicateProduct('prod-1'), /Failed to fetch/)
  abandonMod.clearDuplicateAttempt('prod-1')
  allow = true
  assert.equal(await abandonMod.duplicateProduct('prod-1'), 'copy-3')
  assert.notEqual(abandonBodies.at(-1).request_id, abandonBodies[0].request_id)
})

// ── Finding 4: duplicateSkuRowError mirrors buildProductPayload cleaning ──
test('G3-4 duplicateSkuRowError uses cleaned config and normalized SKU attributes', () => {
  const config = [{ name: 'Colour', options: [{ value: 'Red' }] }]
  const legacyAlias = helpers.duplicateSkuRowError([
    { attributes: { 颜色: 'Red' } },
    { attributes: { Colour: 'Red' } },
  ], config)
  assert.equal(legacyAlias?.index, 1)
  assert.equal(legacyAlias?.firstIndex, 0)
  assert.equal(legacyAlias?.message, '第 2 行与第 1 行规格相同')

  // buildProductPayload turns both rows into the same normalized attributes.
  const payload = helpers.buildProductPayload({
    isNew: false,
    product: { id: 'prod-1' },
    form: { name: 'Silk', slug: 'silk-ribbon', description: '', collection: 'fine-silk-ribbons', active: true, featured: false, sort_order: 0 },
    images: [],
    attrConfig: config,
    specifications: [],
    skus: [
      { id: 'sku-1', _loaded_stock_qty: 1, attributes: { 颜色: 'Red' }, price_gbp: '5.00', stock_qty: 1, is_active: true },
      { id: 'sku-2', _loaded_stock_qty: 1, attributes: { Colour: 'Red' }, price_gbp: '5.00', stock_qty: 1, is_active: true },
    ],
    deletedSkuIds: [],
  })
  assert.deepEqual(payload.skus.map(sku => sku.attributes), [{ Colour: 'Red' }, { Colour: 'Red' }])

  // Blank-name attributes are dropped by buildProductPayload, not aborting the duplicate check.
  const dirtyConfig = [
    { name: '  ', options: [{ value: 'Red' }] },
    { name: 'Colour', options: [{ value: ' Red ' }] },
  ]
  assert.equal(helpers.duplicateSkuRowError([
    { attributes: { Colour: 'Red' } },
    { attributes: { ' Colour ': 'Red' } },
  ], dirtyConfig)?.index, 1)
  assert.equal(helpers.duplicateSkuRowError([
    { attributes: { Colour: 'Red' } },
    { attributes: { Colour: 'Red' } },
  ], [{ name: '  ', options: [{ value: 'Red' }] }]), null)
})

// ── Finding 6: blank inherited stock and trySave stock normalization ──────
test('G3-6 buildSkuRows normalizes inherited blank/whitespace stock to 0 and trySave mirrors server normalization', () => {
  for (const blank of ['', '   ', null, undefined]) {
    const inherited = {
      id: 'sku-1', attributes: { Colour: 'Blue' }, price_gbp: '12.50',
      stock_qty: blank, images: [], is_active: true,
    }
    const renamed = helpers.buildSkuRows([inherited], [{ Colour: 'Navy' }])
    assert.equal(renamed.next[0].stock_qty, 0, `inherited stock ${JSON.stringify(blank)} becomes 0`)
  }
  const numeric = helpers.buildSkuRows([
    { id: 'sku-2', attributes: { Colour: 'Red' }, stock_qty: '7' },
  ], [{ Colour: 'Crimson' }])
  assert.equal(numeric.next[0].stock_qty, '7', 'non-blank stock strings are preserved')

  assert.equal(helpers.normalizedSkuStock({ id: 'sku-1', stock_qty: '   ', is_active: true }, { fabric: true }), 0)
  assert.equal(helpers.normalizedSkuStock({ id: 'sku-1', stock_qty: '', is_active: true }, { fabric: false }), '')
  assert.equal(helpers.normalizedSkuStock({ id: 'sku-1', stock_qty: '', is_active: false }, { fabric: false }), 0)
  assert.equal(helpers.normalizedSkuStock({ stock_qty: null, is_active: true }, { fabric: false }), 0)
  assert.equal(helpers.normalizedSkuStock({ id: 'sku-1', stock_qty: null, is_active: true }, { fabric: true, draft: true }), 0)
  assert.equal(helpers.normalizedSkuStock({ id: 'sku-1', stock_qty: null, is_active: true }, { fabric: true, draft: false }), null)
  assert.equal(helpers.normalizedSkuStock({ id: 'sku-1', stock_qty: '0.5', is_active: true }, { fabric: true }), '0.5')

  const editor = read('admin/pages/products/ProductEditor.jsx')
  const start = editor.indexOf('  function trySave() {')
  const end = editor.indexOf('\n  async function save() {')
  assert.ok(start >= 0 && end > start, 'trySave source shape changed')
  function trySaveHarness({ collection, active = true, skus, attrConfig = [], initialSkus = [] }) {
    const calls = { saved: 0, errors: [], revealed: [], scrolled: [], confirm: [] }
    const refs = { current: null }
    const factory = new Function(
      'needsReload', 'ambiguousSaveRef', 'save', 'setError', 'aliasDirty', 'reveal',
      'basicRef', 'form', 'isValidProductCollection', 'moreRef', 'isValidProductSlug',
      'optionConfigError', 'attrConfig', 'isFabric', 'fabricShadeError', 'skus',
      'fabricColourNameMissing', 'skuColourValue', 'variantsRef', 'duplicateSkuRowError',
      'scrollVariantRow', 'FABRIC_COLLECTION', 'matrixValue', 'normalizedSkuStock',
      'initialSkus', 'unpricedSkus', 'sellableSkuError', 'catalogueOnly', 'setConfirm',
      `${editor.slice(start, end)}; return trySave`,
    )
    const trySave = factory(
      false,
      { current: false },
      () => { calls.saved += 1 },
      value => calls.errors.push(value),
      false,
      () => {},
      refs, { name: 'Silk', slug: 'silk-ribbon', collection, active },
      helpers.isValidProductCollection, refs, helpers.isValidProductSlug,
      helpers.optionConfigError, attrConfig, collection === 'silk-fabric',
      helpers.fabricShadeError, skus,
      () => false, helpers.skuColourValue, refs, helpers.duplicateSkuRowError,
      index => calls.scrolled.push(index), 'silk-fabric', matrix.matrixValue,
      helpers.normalizedSkuStock, initialSkus, helpers.unpricedSkus,
      helpers.sellableSkuError, false,
      value => calls.confirm.push(value),
    )
    trySave()
    return calls
  }

  const fabricConfig = [{ name: 'Colour', options: [{ value: 'Ivory' }, { value: 'Pearl White' }] }]
  const fabricBlank = trySaveHarness({
    collection: 'silk-fabric',
    active: true,
    attrConfig: fabricConfig,
    skus: [{
      id: 'sku-1', attributes: { Colour: 'Ivory' }, price_gbp: '28.00',
      stock_qty: '  ', _loaded_stock_qty: 3, is_active: true,
    }],
  })
  assert.equal(fabricBlank.saved, 1, 'active fabric blank stock is normalized to 0 by the server and allowed')
  assert.equal(fabricBlank.errors.some(message => /价格或库存格式不正确/.test(message)), false)

  const inactiveBlank = trySaveHarness({
    collection: 'fine-silk-ribbons',
    active: true,
    attrConfig: fabricConfig,
    skus: [
      { id: 'sku-1', attributes: { Colour: 'Ivory' }, price_gbp: '10.00', stock_qty: '', _loaded_stock_qty: 3, is_active: false },
      { id: 'sku-2', attributes: { Colour: 'Pearl White' }, price_gbp: '10.00', stock_qty: 2, _loaded_stock_qty: 2, is_active: true },
    ],
  })
  assert.equal(inactiveBlank.saved, 1, 'inactive SKU blank stock matches the server normalizeBlank rule')

  const activeBlank = trySaveHarness({
    collection: 'fine-silk-ribbons',
    active: true,
    attrConfig: fabricConfig,
    skus: [
      { id: 'sku-1', attributes: { Colour: 'Ivory' }, price_gbp: '10.00', stock_qty: '', _loaded_stock_qty: 3, is_active: true },
      { id: 'sku-2', attributes: { Colour: 'Pearl White' }, price_gbp: '10.00', stock_qty: 2, _loaded_stock_qty: 2, is_active: true },
    ],
  })
  assert.equal(activeBlank.saved, 0)
  assert.match(activeBlank.errors.at(-1), /价格或库存格式不正确/)
  assert.deepEqual(activeBlank.scrolled, [0])
})
