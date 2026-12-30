const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { resolveSitemap } = require('next/dist/build/webpack/loaders/metadata/resolve-route-data')
const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')
const load = source => import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'))

test('only the obsolete collection search placeholder redirects to the clean URL', () => {
  const source = read('proxy.js').replace(/^import .*$/gm, '').replace(/^export /gm, '')
  const run = new Function('NextResponse', 'adminMiddleware', source + '; return proxy')(
    { redirect: (destination, status) => ({ url: destination.href, status }) },
    () => null,
  )
  const request = path => {
    const url = new URL(path, 'https://onesilkribbon.com')
    return run({ nextUrl: url, url: url.href })
  }
  assert.deepEqual(request('/collections?q=%7Bsearch_term_string%7D'), { url: 'https://onesilkribbon.com/collections', status: 308 })
  assert.equal(request('/collections?q=burgundy'), null)
  assert.equal(request('/collections/fine-silk-ribbons?q=%7Bsearch_term_string%7D'), null)
})

test('sitemap keeps real dates and rejects a database outage instead of silently dropping URLs', async () => {
  let failed = false
  let ribbonProductUpdatedAt = '2026-11-18'
  const productIds = ['p-ribbon', 'p-sheer', 'p-bow', 'p-cloud', 'p-pearl', 'p-lotus', 'p-burgundy']
  globalThis.__sitemapDb = { from: table => {
    let cursor = null
    let inIds = null
    let limit = null
    const builder = {
      select() { return builder },
      eq() { return builder },
      in(key, ids) { inIds = ids; return builder },
      order() { return builder },
      limit(value) { limit = value; return builder },
      gt(field, value) { assert.equal(field, 'id'); cursor = value; return builder },
      then(resolve) {
        if (failed) {
          resolve({ data: null, error: { message: 'private database failure' } })
          return
        }
        if (table === 'product_skus') {
          const data = productIds
            .map((productId, index) => ({ id: `s-${String(index).padStart(2, '0')}`, product_id: productId, price_gbp: 10, is_active: true }))
            .filter(row => (!inIds || inIds.includes(row.product_id)) && (cursor == null || row.id > cursor))
            .slice(0, limit || 500)
          resolve({ data, error: null })
          return
        }
        if (table === 'products') {
          const products = [
            { id: 'p-ribbon', slug: 'ribbon', collection: 'silk', updated_at: '2026-01-02', images: [
              '/images/ribbon.jpg#detail', '/images/ribbon.jpg', 'https://cdn.example/ribbon.jpg?width=640&format=webp',
              'data:image/png;base64,invalid', '//private.example/ribbon.jpg', '/\\private.example/ribbon.jpg', null,
            ] },
            { id: 'p-sheer', slug: 'sheer-fabric', collection: 'silk-fabric', specifications: { 'Fabric type': 'Chiffon' }, updated_at: '2026-12-01' },
            { id: 'p-bow', slug: 'bow', collection: 'silk', updated_at: 'invalid' },
            { id: 'p-cloud', slug: 'mulberry-silk-ribbon-cloud-white', collection: 'fine-silk-ribbons', updated_at: '2026-10-01' },
            { id: 'p-pearl', slug: 'pearl-white-hand-frayed-silk-ribbon', collection: 'hand-frayed-silk-ribbons', updated_at: '2026-10-01' },
            { id: 'p-lotus', slug: 'lotus-pink-hand-frayed-silk-ribbon', collection: 'hand-frayed-silk-ribbons', updated_at: '2026-11-22' },
            { id: 'p-burgundy', slug: 'burgundy-hand-frayed-silk-ribbon', collection: 'hand-frayed-silk-ribbons', updated_at: ribbonProductUpdatedAt },
          ]
          resolve({ data: products.filter(row => cursor == null || row.id > cursor).slice(0, limit || 500), error: null })
          return
        }
        const posts = [
          { id: 'j-story', slug: 'story', updated_at: null, cover_image: '/images/cover.jpg', sections: [
            { type: 'image', url: 'https://cdn.example/story.jpg' }, { type: 'text', url: '/images/ignored.jpg' }, null,
          ] },
          { id: 'j-halloween', slug: 'halloween-silk-ribbon-ideas', updated_at: '2026-10-28T04:05:00.000Z', sections: [] },
        ]
        resolve({ data: posts.filter(row => cursor == null || row.id > cursor).slice(0, limit || 500), error: null })
      },
    }
    return builder
  } }
  try {
    const notesModule = 'data:text/javascript;base64,' + Buffer.from(read('lib/fine-silk-colour-notes.js')).toString('base64')
    const handFrayedNotesModule = 'data:text/javascript;base64,' + Buffer.from(read('lib/hand-frayed-colour-notes.js')).toString('base64')
    const vintageNotesModule = 'data:text/javascript;base64,' + Buffer.from(read('lib/vintage-crinkle-colour-notes.js')).toString('base64')
    const { default: sitemap } = await load(read('app/sitemap.js')
      .replace("import { unstable_cache } from 'next/cache'", 'const unstable_cache = fn => fn')
      .replace("import { supabaseAdmin } from '@osr/core/lib/supabase'", 'const supabaseAdmin = globalThis.__sitemapDb')
      .replace('@/lib/fine-silk-colour-notes', notesModule)
      .replace('@/lib/hand-frayed-colour-notes', handFrayedNotesModule)
      .replace('@/lib/vintage-crinkle-colour-notes', vintageNotesModule)
      .replace('@/lib/locale-paths', require('node:url').pathToFileURL(path.join(root, 'lib/locale-paths.js')).href)
      .replace('@/lib/fabric-seo', require('node:url').pathToFileURL(path.join(root, 'lib/fabric-seo.js')).href)
      .replace("import { sellablePublicProducts } from '@/lib/fabric'", "import { sellablePublicProducts } from '" + require('node:url').pathToFileURL(path.join(root, 'lib/fabric.js')).href + "'")
      .replace('@/lib/active-skus', require('node:url').pathToFileURL(path.join(root, 'lib/active-skus.js')).href)
      .replace('@/lib/storefront-nav', require('node:url').pathToFileURL(path.join(root, 'lib/storefront-nav.js')).href)
      .replace('@/lib/cache-tags', require('node:url').pathToFileURL(path.join(root, 'lib/cache-tags.js')).href))
    const result = await sitemap()
    assert.equal(result.find(row => row.url.endsWith('/silk/ribbon')).lastModified.toISOString(), '2026-01-02T00:00:00.000Z')
    assert.equal(result.find(row => row.url.endsWith('/collections/silk')).lastModified.toISOString(), '2026-01-02T00:00:00.000Z')
    const { FINE_SILK_CONTENT_UPDATED_AT } = await import(notesModule)
    for (const suffix of ['/collections/fine-silk-ribbons', '/mulberry-silk-ribbon-cloud-white']) {
      assert.equal(result.find(row => row.url.endsWith(suffix)).lastModified.toISOString().slice(0, 10), FINE_SILK_CONTENT_UPDATED_AT)
    }
    assert.equal(result.find(row => row.url.endsWith('/pearl-white-hand-frayed-silk-ribbon')).lastModified.toISOString().slice(0, 10), '2026-11-21')
    assert.equal(result.find(row => row.url.endsWith('/lotus-pink-hand-frayed-silk-ribbon')).lastModified.toISOString().slice(0, 10), '2026-11-22')
    assert.equal(result.find(row => row.url.endsWith('/hand-frayed-silk-ribbons/burgundy-hand-frayed-silk-ribbon')).lastModified.toISOString().slice(0, 10), '2026-11-26')
    assert.deepEqual(result.find(row => row.url.endsWith('/silk/ribbon')).images, [
      'https://onesilkribbon.com/images/ribbon.jpg', 'https://cdn.example/ribbon.jpg?width=640&amp;format=webp',
    ])
    assert.deepEqual(result.find(row => row.url.endsWith('/journal/story')).images, [
      'https://onesilkribbon.com/images/cover.jpg', 'https://cdn.example/story.jpg',
    ])
    assert.equal(result.find(row => row.url.endsWith('/silk/bow')).images, undefined)
    assert.match(resolveSitemap(result), /<image:loc>https:\/\/cdn\.example\/ribbon\.jpg\?width=640&amp;format=webp<\/image:loc>/)
    assert.equal(result.filter(row => row.url.endsWith('/collections/silk')).length, 1)
    const halloween = result.filter(row => row.url.endsWith('/journal/halloween-silk-ribbon-ideas'))
    assert.equal(halloween.length, 1)
    assert.equal(halloween[0].lastModified.toISOString(), '2026-10-28T04:05:00.000Z')
    assert.equal(result.find(row => row.url.endsWith('/silk-fabric/types/chiffon')).lastModified.toISOString(), '2026-12-01T00:00:00.000Z')
    // Fabric collection and type pages now carry the same localized alternates as the ribbon houses.
    assert.equal(result.filter(row => row.url.endsWith('/silk-fabric/types/chiffon')).length, 7)
    assert.equal(result.filter(row => row.url.endsWith('/collections/silk-fabric')).length, 7)
    assert.ok(!result.some(row => row.url.endsWith('/silk-fabric/types/satin')))
    const ribbonHub = rows => rows.filter(row => new URL(row.url).pathname === '/collections/silk-ribbons')
    const versions = result.filter(row => row.url.endsWith('/collections/silk-ribbons'))
    assert.equal(versions.length,7)
    for (const row of versions) {
      assert.deepEqual(row.alternates.languages,ribbonHub(result)[0].alternates.languages)
      assert.ok(Object.values(row.alternates.languages).includes(row.url))
      assert.equal(row.lastModified.toISOString(), '2026-12-03T03:06:24.000Z')
    }
    assert.match(resolveSitemap(result),/hreflang="zh-Hans"/)
    assert.equal(ribbonHub(result).length, 1)
    assert.equal(ribbonHub(result)[0].lastModified.toISOString(), '2026-12-03T03:06:24.000Z')
    assert.equal(result.find(row => row.url === 'https://onesilkribbon.com/journal').lastModified.toISOString(), '2026-10-28T04:05:00.000Z')
    ribbonProductUpdatedAt = '2026-12-04T10:00:00.000Z'
    assert.equal(ribbonHub(await sitemap())[0].lastModified.toISOString(), ribbonProductUpdatedAt)
    assert.equal(result.filter(row => row.url.endsWith('/about')).length, 7)
    assert.equal(result.filter(row => row.url.endsWith('/collections')).length, 7)
    assert.equal(result.filter(row => row.url.endsWith('/faq')).length, 7)
    assert.equal(result.filter(row => row.lastModified).length, 77)
    assert.equal(result.find(row => row.url === 'https://onesilkribbon.com/').lastModified.toISOString(), '2026-12-03T03:06:24.000Z')
    failed = true
    await assert.rejects(sitemap, /Unable to generate sitemap/)
  } finally { delete globalThis.__sitemapDb }
})

