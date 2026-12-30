const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadPaymentModule } = require('./helpers/load-payment-module.cjs')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const compile = (source, bindings, result) => new Function(...Object.keys(bindings),
  source.replace(/^import .*$/gm, '').replace(/^export /gm, '') + `;return ${result}`,
)(...Object.values(bindings))

test('P3-2 cart drawer accessible names come from translation keys', () => {
  const drawer = read('components/CartDrawer.jsx')
  assert.doesNotMatch(drawer, /aria-label="Close basket"/)
  for (const key of ['Close basket', 'Decrease quantity of {name}', 'Increase quantity of {name}', 'Remove {name} from basket']) {
    assert.ok(drawer.includes(`t('${key}'`), `drawer missing translated label ${key}`)
    const row = require('../lib/translation-catalog.js').catalog.find(entry => entry[1] === key)
    assert.ok(row, `catalog missing ${key}`)
    assert.notEqual(row[2], key, `zh translation for ${key} must be translated`)
    assert.ok(require('../lib/chrome-translations.js').chromeSourceStrings().has(key), `chrome entries must include ${key}`)
  }
  assert.match(drawer, /t\('Decrease quantity of \{name\}', \{ name: storefrontCopy\(item\.name\) \}\)/)
})

test('P3-3 footer year is supplied by the server render', () => {
  const chrome = read('components/StorefrontChrome.jsx')
  assert.match(chrome, /year=\{new Date\(\)\.getFullYear\(\)\}/)
  const footer = read('components/Footer.jsx')
  assert.match(footer, /export function Footer\(\{ fabricAvailable = false, year \}\)/)
  assert.match(footer, /const copyrightYear = year \?\? new Date\(\)\.getFullYear\(\)/)
  assert.match(footer, /<T values=\{\{ year: copyrightYear \}\}>\{'© \{year\} One Silk Ribbon\. All rights reserved\. · VAT Registered'\}<\/T>/)
  assert.doesNotMatch(footer, /values=\{\{ year: new Date\(\)\.getFullYear\(\) \}\}/)
})

test('P3-4 navbar mega-menu blur timer is stored, replaced and cleared on unmount', () => {
  const source = read('components/Navbar.jsx').split('\n  return (')[0].replace(/^import .*$/gm, '') + '\n  return { handleMegaBlur };\n}\nreturn Navbar'
  const refs = []
  const effects = []
  const timers = new Map()
  let nextTimer = 0
  const cleared = []
  const states = []
  const cart = { isOpen: false, toggleCart() {}, getItemCount: () => 0 }
  const window = {
    setTimeout: callback => { const id = ++nextTimer; timers.set(id, callback); return id },
    clearTimeout: id => { cleared.push(id); timers.delete(id) },
    matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
    addEventListener() {}, removeEventListener() {}, scrollY: 0,
  }
  const Component = new Function(
    'useState', 'useRef', 'useCallback', 'useEffect', 'usePathname', 'useCart', 'useAuth',
    'useBodyScrollLock', 'localPath', 'T', 'ProductName', 'useLanguage', 'MarketSelector',
    'shopGroupsFor', 'window', 'document',
    source.replace('export function Navbar', 'function Navbar'),
  )(
    initial => { const i = states.length; states.push(initial); return [states[i], next => { states[i] = typeof next === 'function' ? next(states[i]) : next }] },
    value => { const ref = { current: value }; refs.push(ref); return ref },
    fn => fn,
    callback => effects.push(callback),
    () => '/',
    selector => typeof selector === 'function' ? selector(cart) : cart,
    () => ({}),
    () => {},
    p => p,
    ({ children }) => children,
    ({ name }) => name,
    () => ({ t: String, lang: 'en' }),
    () => null,
    () => [],
    window,
    { activeElement: null, addEventListener() {}, removeEventListener() {} },
  )
  const handlers = Component()
  refs[2].current = { contains: () => false }
  refs[5].current = { classList: { contains: () => true }, contains: () => false, querySelector: () => null }
  refs[9].current = true
  handlers.handleMegaBlur({ relatedTarget: null })
  assert.equal(timers.size, 1)
  const first = [...timers.keys()][0]
  handlers.handleMegaBlur({ relatedTarget: null })
  assert.ok(cleared.includes(first), 'a second blur clears the pending timer')
  assert.equal(timers.size, 1)
  const latest = [...timers.keys()][0]
  const cleanup = effects[0]()
  assert.equal(typeof cleanup, 'function')
  cleanup()
  assert.ok(cleared.includes(latest), 'unmount cleanup clears the pending timer')
  assert.equal(timers.size, 0)
})

