const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const app = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(app, file), 'utf8').replace(/\r\n/g, '\n')

test('email kind dictionary covers every kind emitted by senders', () => {
  const source = read('admin/lib/email-kinds.js').replace(/^export /gm, '')
  const EMAIL_KIND = new Function(source + ';return EMAIL_KIND')()
  for (const kind of ['subscription_verification', 'welcome_coupon', 'other']) {
    assert.equal(typeof EMAIL_KIND[kind], 'string', kind)
    assert.ok(EMAIL_KIND[kind].length > 0, kind)
  }
  assert.notEqual(EMAIL_KIND.subscription_verification, 'subscription_verification')
  assert.notEqual(EMAIL_KIND.welcome_coupon, 'welcome_coupon')
  for (const file of [
    'lib/email.js',
    'lib/payment-disputes.js',
    'app/api/subscribe/route.js',
    'app/api/verify-email/route.js',
    'app/api/contact/route.js',
    'app/api/admin/send-email/route.js',
  ]) {
    const text = read(file)
    const kinds = [
      ...[...text.matchAll(/\bkind\s*:\s*'([a-z_]+)'/g)].map(match => match[1]),
      ...[...text.matchAll(/\bkind\s*=\s*'([a-z_]+)'/g)].map(match => match[1]),
    ]
    assert.ok(kinds.length > 0, `${file} should declare email kinds`)
    for (const kind of kinds) assert.ok(Object.hasOwn(EMAIL_KIND, kind), `${file} emits unknown kind ${kind}`)
  }
})

test('audit log labels actions recorded by email, subscribers and product internal names', () => {
  const source = read('admin/pages/settings/AuditLog.jsx')
  const start = source.indexOf('const ACTIONS = {')
  const end = source.indexOf('\n}', start)
  assert.ok(start >= 0 && end > start, 'ACTIONS table not found')
  const ACTIONS = new Function(source.slice(start, end + 2) + ';return ACTIONS')()
  for (const action of [
    'email.send', 'subscriber.unsubscribe', 'subscriber.resubscribe', 'product.internal_name.update',
    'coupon.create', 'coupon.update', 'coupon.toggle', 'coupon.delete',
  ]) {
    assert.ok(ACTIONS[action], `missing audit label for ${action}`)
    assert.notEqual(ACTIONS[action].label, action)
    assert.ok(ACTIONS[action].label.length > 0)
    assert.ok(ACTIONS[action].tone)
  }
  const subscriberApi = read('admin/api/subscribers.js')
  assert.match(subscriberApi, /'subscriber\.unsubscribe'/)
  assert.match(subscriberApi, /'subscriber\.resubscribe'/)
  assert.match(read('app/api/admin/send-email/route.js'), /recordAdminAction\(admin, 'email\.send'/)
  assert.match(read('admin/api/products.js'), /'product\.internal_name\.update'/)
})

test('translation filters and zero-based page are synced to the URL with a debounced search', () => {
  const source = read('admin/pages/TranslationsPage.jsx')
  assert.match(source, /import \{ useDebouncedQuery, useUrlState \} from '\.\.\/lib\/url-state'/)
  assert.doesNotMatch(source, /useSearchParams/)
  assert.match(source, /const DEFAULTS = \{ lang: 'zh', q: '', group: '', filter: '', page: '0', product: '' \}/)
  assert.match(source, /const \[get, set\] = useUrlState\(DEFAULTS\)/)
  assert.match(source, /const q = get\('q'\)/)
  assert.match(source, /useCallback\(patch => set\(\{ \.\.\.patch, page: 0 \}\), \[set\]\)/)
  assert.match(source, /useDebouncedQuery\(q, setDebouncedSearch\)/)
  assert.match(source, /const group = get\('group'\)/)
  assert.match(source, /const filter = get\('filter'\)/)
  assert.match(source, /const page = Math\.max\(0, parseInt\(get\('page'\), 10\) \|\| 0\)/)
  assert.match(source, /const dirty = Object\.keys\(changes\)\.length/)
  assert.match(source, /set\(\{ lang: next, q: '', group: '', filter: '', page: 0 \}\)/)
  assert.match(source, /set\(\{ group: e\.target\.value, page: 0 \}\)/)
  assert.match(source, /set\(\{ filter: e\.target\.value, page: 0 \}\)/)
  assert.match(source, /onClick=\{\(\) => set\(\{ page: index-1 \}\)\}/)
  assert.match(source, /onClick=\{\(\) => set\(\{ page: index\+1 \}\)\}/)
  assert.match(source, /if \(dirty && !window\.confirm\(/)
  assert.doesNotMatch(source, /\bsetLang\b|\bsetQuery\b|\bsetGroup\b|\bsetFilter\b|\bsetPage\b/)
})

test('article list exposes the URL search query and resets paging through the shared hook', () => {
  const source = read('admin/pages/content/ContentPage.jsx')
  const start = source.indexOf('function JournalList')
  const journal = source.slice(start, source.indexOf('// ── 网站图片', start))
  assert.match(journal, /const q = get\('q'\)/)
  assert.match(journal, /const \[search, setSearch\] = useDebouncedQuery\(q, set\)/)
  assert.match(journal, /<SearchInput value=\{search\} onChange=\{setSearch\}/)
  assert.match(journal, /if \(q\) params\.set\('q', q\)/)
  assert.match(journal, /useListRequest\(`\/api\/admin\/journal\?\$\{params\}`\)/)
})
