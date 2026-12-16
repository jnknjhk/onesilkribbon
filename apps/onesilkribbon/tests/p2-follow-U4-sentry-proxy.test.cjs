const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { tryToParsePath } = require('next/dist/lib/try-to-parse-path')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')

function loadServerSentryOptions() {
  let options
  const context = vm.createContext({
    Sentry: {
      init(value) { options = value },
      requestDataIntegration: value => value,
    },
    telemetryPrivacyHooks: {
      beforeSend: value => value,
      beforeSendTransaction: value => value,
      beforeSendSpan: value => value,
      beforeBreadcrumb: value => value,
    },
    resolveSentryDsn: value => value,
    process: { env: { NODE_ENV: 'production' } },
  })
  vm.runInContext(
    read('sentry.server.config.js').replace(/^import .*$/gm, '').replace(/^export /gm, ''),
    context,
  )
  return options
}

function loadProxyConfig() {
  const source = read('proxy.js').replace(/^import .*$/gm, '').replace(/^export /gm, '')
  return new Function('NextResponse', 'adminMiddleware', `${source}; return { config }`)(
    {},
    () => null,
  ).config
}

test('sentry.server tracesSampler drops proxy/middleware transactions and keeps 10% sampling for pages and APIs', () => {
  const options = loadServerSentryOptions()
  assert.equal(options.tracesSampleRate, 0.1)
  assert.equal(typeof options.tracesSampler, 'function')

  const sampler = options.tracesSampler
  for (const samplingContext of [
    { name: 'middleware GET' },
    { name: 'middleware POST' },
    { name: 'middleware' },
    { name: 'proxy GET' },
    { transactionContext: { name: 'middleware GET' } },
    { attributes: { 'next.span_name': 'middleware HEAD' } },
    { attributes: { 'next.span_type': 'Middleware.execute' } },
    { op: 'middleware' },
    { transactionContext: { op: 'middleware' } },
  ]) {
    assert.equal(sampler(samplingContext), 0, JSON.stringify(samplingContext))
  }

  for (const samplingContext of [
    { name: 'GET /api/products' },
    { name: 'GET' },
    { name: 'POST /api/admin/products' },
    { transactionContext: { name: 'GET /collections/silk' } },
    { name: 'GET /middleware-docs' },
    {},
  ]) {
    assert.equal(sampler(samplingContext), 0.1, JSON.stringify(samplingContext))
    assert.equal(sampler({ ...samplingContext, inheritOrSampleWith: () => 0.25 }), 0.25)
  }
})

test('proxy matcher excludes only static asset prefixes and keeps every dynamic/admin route protected', () => {
  const config = loadProxyConfig()
  assert.deepEqual(config.matcher, [
    '/((?!_next/static|_next/image|images/|storage/|favicon.ico|robots.txt|sitemap.xml).*)',
  ])
  const match = new RegExp(tryToParsePath(config.matcher[0]).regexStr)

  for (const pathname of [
    '/',
    '/admin',
    '/admin/products',
    '/admin-login',
    '/api/admin',
    '/api/admin/products',
    '/api/admin/products/fake.png',
    '/api/user/profile',
    '/api/settings',
    '/collections/silk',
    '/journal/story',
  ]) {
    assert.equal(match.test(pathname), true, `${pathname} must still pass through Proxy`)
  }

  for (const pathname of [
    '/_next/static/chunks/app.js',
    '/_next/image',
    '/images/logo.png',
    '/images/silk-gallery/hero-desktop.jpg',
    '/storage/v1/object/public/media/display-webp-v1/a.webp',
    '/favicon.ico',
    '/robots.txt',
    '/sitemap.xml',
  ]) {
    assert.equal(match.test(pathname), false, `${pathname} is a static asset and must bypass Proxy`)
  }
})