test('sitemap reads every product and article page with an ID cursor', async () => {
  const products = Array.from({ length: 1201 }, (_, index) => ({
    id: `p-${String(index).padStart(4, '0')}`, slug: `product-${index}`, collection: 'silk', updated_at: '2026-01-02',
  }))
  const skus = products.map((product, index) => ({
    id: `s-${String(index).padStart(4, '0')}`, product_id: product.id, price_gbp: 10, is_active: true,
  }))
  const posts = Array.from({ length: 601 }, (_, index) => ({
    id: `j-${String(index).padStart(4, '0')}`, slug: `post-${index}`, updated_at: '2026-01-03',
  }))
  const pages = []
  globalThis.__sitemapDb = { from: table => {
    let inIds = null
    let cursor = ''
    const builder = {
      select() { return builder },
      eq() { return builder },
      in(key, ids) { inIds = ids; return builder },
      order() { return builder },
      limit() { return builder },
      gt(field, value) { assert.equal(field, 'id'); cursor = value; return builder },
      then(resolve) {
        const rows = table === 'products' ? products : table === 'product_skus' ? skus : posts
        let data = rows.filter(row => row.id > cursor)
        if (table === 'product_skus' && inIds) data = data.filter(row => inIds.includes(row.product_id))
        data = data.slice(0, 500)
        pages.push([table, data.length])
        resolve({ data, error: null })
      },
    }
    return builder
  } }
  try {
    const notesModule = 'data:text/javascript;base64,' + Buffer.from(read('lib/fine-silk-colour-notes.js')).toString('base64')
    const handFrayedNotesModule = 'data:text/javascript;base64,' + Buffer.from(read('lib/hand-frayed-colour-notes.js')).toString('base64')
    const vintageNotesModule = 'data:text/javascript;base64,' + Buffer.from(read('lib/vintage-crinkle-colour-notes.js')).toString('base64')
    const { default: sitemap } = await load(read('app/sitemap.js')
      .replace("import { unstable_cache } from 'next/cache'", 'const unstable_cache = fn => fn')
      .replace("import { supabaseAdmin } from '@osr/core/lib/supabase'", 'const supabaseAdmin = globalThis.__sitemapDb')
      .replace('@/lib/fine-silk-colour-notes', notesModule)
      .replace('@/lib/hand-frayed-colour-notes', handFrayedNotesModule)
      .replace('@/lib/vintage-crinkle-colour-notes', vintageNotesModule)
      .replace('@/lib/locale-paths', require('node:url').pathToFileURL(path.join(root, 'lib/locale-paths.js')).href)
      .replace('@/lib/fabric-seo', require('node:url').pathToFileURL(path.join(root, 'lib/fabric-seo.js')).href)
      .replace("import { sellablePublicProducts } from '@/lib/fabric'", "import { sellablePublicProducts } from '" + require('node:url').pathToFileURL(path.join(root, 'lib/fabric.js')).href + "'")
      .replace('@/lib/active-skus', require('node:url').pathToFileURL(path.join(root, 'lib/active-skus.js')).href)
      .replace('@/lib/storefront-nav', require('node:url').pathToFileURL(path.join(root, 'lib/storefront-nav.js')).href)
      .replace('@/lib/cache-tags', require('node:url').pathToFileURL(path.join(root, 'lib/cache-tags.js')).href)
      + '\n// cursor pagination fixture')
    const result = await sitemap()
    assert.equal(result.some(row => row.url.endsWith('/collections/silk-ribbons')), false)
    assert.equal(result.filter(row => /\/collections\/silk\/product-\d+$/.test(row.url)).length, 1201)
    assert.equal(result.filter(row => /\/journal\/post-\d+$/.test(row.url)).length, 601)
    assert.equal(pages.filter(([table, count]) => table === 'products' && count === 500).length, 2)
    assert.ok(pages.some(([table, count]) => table === 'products' && count === 201))
    assert.ok(pages.some(([table, count]) => table === 'journal_posts' && count === 101))
  } finally { delete globalThis.__sitemapDb }
})

