const { storefrontProduct } = require('../lib/storefront-copy.js')
const { sellablePublicProducts } = require('../lib/fabric.js')
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8').replace(/\r\n/g, '\n')
const compile = (source, bindings, result) => new Function(...Object.keys(bindings), source.replace(/^import .*$/gm, '').replace(/^export /gm, '') + `;return ${result}`)(...Object.values(bindings))

function welcome({ mobile = true, query = '', hash = '' } = {}) {
  const storage = new Map(), states = [], effects = [], timers = new Map(), listeners = new Map()
  const source = read('components/WelcomePopup.jsx').split('\n  if (!show) return null')[0]
  const render = compile(source.replace('export default function', 'function') + '\n}', {
    useState: initial => { const i = states.length; states.push(initial); return [initial, value => { states[i] = value }] },
    useRef: value => ({ current: value }), useCallback: fn => fn, useEffect: fn => effects.push(fn),
    usePathname: () => '/', useSearchParams: () => new URLSearchParams(query), useBodyScrollLock() {},
    localStorage: { getItem: () => null }, sessionStorage: { getItem: k => storage.get(k), setItem: (k,v) => storage.set(k,v) },
    window: { location:{hash, pathname:"/collections",search:""}, matchMedia: () => ({ matches: mobile }), history: { replaceState() {} },
      addEventListener: (type, fn) => listeners.set(type, fn), removeEventListener: type => listeners.delete(type),
    },
    setTimeout: (fn, delay) => { timers.set(delay, fn); return delay }, clearTimeout: id => timers.delete(id),
  }, 'WelcomePopup')
  render()
  return { storage, states, effects, timers, listeners }
}

test('mobile visitors get no automatic promotional dialog but can open the offer by choice', () => {
  const h = welcome()
  h.effects[1]()
  assert.equal(h.timers.size, 0)
  assert.equal(h.states[0], false)
  const cleanup = h.effects[5]()
  h.listeners.get('osr:welcome-open')()
  assert.equal(h.states[0], true)
  assert.equal(h.states[1], 'form')
  cleanup()
  assert.equal(h.listeners.size, 0)
})

test('desktop invitation cleanup and intentional email verification results remain functional', () => {
  const desktop = welcome({ mobile: false })
  const cleanup = desktop.effects[1]()
  assert.equal(desktop.timers.size, 1)
  cleanup()
  assert.equal(desktop.timers.size, 0)
  const verified = welcome({ query: 'verified=success&code=EXAMPLE' })
  verified.effects[0]()
  assert.equal(verified.states[0], true)
  assert.equal(verified.states[1], 'success')
  assert.equal(verified.states[5], 'EXAMPLE')
})

test('Shop Now stores only recognized welcome codes without opening the signup dialog', () => {
  const shop = welcome({hash:'#osr-promo=OSR-K8XM7PR4'})
  shop.effects[0]()
  assert.equal(shop.storage.get('osr-welcome-code'),'OSR-K8XM7PR4')
  assert.equal(shop.states[0],false)
  const invalid = welcome({hash:'#osr-promo=SALE'})
  invalid.effects[0]()
  assert.equal(invalid.storage.size,0)
})

function collectionIndex({ products = [], pictures = [], skus = null, error = null }) {
  const rows = products.map((product, index) => ({ id: product.id || `p-${index}`, ...product }))
  const skuRows = skus || rows.map((product, index) => ({
    id: `s-${index}`, product_id: product.id, price_gbp: 10, is_active: true,
  }))
  const prefix = read('app/collections/page.jsx').split("export default async function CollectionsPage({ lang = 'en' } = {}) {")[0]
  const body = read('app/collections/page.jsx')
    .split("export default async function CollectionsPage({ lang = 'en' } = {}) {")[1]
    .split('\n  return (')[0]
  return compile(prefix + `\nasync function render() {${body}\nreturn available;}`, {
    pageMetadata: value => value,
    COLLECTION_META: { fine: {}, empty: {}, tools: {} },
    sellablePublicProducts,
    displayImageUrl: src => src,
    readActiveSkuRows: compile(read('lib/active-skus.js'), {}, 'readActiveSkuRows'),
    supabaseAdmin: { from(table) {
      const state = { range: null, inIds: null, limit: null, cursor: null, eqs: {} }
      const query = {
        select() { return query },
        eq(key, value) { state.eqs[key] = value; return query },
        in(key, ids) { state.inIds = ids; return query },
        order() { return query },
        range(from, to) { state.range = [from, to]; return query },
        limit(value) { state.limit = value; return query },
        gt(key, value) { state.cursor = value; return query },
        then(resolve, reject) {
          if (table === 'site_images') return Promise.resolve({ data: pictures, error: null }).then(resolve, reject)
          if (table === 'products') {
            const data = error ? null : rows.slice(state.range?.[0] ?? 0, state.range ? state.range[1] + 1 : 500)
            return Promise.resolve({ data, error }).then(resolve, reject)
          }
          if (table === 'product_skus') {
            let data = skuRows.filter(row => !state.inIds || state.inIds.includes(row.product_id))
            if (state.eqs.is_active != null) data = data.filter(row => row.is_active === state.eqs.is_active)
            if (state.cursor != null) data = data.filter(row => row.id > state.cursor)
            if (state.limit != null) data = data.slice(0, state.limit)
            return Promise.resolve({ data, error: null }).then(resolve, reject)
          }
          return Promise.resolve({ data: [], error: null }).then(resolve, reject)
        },
      }
      return query
    } },
  }, 'render')()
}

test('collection navigation uses real published inventory and photographs and omits empty collections', async () => {
  const result = await collectionIndex({
    products: [{ collection: 'fine', images: [] }, { collection: 'fine', images: ['ribbon.jpg'] }, { collection: 'tools', images: ['spool.jpg'] }],
    pictures: [{ key: 'home_col_tools', url: 'studio.jpg' }],
  })
  assert.deepEqual(result.map(row => row.slug), ['fine', 'tools'])
  assert.deepEqual(result.map(row => row.count), [2, 1])
  assert.deepEqual(result.map(row => row.image), ['ribbon.jpg', 'studio.jpg'])
})

test('a failed catalog query cannot publish an empty collections landing page', async () => {
  await assert.rejects(collectionIndex({ error: { message: 'Database unavailable' } }), /Unable to load collections/)
})

test('temporary availability errors cannot mark a populated collection noindex', async () => {
  const prefix = read('app/collections/[slug]/page.jsx').split('export default async function CollectionPage')[0]
  const run = error => compile(prefix, {
    cache: fn => fn, unstable_cache: fn => fn, storefrontProduct, sellablePublicProducts, FABRIC_COLLECTION: 'silk-fabric', COLLECTION_META: { fine: { name: 'Fine', desc: 'Fine ribbon' } },
    STOREFRONT_CATALOG_CACHE_TAG: 'storefront-catalog',
    STOREFRONT_JOURNAL_CACHE_TAG: 'storefront-journal',
    STOREFRONT_SITE_IMAGES_CACHE_TAG: 'storefront-site-images',
    supabaseServer: { from: table => ({ select: () => ({ eq() { return this },
      order() { return this }, single: async () => ({ data: null }),
      then(resolve) { return Promise.resolve({ data: error ? null : [], error }).then(resolve) },
    }) }) },
  }, 'generateMetadata')({ params: { slug: 'fine' } })
  await assert.rejects(run({ message: 'Unavailable' }), /Unable to load collection/)
  assert.equal((await run(null)).robots.index, false, 'a genuinely empty collection remains noindex')
})
