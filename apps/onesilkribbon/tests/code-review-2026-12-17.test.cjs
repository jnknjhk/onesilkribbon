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

test('P1-1 public catalog and translation readers are cached with explicit storefront tags', () => {
  const home = read('app/page.jsx')
  assert.match(home, /unstable_cache\(readActiveHomepageProducts/)
  assert.match(home, /unstable_cache\(readActivePriceSkus/)
  for (const tag of ['STOREFRONT_CATALOG_CACHE_TAG', 'STOREFRONT_JOURNAL_CACHE_TAG', 'STOREFRONT_SITE_IMAGES_CACHE_TAG']) {
    assert.ok(home.includes(tag), `homepage missing ${tag}`)
  }
  const collection = read('app/collections/[slug]/page.jsx')
  assert.match(collection, /getHeroImage = cache\(unstable_cache/)
  assert.match(collection, /getActiveProducts = cache\(unstable_cache/)
  assert.match(collection, /getCollectionSkuRows = unstable_cache/)
  assert.match(collection, /getRelatedJournalArticle = unstable_cache/)
  assert.match(collection, /getFabricCollection = cache\(unstable_cache/)
  for (const tag of ['STOREFRONT_CATALOG_CACHE_TAG', 'STOREFRONT_JOURNAL_CACHE_TAG', 'STOREFRONT_SITE_IMAGES_CACHE_TAG']) {
    assert.ok(collection.includes(tag), `collection page missing ${tag}`)
  }
  assert.match(read('app/collections/silk-ribbons/page.jsx'), /getHouses = cache\(unstable_cache/)
  assert.match(read('app/collections/silk-ribbons/page.jsx'), /STOREFRONT_CATALOG_CACHE_TAG/)
  assert.match(read('app/collections/silk-fabric/types/[type]/page.jsx'), /getTypePage = cache\(unstable_cache/)
  assert.match(read('lib/storefront-availability.js'), /tags: \[STOREFRONT_CATALOG_CACHE_TAG\]/)
  assert.match(read('lib/fabric-types-server.js'), /STOREFRONT_CATALOG_CACHE_TAG/)
  const translations = read('lib/translations-server.js')
  assert.match(translations, /unstable_cache\(readDictionary/)
  assert.match(translations, /export const publicEntries = unstable_cache/)
  assert.match(translations, /STOREFRONT_TRANSLATIONS_CACHE_TAG/)
  assert.match(read('app/api/admin/translations/route.js'), /revalidateTag\(STOREFRONT_TRANSLATIONS_CACHE_TAG, \{ expire: 0 \}\)/)
  assert.match(read('admin/api/journal.js'), /revalidateTag\(STOREFRONT_JOURNAL_CACHE_TAG, \{ expire: 0 \}\)/)
  assert.match(read('app/api/settings/route.js'), /force-dynamic/)
})

test('P2-1 corrupt translation JSON falls back to defaults with a safe log', async () => {
  const languages = require('../lib/languages.js')
  const { catalog } = require('../lib/translation-catalog.js')
  const { storefrontCopy } = require('../lib/storefront-copy.js')
  const { COLLECTIONS } = require('../lib/collections.js')
  const { CHECKOUT_COUNTRIES } = require('../lib/checkout-countries.js')
  const getFaqs = loadPaymentModule('app/faq/faq-data.js', { CHECKOUT_COUNTRIES }, 'getFaqs')
  const { safeParseJsonObject } = require('../lib/json-safety.js')

  const run = async value => {
    const logs = []
    const original = console.error
    console.error = (...args) => logs.push(args)
    try {
      const db = {
        from: () => ({
          select() { return this },
          eq() { return this },
          maybeSingle: async () => ({ data: value === undefined ? null : { value }, error: null }),
        }),
      }
      const server = loadPaymentModule('lib/translations-server.js', {
        ...languages, catalog, storefrontCopy, db, COLLECTIONS, CHECKOUT_COUNTRIES, getFaqs,
        unstable_cache: fn => fn,
        safeParseJsonObject,
        STOREFRONT_TRANSLATIONS_CACHE_TAG: 'storefront-translations',
      }, '({ dictionary })')
      return { doc: await server.dictionary('zh'), logs }
    } finally {
      console.error = original
    }
  }

  for (const value of ['{not json', 'null', '[]', '"text"']) {
    const { doc, logs } = await run(value)
    assert.equal(doc.entries.Shop, '选购')
    assert.equal(doc.entries.About, '关于我们')
    assert.deepEqual(doc.overrides, {})
    assert.equal(doc.revision, null)
    assert.equal(logs.length, 1, value)
    const payload = logs[0][1]
    assert.equal(payload.key, 'store_translations_v1_zh')
    assert.equal(payload.lang, 'zh')
    assert.match(payload.error, /SyntaxError|InvalidShape/)
    assert.ok(!JSON.stringify(logs).includes(value), 'must not log corrupt contents')
    assert.ok(!JSON.stringify(logs).includes('选购'), 'must not log the full dictionary')
  }
  const missing = await run(undefined)
  assert.equal(missing.doc.entries.Shop, '选购')
  assert.deepEqual(missing.logs, [])
  const badOverrides = await loadPaymentModule('lib/translations-server.js', {
    ...languages, catalog, storefrontCopy, COLLECTIONS, CHECKOUT_COUNTRIES, getFaqs,
    unstable_cache: fn => fn, safeParseJsonObject, STOREFRONT_TRANSLATIONS_CACHE_TAG: 'storefront-translations',
    db: { from: () => ({ select() { return this }, eq() { return this }, maybeSingle: async () => ({ data: { value: '{"revision":"r1","overrides":["bad"]}' } }) }) },
  }, '{ dictionary }').dictionary('zh')
  assert.equal(badOverrides.revision, 'r1')
  assert.deepEqual(badOverrides.overrides, {})
  assert.equal(badOverrides.entries.Shop, '选购')
})

test('P2-1 localized pages and metadata degrade to target-language defaults when translations fail', async () => {
  const languages = require('../lib/languages.js')
  const { catalog } = require('../lib/translation-catalog.js')
  const { chromeEntries } = require('../lib/chrome-translations.js')
  const { indexedPaths, localPath, alternateLinks, languageTag } = require('../lib/locale-paths.js')
  const logs = []
  const original = console.error
  console.error = (...args) => logs.push(args)
  try {
    const { localizedPage, localizedMetadata, localizedChromeEntries } = loadPaymentModule('lib/localized-seo.js', {
      cache: fn => fn,
      notFound: () => { const error = new Error('NEXT_NOT_FOUND'); error.digest = 'NEXT_NOT_FOUND'; throw error },
      targets: languages.targets,
      translate: languages.translate,
      dictionary: async lang => { if (lang === 'de') throw new Error('database down'); return { entries: { Shop: '选购', About: '关于我们' } } },
      publicEntries: async entries => entries,
      chromeEntries,
      alternateLinks,
      languageTag,
      localPath,
      indexedPaths,
      pageMetadata: value => ({ ...value, openGraph: {} }),
      catalog,
    }, '({ localizedPage, localizedMetadata, localizedChromeEntries })')

    const page = await localizedPage('de', '/')
    assert.equal(page.path, '/de')
    assert.equal(page.words.About, 'Über uns', 'falls back to built-in German defaults')
    assert.equal(page.t('Shop'), 'Shop')
    assert.equal(logs.length, 1)
    assert.deepEqual(logs[0][1], { lang: 'de', error: 'Error' })
    const meta = await localizedMetadata('de', '/', 'The Ribbon House', 'About', undefined)
    assert.ok(meta.alternates)
    assert.equal(meta.openGraph.locale, 'de_DE')
    assert.deepEqual(await localizedChromeEntries('de'), {})
    const zh = await localizedPage('zh', '/')
    assert.equal(zh.words.Shop, '选购')
    assert.equal(zh.t('About'), '关于我们')
  } finally {
    console.error = original
  }
})

test('P2-1 corrupt product split settings return null and legacy redirects degrade safely', async () => {
  const splitSource = read('lib/product-splits.js')
  const logs = []
  const original = console.error
  console.error = (...args) => logs.push(args)
  try {
    const splits = compile(splitSource, {
      validSkus: skus => skus || [],
      variantUrl: (url, sku) => `${url}?sku=${sku.id}`,
      safeParseJsonObject: require('../lib/json-safety.js').safeParseJsonObject,
      logInvalidConfiguration: (context, reason) => console.error('Invalid JSON configuration', { ...context, reason }),
    }, '({ FINE_SILK_SPLIT, readProductSplit, splitLegacyTarget })')

    for (const value of ['{broken', 'null', '[]', '"text"', '{"colours":null}', '{"colours":[]}', '{"colours":"x"}']) {
      const result = await splits.readProductSplit({ from: () => ({
        select() { return this }, eq() { return this },
        maybeSingle: async () => ({ data: { value }, error: null }),
      }) }, splits.FINE_SILK_SPLIT)
      assert.equal(result, null, value)
    }
    assert.ok(logs.length >= 7)
    const logText = JSON.stringify(logs)
    assert.ok(!logText.includes('{broken'))
    assert.ok(!logText.includes('Pearl'))
    assert.ok(!logText.includes('"colours"'), 'logs do not echo configuration content')
    const db = { from: () => ({
      select() { return this }, eq() { return this },
      maybeSingle: async () => ({ data: { value: '{broken' }, error: null }),
    }) }
    assert.equal(await splits.splitLegacyTarget(db, splits.FINE_SILK_SPLIT, undefined), null)
    assert.equal(await splits.readProductSplit({ from: () => ({
      select() { return this }, eq() { return this },
      maybeSingle: async () => ({ data: { value: '{"colours":{"p1":"Pearl"}}' }, error: null }),
    }) }, splits.FINE_SILK_SPLIT).then(value => value.colours.p1), 'Pearl')
  } finally {
    console.error = original
  }
})

test('P2-2 product metadata stays canonical while ProductPage renders requested ?sku= price server-side', () => {
  const page = read('app/collections/[slug]/[productSlug]/page.jsx')
  const metadataBlock = page.slice(page.indexOf('export async function generateMetadata'), page.indexOf('// ── 服务端渲染'))
  assert.doesNotMatch(metadataBlock, /searchParams/)
  assert.match(page, /export default async function ProductPage\(\{ params, searchParams \}\)/)
  assert.match(page, /selectInitialSku\(orderedSkus, requestedSkuId\)/)
  assert.match(page, /initialFabricSku\(fabricProduct, orderedSkus, requestedSkuId\)/)
  assert.match(page, /<ProductClient key=\{product\.id\}/)
  assert.match(page, /<FabricProductClient\s+key=\{product\.id\}/)
  assert.doesNotMatch(page, /requestCspNonce/)

  const client = read('app/collections/[slug]/[productSlug]/ProductClient.jsx')
  assert.match(client, /new URLSearchParams\(window\.location\.search\)\.get\('sku'\)/)
  assert.match(client, /skus\.find\(sku => sku\.id === requested\)/)
  assert.match(client, /setSelectedAttrs\(skuAttributes\(product, match\)\)/)
  assert.doesNotMatch(client, /useSearchParams/)
  const fabric = read('components/fabric/FabricProductClient.jsx')
  assert.match(fabric, /new URLSearchParams\(window\.location\.search\)\.get\('sku'\)/)
  assert.match(fabric, /colours\.find\(item => item\.skuId === requested\)/)
  assert.match(fabric, /setColourId\(match\.skuId\)/)
  assert.doesNotMatch(fabric, /useSearchParams/)

  const language = read('components/Language.jsx')
  const deps = language.match(/\}, \[admin, choice,[^\]]*\]\)/)
  assert.ok(deps)
  assert.doesNotMatch(deps[0], /initialEntries/)
  assert.match(language, /const \[serverEntries\] = useState\(initialServerEntries\)/)
})

test('P2-4 welcome popup removes only its query parameters, preserving locale, hash and history state', () => {
  const run = ({ query = '', href, pathname, search = '', hash = '' }) => {
    const states = [], effects = [], calls = []
    const storage = new Map()
    const source = read('components/WelcomePopup.jsx').split('\n  if (!show) return null')[0].replace(/^import .*$/gm, '')
    const Component = new Function(
      'useState', 'useRef', 'useCallback', 'useEffect', 'usePathname', 'useSearchParams',
      'useBodyScrollLock', 'targets', 'localStorage', 'sessionStorage', 'window', 'subscribeEmail', 'isValidEmail',
      source.replace('export default function', 'function') + '\nreturn { handleClose };\n}\nreturn WelcomePopup',
    )(
      initial => { const i = states.length; states.push(initial); return [initial, next => { states[i] = typeof next === 'function' ? next(states[i]) : next }] },
      value => ({ current: value }), fn => fn,
      callback => effects.push(callback),
      () => pathname,
      () => new URLSearchParams(query),
      () => {},
      require('../lib/languages.js').targets,
      { getItem: () => null, setItem() {} },
      { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
      {
        location: { href, pathname, search, hash, origin: 'https://onesilkribbon.com' },
        history: { state: { key: 'history-state' }, replaceState: (state, _unused, url) => calls.push({ state, url }) },
        matchMedia: () => ({ matches: false }),
        addEventListener() {}, removeEventListener() {},
      },
      async () => ({ ok: true }), () => true,
    )
    Component()
    effects[0]()
    return { states, calls, storage }
  }

  const success = run({
    query: 'verified=success&code=WELCOME-ABC&utm_source=x',
    href: 'https://onesilkribbon.com/zh?verified=success&code=WELCOME-ABC&utm_source=x#section',
    pathname: '/zh', search: '?verified=success&code=WELCOME-ABC&utm_source=x', hash: '#section',
  })
  assert.equal(success.states[1], 'success')
  assert.equal(success.states[5], 'WELCOME-ABC')
  assert.deepEqual(success.calls.at(-1), { state: { key: 'history-state' }, url: '/zh?utm_source=x#section' })

  const already = run({
    query: 'verified=already', href: 'https://onesilkribbon.com/de/collections/fine-silk-ribbons?verified=already&utm_source=x#top',
    pathname: '/de/collections/fine-silk-ribbons', search: '?verified=already&utm_source=x', hash: '#top',
  })
  assert.deepEqual(already.calls.at(-1), { state: { key: 'history-state' }, url: '/de/collections/fine-silk-ribbons?utm_source=x#top' })

  const invalid = run({ query: 'verified=invalid', href: 'https://onesilkribbon.com/?verified=invalid', pathname: '/', search: '?verified=invalid' })
  assert.deepEqual(invalid.calls.at(-1), { state: { key: 'history-state' }, url: '/' })

  const promo = run({
    href: 'https://onesilkribbon.com/zh?utm=1#osr-promo=OSR-K8XM7PR4&view=grid',
    pathname: '/zh', search: '?utm=1', hash: '#osr-promo=OSR-K8XM7PR4&view=grid',
  })
  assert.deepEqual(promo.calls.at(-1), { state: { key: 'history-state' }, url: '/zh?utm=1#view=grid' })
  assert.equal(promo.storage.get('osr-welcome-code'), 'OSR-K8XM7PR4')
  assert.doesNotMatch(read('components/WelcomePopup.jsx'), /replaceState\(\{\}, '', '\/'\)/)
})