test('shipping parsing preserves free/zero thresholds and never turns invalid data into free delivery', async () => {
  const { shippingSettingsFromApi, calculateTotals } = await load(read('lib/pricing.js'))
  for (const input of [{}, null, { shipping_rate: 'invalid', free_shipping_threshold: -1 }, { shipping_rate: 'NaN', free_shipping_threshold: '' }]) {
    const settings = shippingSettingsFromApi(input)
    assert.equal(calculateTotals(5, settings).shipping, '3.95')
    assert.equal(Number(settings.freeShippingThreshold), 45)
  }
  assert.equal(calculateTotals(5, shippingSettingsFromApi({ shipping_rate: '0', free_shipping_enabled: false })).shipping, '0.00')
  assert.equal(calculateTotals(5, shippingSettingsFromApi({ free_shipping_threshold: '0' })).freeShipping, true)
  assert.equal(Number(shippingSettingsFromApi({ free_shipping_threshold: '45.50' }).freeShippingThreshold), 45.5)
})

test('overlapping menu and basket locks preserve the initial body style until the last close', () => {
  let effect
  const context = vm.createContext({ document: { body: { style: { overflow: 'clip' } } }, useEffect: callback => { effect = callback } })
  vm.runInContext(read('lib/use-body-scroll-lock.js').replace(/^import .*$/gm, '').replace('export function', 'function'), context)
  context.useBodyScrollLock(true)
  const first = effect()
  context.useBodyScrollLock(true)
  const second = effect()
  first()
  assert.equal(context.document.body.style.overflow, 'hidden')
  second()
  assert.equal(context.document.body.style.overflow, 'clip')
})

