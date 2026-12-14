const { test } = require('node:test')
const assert = require('node:assert/strict')
const { bulkCostTargets } = require('../admin/lib/profit.js')

const fabric = { id: 'a', products: { collection: 'silk-fabric' } }
const ribbon = { id: 'b', products: { collection: 'ribbon' } }

test('bulk costs exclude draft, inactive and already priced SKUs including explicit zero', () => {
  const rows = [fabric, ribbon, { ...ribbon, id: null }, { ...ribbon, id: 'c', is_active: false }]
  assert.deepEqual(bulkCostTargets(rows, { b: '0' }), { targets: [fabric], mixedUnits: false })
  assert.deepEqual(bulkCostTargets(rows, { a: '15.60', b: '0' }), { targets: [], mixedUnits: false })
})

test('bulk cost cannot apply the same amount to both metres and pieces', () => {
  assert.equal(bulkCostTargets([fabric, ribbon], {}).mixedUnits, true)
  assert.equal(bulkCostTargets([fabric], {}).mixedUnits, false)
})
