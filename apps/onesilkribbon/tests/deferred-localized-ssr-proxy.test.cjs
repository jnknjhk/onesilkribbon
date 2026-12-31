const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { NextRequest, NextResponse } = require('next/server')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const { REQUEST_LANG_HEADER, localeFromPathname } = require('../lib/request-locale.js')
const { createCspNonce, buildCspRequestHeaders, cspHeaderName, buildBaselineContentSecurityPolicy, shouldEmitNonceCspReportOnly } = require('../lib/csp.js')

function loadProxy(adminMiddleware) {
  const source = read('proxy.js').replace(/^import .*$/gm, '').replace(/^export /gm, '')
  return new Function('NextResponse', 'adminMiddleware', 'localeFromPathname',
    'createCspNonce', 'buildCspRequestHeaders', 'cspHeaderName', 'buildBaselineContentSecurityPolicy', 'shouldEmitNonceCspReportOnly',
    source + '; return { proxy, config }')(
      NextResponse, adminMiddleware, localeFromPathname,
      createCspNonce, buildCspRequestHeaders, cspHeaderName, buildBaselineContentSecurityPolicy, shouldEmitNonceCspReportOnly,
    )
}

function request(pathname, headers = {}) {
  const url = new URL(pathname, 'https://onesilkribbon.com')
  return { nextUrl: url, url: url.href, headers: new Headers(headers) }
}

const overrideNames = response =>
  (response.headers.get('x-middleware-override-headers') || '').split(',').filter(Boolean)

test('localeFromPathname only accepts an exact target locale as the first segment', () => {
  for (const code of ['zh', 'de', 'fr', 'es', 'it', 'ja']) {
    assert.equal(localeFromPathname('/' + code), code)
    assert.equal(localeFromPathname('/' + code + '/'), code)
    assert.equal(localeFromPathname('/' + code + '/collections/fine-silk-ribbons'), code)
  }
  for (const pathname of ['/', '', '/collections', '/zh-CN', '/zhfoo', '/admin/zh', '/collections/zh', '/de-DE/x', null, undefined]) {
    assert.equal(localeFromPathname(pathname), '', String(pathname))
  }
  assert.equal(REQUEST_LANG_HEADER, 'x-osr-lang')
})