test('search cancels timers and ignores late results from an obsolete query', async () => {
  const state = [false, false, true, 'silk', [], false, false]
  const effects = []
  const timers = new Map()
  const pending = []
  let index = 0
  const cart = { isOpen: false, toggleCart() {}, getItemCount: () => 0 }
  const context = vm.createContext({
    useState: () => { const slot = index++; return [state[slot], value => { state[slot] = value }] },
    useRef: () => ({ current: null }), useCallback: fn => fn, useEffect: (callback, deps) => { effects.push({ callback, deps }) },
    useBodyScrollLock() {}, useLanguage: () => ({ t:String }), usePathname: () => '/', useRouter: () => ({}),
    useCart: selector => (typeof selector === 'function' ? selector(cart) : cart),
    useAuth: () => ({}), shopGroupsFor: () => [], AbortController, encodeURIComponent,
    setTimeout: callback => { const id = {}; timers.set(id, callback); return id }, clearTimeout: id => timers.delete(id),
    fetch: (url, options) => new Promise(resolve => pending.push({ url, options, resolve })),
  })
  const source = read('components/Navbar.jsx').split('\n  return (')[0].replace(/^import .*$/gm, '').replace('export function Navbar', 'function Navbar') + '\n}'
  vm.runInContext(source, context)
  context.Navbar()
  const search = effects.find(effect => effect.deps?.[0] === 'silk').callback
  const cleanup = search()
  const callback = [...timers.values()][0]
  const request = callback()
  cleanup()
  assert.equal(pending[0].options.signal.aborted, true)
  state[4] = [{ id: 'newer-result' }]
  pending[0].resolve({ ok: true, json: async () => [{ id: 'obsolete-result' }] })
  await request
  assert.equal(state[4][0].id, 'newer-result')
  assert.equal(timers.size, 0)
  state[3] = ''
  index = 0
  effects.length = 0
  context.Navbar()
  effects.find(effect => effect.deps?.[0] === '').callback()
  assert.equal(state[5], false)
  assert.equal(state[4].length, 0)
})

