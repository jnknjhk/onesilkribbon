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

test('root layout stays static and JSON-LD/static pages do not depend on request nonces', () => {
  const layout = read('app/layout.jsx')
  assert.doesNotMatch(layout, /from 'next\/headers'|await headers\(\)|requestHeaders|x-osr-lang|x-nonce/)
  assert.match(layout, /export default function RootLayout/)
  assert.match(layout, /<StoreDocument/)
  assert.match(layout, /__html: safeJsonLd\(organizationSchema\)/)
  assert.match(layout, /<LanguageProvider(?:\s+skipOnLocalizedRoute)?>/)
  assert.match(layout, /localizedPrefixes=\{targets\}/)
  assert.match(layout, /welcomePopup=/)
  assert.doesNotMatch(layout, /nonce=\{/)
  const analytics = read('components/Analytics.jsx')
  assert.match(analytics, /<GoogleAnalytics gaId=\{GA_ID\} \/>/)
  assert.doesNotMatch(analytics, /nonce/)

  const localizedLayout = read('app/[lang]/layout.jsx')
  assert.match(localizedLayout, /targets\.includes\(lang\)[\s\S]*notFound\(\)/)
  assert.match(localizedLayout, /localizedChromeEntries\(lang\)/)
  assert.match(localizedLayout, /<LanguageProvider initialLang=\{lang\} initialEntries=\{entries\}>/)
  assert.match(localizedLayout, /<main>\{children\}<\/main>/)
  assert.match(localizedLayout, /export function generateStaticParams\(\)/)
  const shell = fs.readFileSync(path.resolve(root, '../../packages/core/components/ShellWrapper.jsx'), 'utf8')
  assert.match(shell, /localizedPrefixes\.includes\(firstSegment\)/)
  assert.match(shell, /\{welcomePopup\}/)

  const scriptFiles = []
  for (const file of walk('app')) {
    if (file.startsWith('app/api/')) continue
    const source = read(file)
    const tags = [...source.matchAll(/<script\b[^>]*>/g)].map(match => match[0])
    for (const tag of tags) {
      assert.match(tag, /type="application\/ld\+json"/, `${file} has an unexpected non-JSON-LD script tag`)
      assert.doesNotMatch(tag, /nonce=/, `${file} JSON-LD script must not depend on a request nonce`)
    }
    if (tags.length) scriptFiles.push(file)
    assert.doesNotMatch(source, /requestCspNonce|csp-nonce/, `${file} still reads a request CSP nonce`)
  }
  assert.ok(scriptFiles.includes('app/collections/[slug]/page.jsx'))
  assert.ok(scriptFiles.includes('app/collections/[slug]/[productSlug]/page.jsx'))

  for (const file of [...walk('app'), ...walk('components'), ...walk('admin')]) {
    if (file.startsWith('app/api/')) continue
    assert.doesNotMatch(read(file), /<style[\s>]/, `${file} still renders an inline <style> element`)
  }
  const css = read('app/components.css')
  assert.match(css, /\.welcome-popup/)
  assert.match(css, /\.cart-drawer/)
})

test('CSP policy is report-only, nonce + strict-dynamic for scripts, and adds optional origins', async () => {
  const { createCspNonce, buildContentSecurityPolicy, cspHeaderName, buildCspRequestHeaders, buildBaselineContentSecurityPolicy, shouldEmitNonceCspReportOnly } = await load()
  const nonce = createCspNonce()
  assert.match(nonce, /^[A-Za-z0-9+/_-]+={0,2}$/)
  assert.notEqual(createCspNonce(), nonce)

  const baseline = buildBaselineContentSecurityPolicy()
  assert.match(baseline, /base-uri 'self'/)
  assert.match(baseline, /object-src 'none'/)
  assert.match(baseline, /frame-ancestors 'none'/)
  assert.match(baseline, /form-action 'self'/)
  assert.match(baseline, /upgrade-insecure-requests/)
  assert.doesNotMatch(buildBaselineContentSecurityPolicy({ dev: true }), /upgrade-insecure-requests/)
  assert.equal(shouldEmitNonceCspReportOnly('/'), false)
  assert.equal(shouldEmitNonceCspReportOnly('/zh/about'), false)
  assert.equal(shouldEmitNonceCspReportOnly('/collections/silk-fabric'), false)
  assert.equal(shouldEmitNonceCspReportOnly('/collections/silk-fabric/types/chiffon'), false)
  assert.equal(shouldEmitNonceCspReportOnly('/api/search'), false)
  assert.equal(shouldEmitNonceCspReportOnly('/admin/products'), true)
  assert.equal(shouldEmitNonceCspReportOnly('/checkout'), true)
  assert.equal(shouldEmitNonceCspReportOnly('/collections/fine-silk-ribbons/ivory'), true)

  const policy = buildContentSecurityPolicy({
    nonce,
    supabaseUrl: 'https://db.example.test/rest/v1',
    sentryDsn: 'https://abc@o1.ingest.sentry.io/123',
  })
  assert.match(policy, new RegExp(`script-src 'self' 'nonce-${nonce.replace(/[+/=]/g, '\\$&')}' 'strict-dynamic'`))
  assert.doesNotMatch(policy, /script-src[^;]*unsafe-inline/)
  assert.match(policy, new RegExp(`style-src-elem 'self' 'nonce-${nonce.replace(/[+/=]/g, '\\$&')}'`))
  assert.match(policy, /style-src-attr 'unsafe-inline'/)
  assert.doesNotMatch(policy, /(?:^|; )style-src /)
  assert.match(policy, /object-src 'none'/)
  assert.match(policy, /frame-ancestors 'none'/)
  assert.doesNotMatch(policy, /upgrade-insecure-requests/)
  assert.match(buildContentSecurityPolicy({ nonce, reportOnly: false }), /upgrade-insecure-requests/)
  assert.doesNotMatch(buildContentSecurityPolicy({ nonce, dev: true, reportOnly: false }), /upgrade-insecure-requests/)
  assert.match(policy, /connect-src [^;]*https:\/\/db\.example\.test/)
  assert.match(policy, /connect-src [^;]*https:\/\/o1\.ingest\.sentry\.io/)
  assert.match(policy, /connect-src [^;]*https:\/\/s\.pinimg\.com/)
  assert.match(policy, /connect-src [^;]*https:\/\/ct\.pinterest\.com/)
  assert.equal(cspHeaderName(), 'Content-Security-Policy-Report-Only')

  const request = buildCspRequestHeaders(nonce, { dev: true })
  assert.match(request.value, /'unsafe-eval'/)
  assert.doesNotMatch(request.value, /upgrade-insecure-requests/)
  assert.equal(request.headers['x-nonce'], nonce)
  assert.equal(request.headers['content-security-policy-report-only'], request.value)
  assert.throws(() => buildContentSecurityPolicy({ nonce: 'bad; nonce' }), /valid CSP nonce/)
})