test('P3-5 buy-now guard restores state on failed navigation and timeout', () => {
  const client = read('app/collections/[slug]/[productSlug]/ProductClient.jsx')
  const effectBlock = client.slice(client.indexOf('  // Buy Now recovery:'), client.indexOf('  // 无 attribute_config'))
  const callbackStart = effectBlock.indexOf('useEffect(() => {') + 'useEffect(() => {'.length
  const callbackEnd = effectBlock.lastIndexOf('}, [buyingNow])')
  assert.ok(callbackStart > 0 && callbackEnd > callbackStart)
  const bodyText = effectBlock.slice(callbackStart, callbackEnd)
  const makeEffect = new Function('buyingNow', 'setBuyingNow', 'window', 'setTimeout', 'clearTimeout',
    `return (function () {${bodyText}})`)
  const resets = []
  const listeners = new Map()
  const cleared = []
  let timerCallback
  const fakeWindow = {
    location: { pathname: '/collections/fine-silk-ribbons/ribbon' },
    addEventListener: (name, callback) => listeners.set(name, callback),
    removeEventListener: name => listeners.delete(name),
  }
  const cleanup = makeEffect(true, value => resets.push(value), fakeWindow,
    callback => { timerCallback = callback; return 7 }, id => cleared.push(id))()
  assert.equal(typeof cleanup, 'function')
  timerCallback()
  assert.deepEqual(resets, [false])
  resets.length = 0
  fakeWindow.location.pathname = '/checkout'
  listeners.get('pageshow')()
  assert.deepEqual(resets, [])
  cleanup()
  assert.deepEqual(cleared, [7])
  assert.equal(listeners.size, 0)

  const code = client.slice(client.indexOf('  const handleBuyNow = () => {'), client.indexOf('  const navImg'))
  const makeHandler = env => new Function(
    'buildCartItem', 'buyingNow', 'addItem', 'setBuyingNow', 'trackProductEvent', 'trackBeginCheckout', 'basketItems', 'safeNum', 'product', 'selectedSku', 'router',
    `${code}\nreturn handleBuyNow`,
  )(env.buildCartItem, env.buyingNow, env.addItem, env.setBuyingNow, env.trackProductEvent, () => {}, [], Number, env.product, env.selectedSku, env.router)
  const states = []
  let added = 0
  const handle = makeHandler({
    buildCartItem: () => ({ qty: 1 }), buyingNow: false,
    addItem: () => { added++; return true },
    setBuyingNow: value => states.push(value), trackProductEvent: () => {},
    product: {}, selectedSku: {}, router: { push() { throw new Error('navigation cancelled') } },
  })
  handle()
  assert.deepEqual(states, [true, false])
  assert.equal(added, 1)

  let guardedAdds = 0
  const guarded = makeHandler({
    buildCartItem: () => ({ qty: 1 }), buyingNow: true,
    addItem: () => { guardedAdds++; return true }, setBuyingNow: () => {},
    trackProductEvent: () => {}, product: {}, selectedSku: {}, router: { push() {} },
  })
  guarded()
  assert.equal(guardedAdds, 0)
  assert.match(client, /setTimeout\(resetIfStillHere, 8000\)/)
  assert.match(client, /addEventListener\('pageshow', resetIfStillHere\)/)
})

