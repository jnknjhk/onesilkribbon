const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')
const load = source => import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'))

test('PayPal confirmation proof rejects tampering, wrong order and expiration', async () => {
  process.env.SUPABASE_SERVICE_KEY = 'test-only-secret'
  const { createPaymentProof, paymentProofDetails } = await load(read('lib/payment-proof.js'))
  const proof = createPaymentProof('OSR-TEST')
  assert.equal(paymentProofDetails(proof, 'OSR-TEST').orderNumber, 'OSR-TEST')
  assert.equal(paymentProofDetails(proof, 'OSR-OTHER'), null)
  assert.equal(paymentProofDetails(proof + '0', 'OSR-TEST'), null)
  assert.equal(paymentProofDetails(null, 'OSR-TEST'), null)
  const originalNow = Date.now
  try {
    Date.now = () => originalNow() + 86400001
    assert.equal(paymentProofDetails(proof, 'OSR-TEST'), null)
  } finally { Date.now = originalNow }
})

test('description filtering removes scripts, handlers and unsafe URLs while retaining formatting', async () => {
  const sanitizer = require('sanitize-html')
  const source = read('lib/product-content.js').replace("import sanitizeHtml from 'sanitize-html'", 'const sanitizeHtml = globalThis.__testSanitizer')
  globalThis.__testSanitizer = sanitizer
  try {
    const { safeProductHtml } = await load(source)
    const html = safeProductHtml('<script>alert(1)</script><img src=x onerror=alert(1)><strong>Silk</strong>\n<a href="javascript:alert(1)">bad</a><a href="https://example.com">good</a>')
    assert.doesNotMatch(html, /script|onerror|<img|javascript:/)
    assert.match(html, /<strong>Silk<\/strong>/)
    assert.match(html, /href="https:\/\/example.com"/)
    assert.equal(safeProductHtml(null), '')
  } finally { delete globalThis.__testSanitizer }
})

test('confirmation page never invents an order or clears the basket on entry', () => {
  const source = read('app/order-confirmed/OrderConfirmedClient.jsx')
  assert.doesNotMatch(source, /OSR-2026-0001/)
  assert.match(source, /if \(status !== 'confirmed'\) return/)
  assert.match(source, /saved\?\.sessionId \|\| saved\?\.token/)
  assert.match(source, /reference !== checkoutRef/)
  assert.match(source, /api\/order-status/)
  assert.match(source, /status !== 'confirmed'/)
})

test('reset form verifies token_hash on the server and handles cross-browser failures', () => {
  const source = read('app/account/reset-password/page.jsx')
  assert.match(source, /getSession\(/)
  assert.match(source, /token_hash/)
  assert.match(source, /\/api\/auth\/recovery/)
  assert.match(source, /exchangeCodeForSession\(/)
  assert.match(source, /different browser/)
  assert.match(source, /subscription.unsubscribe\(/)
  assert.match(source, /15000/)
})

test('recovery route is in the global no-referrer header list', () => {
  const source = read('next.config.js')
  const list = source.slice(source.indexOf('...['), source.indexOf('].map(source'))
  assert.match(list, /'\/api\/auth\/recovery'/)
  assert.match(source, /key:\s*'Referrer-Policy',\s*value:\s*'no-referrer'/)
})

test('status endpoint verifies scoped cookie, reports pending and never leaks customer data', async () => {
  let order = { status: 'pending', payment_method: 'stripe', payment_intent_id: 'cs_test_abcdefghijklmnopqrstuvwxyz' }
  globalThis.__statusDb = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: order }) }) }) }) }
  const proofs = await load(read('lib/payment-proof.js'))
  globalThis.__statusProofs = proofs
  const source = read('app/api/order-status/route.js')
    .replace("import { supabaseAdmin } from '@osr/core/lib/supabase'", 'const supabaseAdmin = globalThis.__statusDb')
    .replace("import { paymentProofDetails, readConfirmationCookie } from '@/lib/payment-proof'", 'const {paymentProofDetails,readConfirmationCookie}=globalThis.__statusProofs')
  try {
    const { GET } = await load(source)
    const req = new Request('https://example.com/api/order-status?order=OSR-TEST',{
      headers:{cookie:`${proofs.confirmationCookieName('OSR-TEST')}=${proofs.createPaymentProof('OSR-TEST')}`},
    })
    assert.deepEqual(await (await GET(req)).json(), { status: 'pending' })
    order = { ...order, status: 'paid', payment_intent_id: 'pi_paid' }
    const paid = await GET(req)
    assert.equal(paid.headers.get('cache-control'), 'no-store')
    assert.deepEqual(await paid.json(), { status: 'confirmed' })
    order = null
    assert.equal((await GET(req)).status, 404)
    assert.equal((await GET(new Request('https://example.com/api/order-status?order=OSR-TEST'))).status, 400)
  } finally { delete globalThis.__statusDb; delete globalThis.__statusProofs }
})

test('the Irish checkout accepts Dublin 6W and standard routing keys', () => {
  const source = fs.readFileSync(path.join(__dirname,'../lib/checkout-countries.js'),'utf8')
  const pattern = source.match(/code:'IE'[^\n]+postcodeReg:\/(.*?)\/i/)[1]
  const valid = new RegExp(pattern,'i')
  for (const value of ['D6W A1B2','d6wa1b2','D01 F5P2']) assert.equal(valid.test(value),true)
  for (const value of ['D7W A1B2','A6W A1B2','D6W']) assert.equal(valid.test(value),false)
})
