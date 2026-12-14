const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')

test('FAQ returns wording matches the Shipping & Returns policy', () => {
  const faq = read('app/faq/faq-data.js')
  const policy = read('app/shipping-returns/page.jsx')
  for (const phrase of [
    'fixed catalogue colours, widths and lengths',
    'outside our standard catalogue options',
    'statutory rights',
    'faulty or not as described',
  ]) {
    assert.match(faq, new RegExp(phrase), `FAQ 缺少政策措辞：${phrase}`)
  }
  assert.match(policy, /fixed catalogue colours, widths and lengths/)
  assert.match(policy, /outside our standard catalogue options/)
  assert.match(policy, /statutory/i)
  assert.doesNotMatch(faq, /Cut-to-length, custom-made, and personalised products cannot be returned/)
  assert.doesNotMatch(faq, /Minimum order is typically 10 metres/)
})

test('bespoke enquiry uses a real form with required fields, honeypot and visible errors', () => {
  const page = read('app/bespoke/page.jsx')
  assert.match(page, /<form onSubmit=\{handleSubmit\}/)
  assert.match(page, /type: 'email'/)
  assert.match(page, /maxLength: 254/)
  assert.match(page, /name="website"/)
  assert.match(page, /role="alert"/)
  assert.match(page, /aria-busy=/)
  assert.match(page, /event\.currentTarget\.elements\.namedItem/)
  assert.match(page, /event\.preventDefault\(\)/)
  assert.doesNotMatch(page, /if \(!form\.name \|\| !form\.email\) return/)
})