test('P3-6 admin refs use effects/state, toast timers clean up and 401 redirects with assign', async () => {
  assert.doesNotMatch(read('admin/pages/content/JournalEditor.jsx'), /baseline\.current/)
  assert.match(read('admin/pages/content/JournalEditor.jsx'), /const \[baseline, setBaseline\] = useState\(snapshot\)/)
  assert.doesNotMatch(read('admin/pages/settings/SettingsPage.jsx'), /baseline\.current/)
  assert.match(read('admin/pages/settings/SettingsPage.jsx'), /const \[baseline, setBaseline\] = useState\(''\)/)
  const skuTable = read('admin/pages/products/ProductSkuTable.jsx')
  assert.doesNotMatch(skuTable, /\n  latest\.current = \{ skus, onUpdate, onUpdateAttr, onCommitAttr, onRemove \}/)
  assert.match(skuTable, /useEffect\(\(\) => \{\s*latest\.current = \{ skus, onUpdate, onUpdateAttr, onCommitAttr, onRemove \}\s*\}, \[skus, onUpdate, onUpdateAttr, onCommitAttr, onRemove\]\)/)
  assert.match(read('admin/pages/products/ProductEditor.jsx'), /const fabricTypes = useMemo\(\(\) => fabricTypeData\?\.types \|\| \[\], \[fabricTypeData\]\)/)
  const ui = read('admin/ui/index.jsx')
  assert.doesNotMatch(ui, /onCloseRef\.current = onClose\n/)
  assert.match(ui, /useEffect\(\(\) => \{ onCloseRef\.current = onClose \}, \[onClose\]\)/)
  assert.match(ui, /const timersRef = useRef\(new Set\(\)\)/)
  assert.match(ui, /for \(const timer of timers\) clearTimeout\(timer\)\s*timers\.clear\(\)/)
  assert.match(ui, /const api = useMemo\(\(\) => \(\{/)
  assert.doesNotMatch(ui, /if \(!api\.current\) api\.current = \{\}/)

  const redirects = []
  const { api } = compile(read('admin/lib/api.js'), {
    fetch: async () => ({ status: 401, ok: false, json: async () => ({ error: 'Unauthorized' }) }),
    window: { location: { assign: url => redirects.push(url) } },
    FormData: globalThis.FormData,
  }, '({ api })')
  await assert.rejects(api('/api/admin/test'), error => error.status === 401)
  assert.deepEqual(redirects, ['/admin-login'])
  const apiSource = read('admin/lib/api.js')
  assert.doesNotMatch(apiSource, /window\.location\.href =/)
  assert.match(apiSource, /window\.location\.assign\('\/admin-login'\)/)
})

test('P3-7 journal writes reject malformed payloads with 400 and keep legacy minimal payloads valid', async () => {
  const loadJournal = () => {
    const writes = [], audits = [], paths = [], tags = []
    const supabase = { from: () => {
      const q = { insert: row => { writes.push(row); return q }, update: () => q, delete: () => q, eq: () => q, select: () => q, single: () => q, then: (resolve, reject) => Promise.resolve({ data: { id: 'post-1' }, error: null }).then(resolve, reject) }
      return q
    } }
    const { isAllowedImageUrl } = compile(read('admin/api/_helpers.js'), {}, '({ isAllowedImageUrl })')
    const POST = compile(read('admin/api/journal.js'), {
      supabase, verifyAdmin: async () => ({ email: 'admin@example.test' }),
      errorResponse: (error, options) => Response.json({ error: error?.message || 'error', tag: options?.tag }, { status: 500 }),
      cleanSearch: value => value, isAllowedImageUrl, pageRange: () => ({}), revalidatePath: (...args) => paths.push(args),
      revalidateTag: (...args) => tags.push(args), STOREFRONT_JOURNAL_CACHE_TAG: 'storefront-journal',
      recordAdminAction: async (...args) => audits.push(args),
    }, 'POST')
    return { POST, writes, audits, paths, tags }
  }
  const post = (route, body) => route.POST({ json: async () => body })
  const invalid = [
    null, [], 'text',
    { action: 'unknown', post: {} },
    { action: 'create', post: null },
    { action: 'create', post: { title: 123, slug: 'ok' } },
    { action: 'create', post: { title: 'Title', slug: 'Not A Slug!' } },
    { action: 'create', post: { title: 'x'.repeat(201), slug: 'ok' } },
    { action: 'create', post: { title: 'Title', slug: 'ok', sections: 'bad' } },
    { action: 'create', post: { title: 'Title', slug: 'ok', sections: [{ type: 'image', url: 'javascript:alert(1)' }] } },
    { action: 'create', post: { title: 'Title', slug: 'ok', cover_image: 'http://evil.example/a.jpg' } },
    { action: 'update', post: { id: '../bad', slug: 'ok', title: 'Title' } },
    { action: 'delete', post: { id: 'has\nnewline' } },
  ]
  for (const body of invalid) {
    const route = loadJournal()
    const response = await post(route, body)
    assert.equal(response.status, 400, JSON.stringify(body))
    assert.deepEqual(route.writes, [])
    assert.deepEqual(route.audits, [])
    assert.deepEqual(route.paths, [])
    assert.deepEqual(route.tags, [])
  }
  const malformedJson = loadJournal()
  const badJsonResponse = await malformedJson.POST({ json: async () => { throw new SyntaxError('bad json') } })
  assert.equal(badJsonResponse.status, 400)

  const valid = loadJournal()
  assert.equal((await post(valid, { action: 'create', post: { slug: 'legacy-post', title: 'Legacy', is_published: true } })).status, 200)
  assert.equal(valid.writes.length, 1)
  assert.equal((await post(valid, { action: 'delete', post: { id: 'post-1' } })).status, 200)
  assert.deepEqual(valid.tags, [['storefront-journal', { expire: 0 }], ['storefront-journal', { expire: 0 }]])

  const loadImages = () => {
    const writes = [], audits = [], invalidations = []
    const supabase = { from: () => ({
      upsert: async row => { writes.push(row); return { error: null } },
      update: row => ({ eq: async () => { writes.push(row); return { error: null } } }),
    }) }
    const { isAllowedImageUrl } = compile(read('admin/api/_helpers.js'), {}, '({ isAllowedImageUrl })')
    const api = compile(read('admin/api/site-images.js'), {
      supabase, verifyAdmin: async () => ({ email: 'admin@example.test' }),
      errorResponse: (error, options) => Response.json({ error: error?.message || 'error', tag: options?.tag }, { status: 500 }),
      isAllowedImageUrl,
      revalidateSiteImages: () => invalidations.push('revalidate'),
      recordAdminAction: async (...args) => audits.push(args),
    }, '({ POST, DELETE })')
    return { ...api, writes, audits, invalidations }
  }
  const badImages = [
    null, [],
    { key: '', url: 'https://example.test/a.jpg' },
    { key: 'Hero Home', url: 'https://example.test/a.jpg' },
    { key: 'a'.repeat(101), url: 'https://example.test/a.jpg' },
    { key: 'hero_home', url: 'javascript:alert(1)' },
    { key: 'hero_home', url: 'http://example.test/a.jpg' },
    { key: 'hero_home', url: '/other/a.jpg' },
    { key: 'hero_home', url: 'https://example.test/a.jpg\n' },
  ]
  for (const body of badImages) {
    const route = loadImages()
    const response = await route.POST({ json: async () => body })
    assert.equal(response.status, 400, JSON.stringify(body))
    assert.deepEqual(route.writes, [])
    assert.deepEqual(route.audits, [])
    assert.deepEqual(route.invalidations, [])
  }
  for (const body of [null, [], { key: 'Bad Key' }, { key: 'x'.repeat(101) }, { key: 123 }]) {
    const route = loadImages()
    assert.equal((await route.DELETE({ json: async () => body })).status, 400)
    assert.deepEqual(route.writes, [])
  }
  const imageRoute = loadImages()
  assert.equal((await imageRoute.POST({ json: async () => ({ key: 'hero_home', url: '/storage/v1/object/public/media/a.jpg' }) })).status, 200)
  assert.equal((await imageRoute.POST({ json: async () => ({ key: 'hero_home', url: 'https://example.test/a.jpg' }) })).status, 200)
  assert.equal((await imageRoute.DELETE({ json: async () => ({ key: 'hero_home' }) })).status, 200)
  assert.equal(imageRoute.writes.length, 3)
})

test('P3-10 deleting a customer never logs the admin or customer email', async () => {
  const logs = []
  const original = console.log
  console.log = (...args) => logs.push(args)
  try {
    const DELETEAction = loadPaymentModule('admin/api/customers.js', {
      supabaseAdmin: {},
      verifyAdmin: async () => ({ email: 'owner@example.test' }),
      errorResponse: (error, options) => Response.json({ error: error?.message || 'error', tag: options?.tag }, { status: 500 }),
      cleanSearch: value => value, escapeLike: value => value, pageRange: () => ({}),
      planErasure: async () => ({ summary: {}, blockers: [] }),
      eraseCustomer: async () => ({ ok: true, done: { deleted: 3 } }),
      ERASED_EMAIL: 'deleted-customer@invalid',
      recordAdminAction: async (...args) => { DELETEAction.audits.push(args) },
      auditEmail: email => 'hash:' + email,
    }, '({ DELETE })')
    DELETEAction.audits = []
    const response = await DELETEAction.DELETE({ json: async () => ({ email: 'buyer@example.test' }) })
    assert.equal(response.status, 200)
    assert.equal(DELETEAction.audits.length, 1)
    assert.equal(DELETEAction.audits[0][1], 'customer.erase')
    assert.deepEqual(DELETEAction.audits[0][2].targetId, 'hash:buyer@example.test')
    const serialized = JSON.stringify(logs)
    assert.ok(!serialized.includes('owner@example.test'))
    assert.ok(!serialized.includes('buyer@example.test'))
  } finally {
    console.log = original
  }
})

test('P3-11 corrupt PayPal session JSON fails closed with a controlled error and safe log', async () => {
  const makeRecover = session => {
    const providerCalls = []
    const prepareCalls = []
    const recover = loadPaymentModule('lib/paypal-payment.js', {
      supabaseAdmin: {
        from(table) {
          const query = {
            select() { return query }, eq() { return query },
            maybeSingle: async () => {
              if (table === 'paypal_sessions') return { data: session, error: null }
              if (table === 'orders') return { data: { status: 'pending', total_gbp: '20.00' }, error: null }
              if (table === 'payment_checkouts') return { data: null, error: null }
              return { data: null, error: null }
            },
          }
          return query
        },
        rpc: async () => ({ data: null, error: null }),
      },
      prepareOrder: async (...args) => { prepareCalls.push(args) },
      orderRecord: value => value,
      recordPayment: async () => {},
      completeOrder: async () => {},
      deliverNotifications: async () => {},
      recordExternalRefund: async () => {},
      fetch: async url => { providerCalls.push(url); return Response.json({ access_token: 'token' }) },
      process: { env: { PAYPAL_MODE: 'sandbox' } },
    }, 'recoverPayPal')
    return { recover, providerCalls, prepareCalls }
  }
  const logs = []
  const original = console.error
  console.error = (...args) => logs.push(args)
  try {
    for (const [field, value, shape] of [
      ['form', '{"email":"secret@example.test","line1":"SECRET-ADDRESS"', 'SyntaxError'],
      ['totals', '{bad-total', 'SyntaxError'],
      ['items', 'not-json', 'SyntaxError'],
      ['totals', '[]', 'InvalidShape'],
      ['items', '{}', 'InvalidShape'],
    ]) {
      logs.length = 0
      const session = { paypal_order_id: 'PP1', form: '{}', totals: '{"total":"20.00"}', items: '[]' }
      session[field] = value
      const { recover, providerCalls, prepareCalls } = makeRecover(session)
      await assert.rejects(recover('PP-order-1', 'PP1'), error => {
        assert.equal(error.name, 'PayPalSessionDataError')
        assert.equal(error.code, 'PAYPAL_SESSION_INVALID')
        assert.equal(error.field, field)
        assert.ok(!(error instanceof SyntaxError))
        return true
      })
      assert.equal(providerCalls.length, 0)
      assert.equal(prepareCalls.length, 0)
      assert.equal(logs.length, 1)
      assert.equal(logs[0][1].orderNumber, 'PP-order-1')
      assert.equal(logs[0][1].sessionId, 'PP1')
      assert.equal(logs[0][1].field, field)
      assert.equal(logs[0][1].error, shape)
      const serialized = JSON.stringify(logs)
      assert.ok(!serialized.includes('secret@example.test'))
      assert.ok(!serialized.includes('SECRET-ADDRESS'))
    }
  } finally {
    console.error = original
  }
})