test('proxy keeps the collection search redirect, enforces baseline CSP on ISR pages, and injects per-request nonces on dynamic pages', async () => {
  const { proxy } = loadProxy(() => NextResponse.next())
  const redirect = await proxy(request('/collections?q=%7Bsearch_term_string%7D', { [REQUEST_LANG_HEADER]: 'fr' }))
  assert.equal(redirect.status, 308)
  assert.equal(redirect.headers.get('location'), 'https://onesilkribbon.com/collections')

  // ISR localized page: enforced baseline CSP, no stale Report-Only nonce, spoofed headers stripped.
  const localized = await proxy(new NextRequest('https://onesilkribbon.com/fr/collections/fine-silk-ribbons', {
    headers: {
      cookie: 'session=abc', 'user-agent': 'test-agent', [REQUEST_LANG_HEADER]: 'de',
      'x-nonce': 'spoofed', 'content-security-policy': "script-src 'nonce-spoofed'",
      'content-security-policy-report-only': "script-src 'nonce-spoofed'",
    },
  }))
  assert.equal(localized.headers.get('x-middleware-next'), '1')
  const names = overrideNames(localized)
  assert.ok(names.includes('cookie'))
  assert.ok(names.includes('user-agent'))
  assert.ok(names.includes(REQUEST_LANG_HEADER))
  assert.ok(!names.includes('x-nonce'))
  assert.ok(!names.includes('content-security-policy-report-only'))
  assert.ok(!names.includes('content-security-policy'))
  assert.equal(localized.headers.get('x-middleware-request-content-security-policy'), null)
  assert.equal(localized.headers.get('x-middleware-request-cookie'), 'session=abc')
  assert.equal(localized.headers.get('x-middleware-request-user-agent'), 'test-agent')
  assert.equal(localized.headers.get('x-middleware-request-' + REQUEST_LANG_HEADER), 'fr',
    'client-supplied locale header must be replaced with the path locale')
  assert.match(localized.headers.get('Content-Security-Policy') || '', /frame-ancestors 'none'/)
  assert.equal(localized.headers.get('Content-Security-Policy-Report-Only'), null)

  // Dynamic PDP / checkout route: enforced baseline CSP + fresh per-request nonce in Report-Only.
  const dynamicPdp = await proxy(new NextRequest('https://onesilkribbon.com/collections/fine-silk-ribbons/ivory-silk', {
    headers: { cookie: 'session=abc', 'x-nonce': 'spoofed' },
  }))
  const dpNames = overrideNames(dynamicPdp)
  assert.ok(dpNames.includes('x-nonce'))
  assert.ok(dpNames.includes('content-security-policy-report-only'))
  const nonce = dynamicPdp.headers.get('x-middleware-request-x-nonce')
  assert.match(nonce, /^[A-Za-z0-9+/_-]+={0,2}$/)
  assert.notEqual(nonce, 'spoofed')
  const policy = dynamicPdp.headers.get('x-middleware-request-content-security-policy-report-only')
  assert.match(policy, new RegExp(`'nonce-${nonce.replace(/[+/=]/g, '\\$&')}'`))
  assert.match(policy, /'strict-dynamic'/)
  assert.doesNotMatch(policy, /script-src[^;]*unsafe-inline/)
  assert.equal(dynamicPdp.headers.get('Content-Security-Policy-Report-Only'), policy)
  assert.match(dynamicPdp.headers.get('Content-Security-Policy') || '', /object-src 'none'/)

  const dynamicAgain = await proxy(new NextRequest('https://onesilkribbon.com/checkout', {
    headers: { cookie: 'session=abc' },
  }))
  assert.notEqual(dynamicAgain.headers.get('x-middleware-request-x-nonce'), nonce, 'each dynamic request gets a fresh nonce')

  const english = await proxy(new NextRequest('https://onesilkribbon.com/collections/fine-silk-ribbons', {
    headers: { cookie: 'session=abc', [REQUEST_LANG_HEADER]: 'fr', 'x-nonce': 'spoofed' },
  }))
  const englishNames = overrideNames(english)
  assert.ok(englishNames.includes('cookie'))
  assert.ok(!englishNames.includes(REQUEST_LANG_HEADER), 'spoofed locale header must be stripped on English routes')
  assert.equal(english.headers.get('x-middleware-request-' + REQUEST_LANG_HEADER), null)
  assert.equal(english.headers.get('x-middleware-request-cookie'), 'session=abc')
  assert.equal(english.headers.get('x-middleware-request-x-nonce'), null)
  assert.match(english.headers.get('Content-Security-Policy') || '', /base-uri 'self'/)
})

