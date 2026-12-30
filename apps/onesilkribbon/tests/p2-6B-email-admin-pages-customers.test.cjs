const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const app = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(app, file), 'utf8').replace(/\r\n/g, '\n')

test('subscriber CSV reports unsubscribed contacts and neutralises formula cells', async () => {
  const source = read('admin/pages/customers/CustomersPage.jsx')
  const ordersSource = read('admin/pages/orders/OrdersList.jsx')
  assert.match(source, /import \{[^}]*\bcsvField\b[^}]*\} from ['"]\.\.\/\.\.\/lib\/format['"]/)
  assert.match(ordersSource, /import \{[^}]*\bcsvField\b[^}]*\} from ['"]\.\.\/\.\.\/lib\/format['"]/)
  const { csvField } = await import(pathToFileURL(path.join(app, 'admin/lib/format.js')).href)

  const statusExpression = source.match(/r\.status === 'unsubscribed' \? 'Unsubscribed' : r\.verified \? 'Verified' : 'Pending'/)
  assert.ok(statusExpression, 'CSV status must prefer unsubscribed over verified')
  const status = new Function('r', `return (${statusExpression[0]})`)
  assert.equal(status({ status: 'unsubscribed', verified: false }), 'Unsubscribed')
  assert.equal(status({ status: 'unsubscribed', verified: true }), 'Unsubscribed')
  assert.equal(status({ status: 'active', verified: true }), 'Verified')
  assert.equal(status({ status: 'pending', verified: false }), 'Pending')

  const formula = '=HYPERLINK("https://evil.example","click")'
  assert.equal(csvField(formula), `"'=HYPERLINK(""https://evil.example"",""click"")"`)
  for (const value of ['+cmd|calc', '-2+3', '@SUM(A1)', '\t=1+1', '\r=1+1']) {
    const out = csvField(value)
    assert.ok(out.replace(/^"/, '').startsWith("'"), `${JSON.stringify(value)} -> ${out}`)
  }
  assert.equal(csvField('buyer@example.test'), 'buyer@example.test')
  assert.equal(csvField('a,b"c'), '"a,b""c"')
  assert.equal(csvField('a\u0000b'), 'a b')
  assert.equal(csvField(null), '')
})

test('subscriber list uses the aborting list hook and reloads through it after mutations', () => {
  const source = read('admin/pages/customers/CustomersPage.jsx')
  const subscriberList = source.slice(source.indexOf('function SubscriberList'))
  assert.match(subscriberList, /useListRequest\(`\/api\/admin\/subscribers\?\$\{params\}`\)/)
  assert.doesNotMatch(subscriberList, /\.then\(setData\)/)
  assert.match(subscriberList, /if \(q\) params\.set\('search', q\)/)
  assert.match(subscriberList, /if \(source\) params\.set\('source', source\)/)
  assert.match(subscriberList, /body: row\.id \? \{ id: row\.id, unsubscribed \} : \{ email: row\.email, unsubscribed \}/)
  assert.match(subscriberList, /reload\(\)/)
})
