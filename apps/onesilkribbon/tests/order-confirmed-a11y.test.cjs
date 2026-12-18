const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')

test('order confirmation actions are one semantic interactive element each', () => {
  const source = read('app/order-confirmed/OrderConfirmedClient.jsx')
  const actions = source.split('{/* Actions */}')[1].split('<style')[0]
  assert.equal((actions.match(/<Link/g) || []).length, 2)
  assert.equal((actions.match(/<button/g) || []).length, 0, 'no button nested inside a link')
  assert.match(actions, /<Link href=\{`\/track-order\?order=\$\{encodeURIComponent\(orderNumber\)\}`\} className="btn-primary"/)
  assert.match(actions, /<Link href="\/collections" className="btn-secondary"/)
  assert.match(actions, /Track My Order/)
  assert.match(actions, /Continue Shopping/)
})

test('the same two destinations are preserved', () => {
  const source = read('app/order-confirmed/OrderConfirmedClient.jsx')
  assert.match(source, /\/track-order\?order=\$\{encodeURIComponent\(orderNumber\)\}/)
  assert.match(source, /href="\/collections"/)
})