test('cookie auth delegates chunk/base64 decoding to SSR and verifies the token with the auth server', async () => {
  const { createServerClient } = require('@supabase/ssr')
  const session = { access_token: 'test-access', refresh_token: 'test-refresh', expires_at: Math.floor(Date.now() / 1000) + 3600, token_type: 'bearer', user: { id: 'verified-user' } }
  const encoded = 'base64-' + Buffer.from(JSON.stringify(session)).toString('base64url')
  const calls = []
  globalThis.__authFactory = (_url, _key, options) => createServerClient('https://test-project.supabase.co', 'test-public', {
    ...options, global: { fetch: async (url, options) => {
      calls.push({ url, options })
      assert.equal(new Headers(options.headers).get('authorization'), 'Bearer test-access')
      return Response.json({ id: 'verified-user', email: 'test@example.com' })
    } },
  })
  globalThis.__authAdmin = { auth: { getUser: async () => ({ data: { user: null }, error: true }) } }
  try {
    const source = fs.readFileSync(path.resolve(root, '../../packages/core/lib/get-auth-user.js'), 'utf8')
      .replace("import { supabaseAdmin } from './supabase'", 'const supabaseAdmin = globalThis.__authAdmin')
      .replace("import { createServerClient } from '@supabase/ssr'", 'const createServerClient = globalThis.__authFactory')
    const { getAuthUser } = await load(source)
    const cookie = `sb-test-project-auth-token.0=${encoded.slice(0, 80)}; sb-test-project-auth-token.1=${encoded.slice(80)}`
    const user = await getAuthUser(new Request('https://example.com', { headers: { cookie } }))
    assert.equal(user.id, 'verified-user')
    assert.equal(calls.length, 1)
    assert.equal(await getAuthUser(new Request('https://example.com', { headers: { cookie, authorization: 'Bearer invalid' } })), null)
    assert.equal(calls.length, 1)
    assert.equal(await getAuthUser(new Request('https://example.com')), null)
  } finally { delete globalThis.__authFactory; delete globalThis.__authAdmin }
})

