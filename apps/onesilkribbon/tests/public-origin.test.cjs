const { test } = require('node:test')
const assert = require('node:assert/strict')
const { NextResponse } = require('next/server')
const { publicOrigin } = require('../lib/public-origin.js')
const { loadPaymentModule } = require('./helpers/load-payment-module.cjs')

const internal = 'https://localhost:3100/api/unsubscribe'
test('public redirect origin preserves www cookies and respects a separate staging origin', t => {
  const previous = process.env.NEXT_PUBLIC_SITE_URL
  t.after(() => {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_SITE_URL
    else process.env.NEXT_PUBLIC_SITE_URL = previous
  })
  process.env.NEXT_PUBLIC_SITE_URL = 'https://onesilkribbon.com/'
  const www = new Request(internal, { headers: { host: 'www.onesilkribbon.com' } })
  assert.equal(publicOrigin(www), 'https://www.onesilkribbon.com')
  const unknown = new Request(internal, { headers: { host: 'other.example', 'x-forwarded-host': 'other.example' } })
  assert.equal(publicOrigin(unknown), 'https://onesilkribbon.com')
  process.env.NEXT_PUBLIC_SITE_URL = 'https://staging.example/'
  assert.equal(publicOrigin(www), 'https://staging.example')
})

test('unsubscribe keeps query values and sends confirmation forms back to the public site', async () => {
  const { GET, POST } = loadPaymentModule('app/api/unsubscribe/route.js', {
    publicOrigin, NextResponse, normalizeEmail: value => value, verifyUnsubscribeToken: () => false,
  }, '({ GET, POST })')
  const query = '?email=buyer%2Btest%40example.org&token=example'
  const page = await GET(new Request(internal + query))
  assert.equal(page.headers.get('location'), 'https://onesilkribbon.com/unsubscribe' + query)
  const form = await POST(new Request(internal, { method: 'POST', body: new URLSearchParams(query) }))
  assert.equal(form.status, 303)
  assert.equal(form.headers.get('location'), 'https://onesilkribbon.com/unsubscribe?error=1')
  const oneClick = await POST(new Request(internal + query, { method: 'POST' }))
  assert.equal(oneClick.status, 400)
  assert.equal(oneClick.headers.has('location'), false)
})