test('proxy updates existing admin override header lists without dropping other overrides', async () => {
  const forwarded = () => NextResponse.next({ request: { headers: new Headers({
    cookie: 'test-session=refreshed',
    'x-osr-admin-email': 'admin@example.test',
    [REQUEST_LANG_HEADER]: 'de',
  }) } })
  const { proxy } = loadProxy(async () => forwarded())
  const localizedAdmin = await proxy(request('/zh/api/admin/products', { cookie: 'old=1', [REQUEST_LANG_HEADER]: 'fr' }))
  for (const name of ['cookie', 'x-osr-admin-email', REQUEST_LANG_HEADER]) {
    assert.ok(overrideNames(localizedAdmin).includes(name), name)
  }
  assert.equal(localizedAdmin.headers.get('x-middleware-request-cookie'), 'test-session=refreshed')
  assert.equal(localizedAdmin.headers.get('x-middleware-request-x-osr-admin-email'), 'admin@example.test')
  assert.equal(localizedAdmin.headers.get('x-middleware-request-' + REQUEST_LANG_HEADER), 'zh')
  assert.ok(localizedAdmin.headers.get('Content-Security-Policy'))

  const englishAdmin = await proxy(request('/admin/products', { cookie: 'old=1', [REQUEST_LANG_HEADER]: 'fr' }))
  assert.deepEqual(overrideNames(englishAdmin).sort(), [
    'content-security-policy-report-only', 'cookie', 'x-nonce', 'x-osr-admin-email',
  ])
  assert.equal(englishAdmin.headers.get('x-middleware-request-' + REQUEST_LANG_HEADER), null)
  assert.equal(englishAdmin.headers.get('x-middleware-request-x-osr-admin-email'), 'admin@example.test')
  assert.equal(englishAdmin.headers.get('x-middleware-request-cookie'), 'test-session=refreshed')
  assert.ok(englishAdmin.headers.get('Content-Security-Policy'))
  assert.ok(englishAdmin.headers.get('Content-Security-Policy-Report-Only'))
})

test('API responses pass through without CSP headers and strip client-supplied security headers', async () => {
  const { proxy } = loadProxy(() => NextResponse.next())
  const api = await proxy(new NextRequest('https://onesilkribbon.com/api/search?q=silk', {
    headers: { cookie: 'session=abc', 'x-nonce': 'spoofed', 'content-security-policy-report-only': 'spoofed', [REQUEST_LANG_HEADER]: 'fr' },
  }))
  const names = overrideNames(api)
  assert.ok(names.includes('cookie'))
  for (const name of ['x-nonce', 'content-security-policy-report-only', REQUEST_LANG_HEADER]) {
    assert.equal(names.includes(name), false, name)
    assert.equal(api.headers.get('x-middleware-request-' + name), null, name)
  }
  assert.equal(api.headers.get('Content-Security-Policy'), null)
  assert.equal(api.headers.get('Content-Security-Policy-Report-Only'), null)
})

test('proxy leaves redirects and denied responses untouched and tolerates minimal mocks', async () => {
  const redirect = NextResponse.redirect(new URL('https://onesilkribbon.com/admin-login'))
  redirect.headers.set('x-middleware-request-' + REQUEST_LANG_HEADER, 'de')
  const { proxy } = loadProxy(async () => redirect)
  const result = await proxy(request('/fr/admin', { [REQUEST_LANG_HEADER]: 'fr' }))
  assert.equal(result, redirect)
  assert.equal(result.headers.get('x-middleware-request-' + REQUEST_LANG_HEADER), 'de')
  assert.equal(result.headers.get('x-middleware-override-headers'), null)

  const denied = NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const deniedProxy = loadProxy(async () => denied).proxy
  assert.equal(await deniedProxy(request('/fr/api/admin/products')), denied)
  assert.equal(denied.headers.get('x-middleware-override-headers'), null)

  const minimal = loadProxy(() => NextResponse.next()).proxy
  const noHeaders = minimal({ nextUrl: new URL('https://onesilkribbon.com/fr'), url: 'https://onesilkribbon.com/fr' })
  assert.equal(noHeaders.headers.get('x-middleware-request-' + REQUEST_LANG_HEADER), 'fr')
  assert.ok(overrideNames(noHeaders).includes(REQUEST_LANG_HEADER))
  assert.ok(noHeaders.headers.get('Content-Security-Policy'))
  assert.equal(noHeaders.headers.get('Content-Security-Policy-Report-Only'), null)

  const noResponseHeaders = { status: 200 }
  const headersMissingProxy = loadProxy(() => noResponseHeaders).proxy
  assert.equal(await headersMissingProxy(request('/fr')), noResponseHeaders)

  const { config } = loadProxy(() => NextResponse.next())
  assert.deepEqual(config.matcher, [
    '/((?!_next/static|_next/image|images/|storage/|favicon.ico|robots.txt|sitemap.xml).*)',
  ])
})
