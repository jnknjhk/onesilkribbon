const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const load = () => import(pathToFileURL(path.join(root, 'lib/csp.js')).href)

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = path.posix.join(dir, entry.name)
    if (entry.isDirectory()) walk(rel, out)
    else if (/\.(?:js|jsx)$/.test(entry.name)) out.push(rel)
  }
  return out
}

test('every inline JSON-LD script and the consent-gated GA loader receive the request nonce', () => {
  const layout = read('app/layout.jsx')
  assert.match(layout, /import \{ headers \} from 'next\/headers'/)
  assert.match(layout, /requestHeaders\.get\('x-nonce'\)/)
  assert.match(layout, /<script[\s\S]*?type="application\/ld\+json"[\s\S]*?nonce=\{nonce\}[\s\S]*?organizationSchema/)
  assert.match(layout, /<Analytics nonce=\{nonce\} \/>/)
  assert.match(read('components/Analytics.jsx'), /<GoogleAnalytics gaId=\{GA_ID\} nonce=\{nonce\} \/>/)

  const scriptFiles = []
  for (const file of walk('app')) {
    const source = read(file)
    const tags = [...source.matchAll(/<script\b[^>]*>/g)].map(match => match[0])
    for (const tag of tags) {
      assert.match(tag, /type="application\/ld\+json"/, `${file} has an unexpected non-JSON-LD script tag`)
      assert.match(tag, /nonce=\{nonce\}/, `${file} JSON-LD script is missing nonce`)
    }
    if (tags.length) scriptFiles.push(file)
  }
  assert.ok(scriptFiles.includes('app/collections/[slug]/page.jsx'))
  assert.ok(scriptFiles.includes('app/collections/[slug]/[productSlug]/page.jsx'))
  for (const file of scriptFiles) {
    if (file === 'app/layout.jsx') continue
    assert.match(read(file), /requestCspNonce\(\)/, `${file} must read the request nonce`)
    assert.match(read(file), /await requestCspNonce\(\)/, `${file} must await the request nonce`)
  }
})

test('CSP policy is report-only, nonce + strict-dynamic for scripts, and adds optional origins', async () => {
  const { createCspNonce, buildContentSecurityPolicy, cspHeaderName, buildCspRequestHeaders } = await load()
  const nonce = createCspNonce()
  assert.match(nonce, /^[A-Za-z0-9+/_-]+={0,2}$/)
  assert.notEqual(createCspNonce(), nonce)

  const policy = buildContentSecurityPolicy({
    nonce,
    supabaseUrl: 'https://db.example.test/rest/v1',
    sentryDsn: 'https://abc@o1.ingest.sentry.io/123',
  })
  assert.match(policy, new RegExp(`script-src 'self' 'nonce-${nonce.replace(/[+/=]/g, '\\$&')}' 'strict-dynamic'`))
  assert.doesNotMatch(policy, /script-src[^;]*unsafe-inline/)
  assert.match(policy, /style-src 'self' 'unsafe-inline'/)
  assert.match(policy, /object-src 'none'/)
  assert.match(policy, /frame-ancestors 'none'/)
  assert.match(policy, /upgrade-insecure-requests/)
  assert.match(policy, /connect-src [^;]*https:\/\/db\.example\.test/)
  assert.match(policy, /connect-src [^;]*https:\/\/o1\.ingest\.sentry\.io/)
  assert.equal(cspHeaderName(), 'Content-Security-Policy-Report-Only')

  const request = buildCspRequestHeaders(nonce, { dev: true })
  assert.match(request.value, /'unsafe-eval'/)
  assert.doesNotMatch(request.value, /upgrade-insecure-requests/)
  assert.equal(request.headers['x-nonce'], nonce)
  assert.equal(request.headers['content-security-policy-report-only'], request.value)
  assert.throws(() => buildContentSecurityPolicy({ nonce: 'bad; nonce' }), /valid CSP nonce/)
})
