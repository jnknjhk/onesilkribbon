const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { presentation } = require('../admin/pages/products/product-presentation.js')

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')

test('fabric previews treat under one metre as sold out without capping larger stock', () => {
  const product = {
    collection: 'silk-fabric', name: 'Fabric', slug: 'fabric', images: ['a.jpg'],
    attribute_config: [{
      name: 'Colour',
      options: [
        { value: 'Red', image: 'red.jpg' },
        { value: 'Blue', image: 'blue.jpg' },
        { value: 'Green', image: 'green.jpg' },
      ],
    }],
    specifications: [{ key: 'Max continuous cut', value: '5 m' }],
  }
  const sku = (id, colour, stock_qty, colour_hex) => ({
    id, colour, attributes: { Colour: colour }, stock_qty, price_gbp: 10,
    colour_hex, images: [], is_active: true,
  })
  const view = presentation(product, [
    sku('1', 'Red', 0.5, '#ff0000'),
    sku('2', 'Blue', 3.2, '#0000ff'),
    sku('3', 'Green', 1, '#00ff00'),
  ])
  assert.deepEqual(view.previews.map(row => row.stock), [0, 3.2, 1])
  assert.equal(view.summary.stock_total, 4.2)
})

test('editor wiring uses the new validation, slug, dirty and error helpers', () => {
  const editor = read('admin/pages/products/ProductEditor.jsx')
  assert.match(editor, /fabricShadeError\(skus, attrConfig\)/)
  assert.match(editor, /duplicateSkuRowError\(skus, attrConfig\)/)
  assert.match(editor, /optionConfigError\(attrConfig\)/)
  assert.match(editor, /isValidProductSlug\(slug\)/)
  assert.match(editor, /useDeferredValue\(skus\)/)
  assert.match(editor, /archivedSkus/)
  assert.match(editor, /slugTouched=\{slugTouched\}/)
  assert.match(editor, /setForm=\{sidebarSetForm\}/)
  assert.match(editor, /describeSaveError\(e\)/)
  assert.match(editor, /saveFailureRecovery\(e, \{ isNew \}\)/)
  assert.match(editor, /function applySlice\(ref, setState, update\)/)
  assert.match(editor, /applyEditorUpdate\(ref\.current, update\)/)
  assert.match(editor, /const setForm = update => applySlice\(formRef, setFormState, update\)/)
  assert.match(editor, /const setSkus = update => applySlice\(skusRef, setSkusState, update\)/)
  assert.doesNotMatch(editor, /setDirty\(true\)/)
  assert.doesNotMatch(editor, /clearSaveAttempt/)
  assert.doesNotMatch(editor, /JSON\.stringify\(\[form, images, specifications, attrConfig, skus, deletedSkuIds\]\)/)
  assert.doesNotMatch(editor, /const altered = skus\.filter\(k=>k\.is_active!==false && k\._shadeEdited\)/)
  assert.match(read('admin/pages/products/ProductBasicCard.jsx'), /nextNameSlug\(p\.slug, name, \{ isNew, slugTouched \}\)/)
  assert.match(read('admin/pages/products/ProductOptionsCard.jsx'), /aria-invalid=\{duplicateOption/)
})