test('homepage only prices active variants and product selection has no delayed SKU state', () => {
  assert.match(read('app/page.jsx'), /\.in\('product_id', productIds\)\s*\.eq\('is_active', true\)/)
  const product = read('app/collections/[slug]/[productSlug]/ProductClient.jsx')
  assert.match(product, /const selectedSku = matchSku\(/)
  assert.doesNotMatch(product, /setSelectedSku/)
  const home = read('app/HomeClient.jsx')
  const reveal = read('components/home/Reveal.jsx')
  assert.match(reveal, /observer\.disconnect\(\)/)
  assert.doesNotMatch(home, /\.reveal \{ opacity: 0/)
})

test('checkout cannot show a payable fallback total before delivery settings load', () => {
  const checkout = read('app/checkout/page.jsx')
  assert.match(checkout, /if \(submittingRef\.current \|\| loading \|\| couponLoading \|\| !shippingSettings \|\| !validate\(\)\) return/)
  assert.match(checkout, /disabled=\{couponLoading \|\| loading \|\| !shippingSettings\}/)
  assert.match(checkout, /setShippingError\(/)
  assert.match(checkout, /paymentRequestError && <p role="alert"/)
  assert.doesNotMatch(checkout, /30-day returns/)
  assert.match(read('components/CartDrawer.jsx'), /label="Total" value=\{!shippingSettings \? .*'Calculating…'/)
})

test('ribbon colour switching prefetches small families, warms large families on intent, shows optimistic preview and slims SKU payload', () => {
  const client = read('app/collections/[slug]/[productSlug]/ProductClient.jsx')
  assert.match(client, /SMALL_FAMILY_PREFETCH_LIMIT = 12/)
  assert.match(client, /prefetch=\{shouldPrefetch \? true : false\}/)
  assert.match(client, /scroll=\{false\}/)
  assert.match(client, /onTouchStart=\{\(\) => warmChoice\(choice, href\)\}/)
  assert.match(client, /const displayMainImage = pendingColour\?\.image \|\| images\[imgIdx\] \|\| null/)
  assert.match(client, /const recentFamilySwitch = familySwitchTimestamp > 0/)

  const page = read('app/collections/[slug]/[productSlug]/page.jsx')
  assert.match(page, /slug === HAND_FRAYED_COLLECTION \? getCachedHandFrayedChoices\(\)/)
  assert.match(page, /else if \(Array\.isArray\(clientSkus\)\)/)
  assert.match(page, /orderProductSkus\(product, skus\)/)
})

test('orderProductSkus breaks price ties by attribute_config option order so hand-frayed colours always default to 16 Momme', async () => {
  const { orderProductSkus, selectInitialSku } = await import('../lib/product-variants.js')
  const product = {
    slug: 'burgundy-hand-frayed-silk-ribbon',
    attribute_config: [
      { name: 'Weight', options: [{ value: '16 Momme' }, { value: '19 Momme' }, { value: '22 Momme' }, { value: '30 Momme' }] },
      { name: 'Length', options: [{ value: '114 cm' }, { value: '140 cm' }] },
      { name: 'Width', options: [{ value: '0.5"' }, { value: '1"' }] },
    ],
  }
  const scrambled = [
    { id: 'sku-22', price_gbp: 3.0, is_active: true, attributes: { Weight: '22 Momme', Length: '114 cm', Width: '0.5"' } },
    { id: 'sku-19', price_gbp: 3.0, is_active: true, attributes: { Weight: '19 Momme', Length: '114 cm', Width: '0.5"' } },
    { id: 'sku-16-wide', price_gbp: 4.0, is_active: true, attributes: { Weight: '16 Momme', Length: '114 cm', Width: '1"' } },
    { id: 'sku-16', price_gbp: 3.0, is_active: true, attributes: { Weight: '16 Momme', Length: '114 cm', Width: '0.5"' } },
  ]
  const ordered = orderProductSkus(product, scrambled)
  assert.deepEqual(ordered.map(s => s.id), ['sku-16', 'sku-19', 'sku-22', 'sku-16-wide'])
  assert.equal(selectInitialSku(ordered).id, 'sku-16')
})

test('silk fabric PDP enforces cut-to-order non-returnable copy, i18n, lightbox, sticky bar, weave switcher and swatch filtering', () => {
  const fabricClient = read('components/fabric/FabricProductClient.jsx')
  assert.match(fabricClient, /Cut-to-order silk fabric is custom cut for your order and is non-returnable for change of mind/)
  assert.doesNotMatch(fabricClient, /Standard products: request a return within/)
  assert.match(fabricClient, /translatedDelivery\(t, shippingSettings, formatMoney, formatShip, formatThreshold\)/)
  assert.match(fabricClient, /className="product-lightbox"/)
  assert.match(fabricClient, /className="product-sticky-bar"/)
  assert.match(fabricClient, /function FabricWeaveSiblings\(/)
  assert.match(fabricClient, /COLLAPSED_SWATCH_LIMIT = 16/)
  assert.match(fabricClient, /className="fabric-swatch-search"/)

  const page = read('app/collections/[slug]/[productSlug]/page.jsx')
  assert.match(page, /async function getSameWeaveFabricSiblings\(product\)/)
  assert.match(page, /weaveSiblings=\{fabricWeaveSiblings\}/)
})

test('PDP polish: dynamic business-day delivery range, normalized labels, duties copy, trust SVGs, and silk shade notes', async () => {
  const { addBusinessDays, estimatedDeliveryRange } = await import('../lib/delivery-estimate.js')
  // Friday 2026-12-25 + 1 business day = Monday 2026-12-28
  const friday = new Date(Date.UTC(2026, 11, 25))
  assert.equal(addBusinessDays(friday, 1).toISOString().slice(0, 10), '2026-12-28')
  // 9 business days from Fri Dec 25 -> Thu Jan 7; 17 business days -> Tue Jan 19
  assert.equal(addBusinessDays(friday, 9).toISOString().slice(0, 10), '2027-01-07')
  assert.equal(addBusinessDays(friday, 17).toISOString().slice(0, 10), '2027-01-19')
  const enRange = estimatedDeliveryRange(friday, 'en-GB')
  assert.match(enRange, /7 Jan.*19 Jan|Jan 7.*Jan 19/)
  const zhRange = estimatedDeliveryRange(friday, 'zh-CN')
  assert.match(zhRange, /1月7日.*1月19日/)

  const selectionSrc = read('lib/product-selection.js')
  assert.match(selectionSrc, /export function displayAttributeLabel\(name\)/)

  const productClient = read('app/collections/[slug]/[productSlug]/ProductClient.jsx')
  assert.match(productClient, /Shipping calculated at checkout · Import duties depend on destination\./)
  assert.match(productClient, /displayAttributeLabel\(attr\.name\)/)
  assert.match(productClient, /16 Momme: light &amp; airy/)
  assert.match(productClient, /Approx\. 5 yards · Wooden spool/)
  assert.match(productClient, /Order today — estimated delivery: \{window\}/)
  assert.match(productClient, /Natural mulberry silk may vary slightly in tone under different lighting\./)
  assert.match(productClient, /className="product-trust-bar"/)
  assert.doesNotMatch(productClient, /🔒 Secure Checkout/)

  const fabricClient = read('components/fabric/FabricProductClient.jsx')
  assert.match(fabricClient, /Shipping calculated at checkout · Import duties depend on destination\./)
  assert.match(fabricClient, /Order today — estimated delivery: \{window\}/)
  assert.match(fabricClient, /Natural mulberry silk may vary slightly in tone under different lighting\./)
  assert.match(fabricClient, /className="product-trust-bar"/)
  assert.match(fabricClient, /Grade 6A Mulberry Silk/)
  assert.match(fabricClient, /className="fabric-detail-summary"/)
  assert.match(fabricClient, /className="fabric-detail-about"/)
  assert.match(fabricClient, /product\.careInstructionsHtml/)
  assert.match(fabricClient, /<ProductMiniFaq collection="silk-fabric" \/>/)
  assert.ok(
    fabricClient.indexOf('className="fabric-detail-price"') < fabricClient.indexOf('className="fabric-detail-about"'),
    'fabric price and purchase options should appear above the long description',
  )

  const productPage = read('app/collections/[slug]/[productSlug]/page.jsx')
  assert.match(productPage, /careInstructions: typeof product\.care_instructions/)

  assert.match(productClient, /className="product-hero-summary"/)
  assert.match(productClient, /2mm: fine stems &amp; miniatures/)
  assert.match(productClient, /<ProductMiniFaq collection=\{collectionSlug\} \/>/)
  assert.match(productClient, /<T>\{colourNote\}<\/T>/)
  assert.match(productClient, /translateSpecValue\(t, spec\.value\)/)
  assert.match(fabricClient, /translateSpecValue\(t, value\)/)
})

test('PDP specs, care instructions and colour notes localize cleanly across all 6 languages without duplicate catalog keys', async () => {
  const { translateSpecValue, translateMultilineText } = await import('../lib/product-i18n.js')
  const { catalog } = await import('../lib/translation-catalog.js')
  const { fineSilkColourNote } = await import('../lib/fine-silk-colour-notes.js')
  const { handFrayedColourNote } = await import('../lib/hand-frayed-colour-notes.js')
  const { vintageCrinkleColourNote } = await import('../lib/vintage-crinkle-colour-notes.js')

  const seen = new Set()
  const bySource = new Map()
  for (const row of catalog) {
    assert.equal(row.length, 8, `catalog row must have 8 columns: ${row[1]}`)
    assert.ok(!seen.has(row[1]), `duplicate translation catalog source: ${row[1]}`)
    seen.add(row[1])
    bySource.set(row[1], row)
  }

  const deMap = new Map(catalog.map(row => [row[1], row[3]]))
  const zhMap = new Map(catalog.map(row => [row[1], row[2]]))
  const makeT = map => (source, values) => {
    let out = map.get(source) || source
    if (values) {
      for (const [k, v] of Object.entries(values)) out = out.replaceAll(`{${k}}`, String(v))
    }
    return out
  }
  const tDe = makeT(deMap)
  const tZh = makeT(zhMap)

  assert.equal(translateSpecValue(tZh, '19 momme'), '19 姆米')
  assert.equal(translateSpecValue(tDe, '140 cm wide'), '140 cm breit')
  assert.equal(translateSpecValue(tZh, 'Dresses · Blouses · Scarves'), '连衣裙 · 衬衫 · 丝巾围巾')
  assert.equal(translateSpecValue(tDe, '100% Pure Mulberry Silk (Grade 6A)'), '100 % reine Maulbeerseide (Güteklasse 6A)')

  const multiCare = [
    'Hand wash gently in cool water with a mild silk detergent if needed, then lay flat to dry away from direct sunlight.',
    'Do not iron or steam — ironing will flatten the hand-distressed crinkle texture.',
    'Store rolled on its natural wooden spool, away from moisture, perfume, and sharp edges.',
  ].join('\n\n')
  const zhCare = translateMultilineText(tZh, multiCare)
  assert.ok(zhCare.includes('切勿熨烫或蒸汽挂烫') && zhCare.includes('天然木轴'))

  for (const key of ['Material', 'Fibre composition', 'Silk weight', 'Edge finish', 'Packaging', 'Best for', 'Max continuous cut', 'Weave']) {
    assert.ok(bySource.has(key), `missing spec key in catalog: ${key}`)
  }
  for (const slug of ['mulberry-silk-ribbon-black', 'mulberry-silk-ribbon-cloud-white']) {
    const note = fineSilkColourNote('fine-silk-ribbons', slug)
    assert.ok(note && bySource.has(note), `missing fine silk colour note in catalog: ${slug}`)
  }
  for (const slug of [
    'burgundy-hand-frayed-silk-ribbon',
    'pearl-white-hand-frayed-silk-ribbon',
    'lotus-pink-hand-frayed-silk-ribbon',
    'aqua-mist-hand-frayed-silk-ribbon',
    'champagne-gold-hand-frayed-silk-ribbon',
    'cinnamon-rose-hand-frayed-silk-ribbon',
    'espresso-brown-hand-frayed-silk-ribbon',
  ]) {
    const note = handFrayedColourNote('hand-frayed-silk-ribbons', slug)
    assert.ok(note && bySource.has(note), `missing hand-frayed colour note in catalog: ${slug}`)
  }
  for (const colour of [
    'berry-red', 'black', 'blue-grey', 'chocolate-brown', 'cloud-white',
    'cool-lavender', 'creamy-beige', 'deep-blue-grey', 'distant-mountain-blue',
    'dusty-pink', 'fresh-mint-green', 'golden-goose', 'grapefruit-pink',
    'light-mist-blue', 'light-pink', 'mauve-pink', 'meadow-green', 'mint-green',
    'pale-blue', 'peach-sorbet', 'sakura-pink', 'soft-green', 'soft-lake-blue',
    'soft-lavender', 'soft-pink', 'vintage-green', 'whisper-pink', 'wild-rose',
    'young-grass-green',
  ]) {
    const note = vintageCrinkleColourNote('vintage-inspired-ribbons', `vintage-crinkle-silk-ribbon-${colour}`)
    assert.ok(note && bySource.has(note), `missing vintage crinkle colour note in catalog: ${colour}`)
  }

  const { storefrontProduct } = await import('../lib/storefront-copy.js')
  const normalized = storefrontProduct({
    name: 'Chazi Yanhong · 30 Momme · 135 cm',
    specifications: [
      { key: 'Fabric type', value: 'Chazi Yanhong' },
      { key: 'Material', value: '100% Pure Mulberry Silk (Grade 6A Crêpe Satin)' },
    ],
  })
  assert.equal(normalized.name, 'Vivid Blossoms · 30 Momme · 135 cm')
  assert.equal(normalized.specifications[0].value, 'Vivid Blossoms')
  assert.equal(normalized.specifications[1].value, '100% Pure Mulberry Silk (Grade 6A Crepe Satin)')

  const { productReturnPolicy } = await import('../lib/merchant-return-policy.js')
  const multiReturn = productReturnPolicy({ collection: 'hand-frayed-silk-ribbons' }, ['GB', 'US', 'DE', 'JP'])
  assert.deepEqual(multiReturn.applicableCountry, ['GB', 'US', 'DE', 'JP'])
  assert.match(read('app/layout.jsx'), /areaServed: CHECKOUT_COUNTRIES\.map/)
  assert.match(read('app/layout.jsx'), /availableLanguage: \['en', 'zh', 'de', 'fr', 'es', 'it', 'ja'\]/)
  assert.match(read('app/shipping-returns/page.jsx'), /\['GBP', \.\.\.foreignCurrencies\]\.join/)

  // Stripe Checkout uses Dashboard Dynamic Payment Methods (no hardcoded card-only restriction)
  const stripeRoute = read('app/api/stripe/create-checkout-session/route.js')
  assert.doesNotMatch(stripeRoute, /payment_method_types:\s*\['card'\]/)
  assert.match(stripeRoute, /mode:\s*'payment'/)
  assert.match(read('components/CartDrawer.jsx'), /trackBeginCheckout\(items,\s*subtotal\)/)
  assert.match(read('app/order-confirmed/OrderConfirmedClient.jsx'), /trackConfirmedPurchase\(/)

  // ProductClient must declare careText before translatedCareText (prevents TDZ crash on non-English PDPs)
  const productClient = read('app/collections/[slug]/[productSlug]/ProductClient.jsx')
  assert.ok(productClient.indexOf('const careText =') > 0 && productClient.indexOf('const careText =') < productClient.indexOf('const translatedCareText ='))
  assert.match(productClient, /CRINKLE_CARE_SECTIONS/)
  assert.match(productClient, /<FreeShippingProgress/)
  assert.match(productClient, /<PaymentMethodsStrip \/>/)
  assert.match(productClient, /trackBeginCheckout\(nextItems,\s*nextSubtotal\)/)
  const fabricClient = read('components/fabric/FabricProductClient.jsx')
  assert.match(fabricClient, /<FreeShippingProgress/)
  assert.match(fabricClient, /<PaymentMethodsStrip \/>/)
  assert.match(fabricClient, /trackBeginCheckout\(nextItems,\s*nextSubtotal\)/)
})
