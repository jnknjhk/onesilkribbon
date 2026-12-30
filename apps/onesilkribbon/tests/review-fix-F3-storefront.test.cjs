const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')

function languageHarness({ pathname, params = {}, saved = null, entriesByLang = {}, navigatorLanguages = ['en-GB'] }) {
  const source = read('components/Language.jsx')
  const start = source.indexOf('export function LanguageProvider')
  const end = source.indexOf('return <Context.Provider', start)
  assert.ok(start >= 0 && end > start, 'LanguageProvider source shape changed')
  const keyLine = source.match(/const key = '[^']+'/)?.[0] || "const key = 'osr-language-v1'"
  const slice = keyLine + '\n' + source.slice(start, end).replace('export function LanguageProvider', 'function LanguageProvider')
  const body = slice + '\nreturn { lang, entries: loaded?.lang === lang ? loaded.entries : {}, choose, failed: loaded?.failed };\n}'
  const localePaths = require('../lib/locale-paths.js')
  const languages = require('../lib/languages.js')
  const storage = new Map(saved ? [['osr-language-v1', saved]] : [])
  const writes = []
  const replaced = []
  const fetches = []
  const states = []
  let stateIndex = 0
  let effects = []
  const context = vm.createContext({
    useEffect: callback => effects.push(callback),
    useState(initial) {
      const index = stateIndex++
      if (!(index in states)) states[index] = initial
      return [states[index], next => { states[index] = typeof next === 'function' ? next(states[index]) : next }]
    },
    usePathname: () => pathname,
    useRouter: () => ({ replace: url => replaced.push(url) }),
    useParams: () => params,
    localStorage: {
      getItem: key => storage.has(key) ? storage.get(key) : null,
      setItem: (key, value) => { writes.push([key, value]); storage.set(key, value) },
    },
    navigator: { languages: navigatorLanguages, language: navigatorLanguages[0] },
    document: { documentElement: { lang: 'en-GB' } },
    window: { location: { search: '', hash: '' } },
    indexedPaths: localePaths.indexedPaths,
    languageTag: localePaths.languageTag,
    targets: languages.targets,
    languages: languages.languages,
    detectLanguage: languages.detectLanguage,
    localPath: localePaths.localPath,
    AbortController,
    fetch: async url => {
      fetches.push(url)
      const code = new URL(url, 'https://onesilkribbon.test').searchParams.get('lang')
      return { ok: true, json: async () => entriesByLang[code] || {} }
    },
    setTimeout, clearTimeout,
  })
  const LanguageProvider = vm.runInContext(body + '\nLanguageProvider', context)
  const flush = () => new Promise(resolve => setTimeout(resolve, 0))
  let view
  function render() {
    stateIndex = 0
    effects = []
    return LanguageProvider({ children: null })
  }
  function runEffects() {
    for (const effect of [...effects]) effect()
  }
  async function mount() {
    view = render()
    runEffects()
    await flush()
    view = render()
    return view
  }
  async function chooseAndReload(code) {
    view.choose(code)
    view = render()
    runEffects()
    await flush()
    view = render()
    return view
  }
  return {
    get view() { return view },
    context,
    writes,
    replaced,
    fetches,
    mount,
    chooseAndReload,
  }
}

test('English-only static pages keep html lang en-GB and ignore saved language while localized routes still navigate', async () => {
  for (const pathname of ['/privacy', '/terms']) {
    const page = languageHarness({ pathname, saved: 'fr' })
    await page.mount()
    assert.equal(page.context.document.documentElement.lang, 'en-GB', pathname)
    assert.equal(page.view.lang, 'en', pathname)
    assert.deepEqual(Object.keys(page.view.entries), [], pathname)
    assert.deepEqual(page.fetches, [], pathname)
    assert.deepEqual(page.replaced, [], pathname)
    page.view.choose('de')
    assert.deepEqual(page.replaced, ['/de'], pathname)
    assert.deepEqual(page.writes, [], pathname)
  }

  const about = languageHarness({
    pathname: '/about',
    saved: 'fr',
    entriesByLang: { fr: { 'About the studio': 'À propos de l’atelier' } },
  })
  await about.mount()
  assert.equal(about.context.document.documentElement.lang, 'en-GB')
  assert.equal(about.view.lang, 'fr')
  assert.equal(about.view.entries['About the studio'], 'À propos de l’atelier')
  assert.deepEqual(about.replaced, [])

  const localized = languageHarness({
    pathname: '/fr/collections/fine-silk-ribbons',
    params: { lang: 'fr' },
    entriesByLang: { fr: { Checkout: 'Commande' } },
  })
  await localized.mount()
  assert.equal(localized.context.document.documentElement.lang, 'fr')
  assert.equal(localized.view.lang, 'fr')
  assert.equal(localized.view.entries.Checkout, 'Commande')
  assert.ok(localized.fetches.includes('/api/translations?lang=fr'))
  localized.view.choose('de')
  assert.deepEqual(localized.writes.at(-1), ['osr-language-v1', 'de'])
  assert.deepEqual(localized.replaced, ['/de/collections/fine-silk-ribbons'])

  const englishLocalized = languageHarness({ pathname: '/collections/fine-silk-ribbons', saved: 'fr' })
  await englishLocalized.mount()
  assert.equal(englishLocalized.context.document.documentElement.lang, 'en-GB')
  englishLocalized.view.choose('de')
  assert.deepEqual(englishLocalized.replaced, ['/de/collections/fine-silk-ribbons'])

  const home = languageHarness({ pathname: '/', saved: 'fr' })
  await home.mount()
  assert.equal(home.context.document.documentElement.lang, 'en-GB')
  home.view.choose('de')
  assert.deepEqual(home.replaced, ['/de'])
  // Switching back to English via a localized layout updates localStorage to 'en';
  // the root provider must not retain the stale 'de' choice when returning to '/'.
  home.context.localStorage.setItem('osr-language-v1', 'en')
  await home.mount()
  assert.equal(home.view.lang, 'en')
  assert.deepEqual(Object.keys(home.view.entries), [])
})

test('checkout loads and switches translations in place without redirecting away', async () => {
  const checkout = languageHarness({
    pathname: '/checkout',
    entriesByLang: { de: { Checkout: 'Kasse', 'Place Order · {amount}': 'Zahlungspflichtig bestellen · {amount}' }, fr: { Checkout: 'Commande' } },
  })
  await checkout.mount()
  assert.equal(checkout.view.lang, 'en')
  assert.deepEqual(Object.keys(checkout.view.entries), [])
  await checkout.chooseAndReload('de')
  assert.deepEqual(checkout.writes.at(-1), ['osr-language-v1', 'de'])
  assert.ok(checkout.fetches.includes('/api/translations?lang=de'))
  assert.deepEqual(checkout.replaced, [])
  assert.equal(checkout.view.lang, 'de')
  assert.equal(checkout.view.entries.Checkout, 'Kasse')
  assert.equal(checkout.context.document.documentElement.lang, 'en-GB')

  await checkout.chooseAndReload('fr')
  assert.deepEqual(checkout.writes.at(-1), ['osr-language-v1', 'fr'])
  assert.deepEqual(checkout.replaced, [])
  assert.equal(checkout.view.lang, 'fr')
  assert.equal(checkout.view.entries.Checkout, 'Commande')

  const saved = languageHarness({ pathname: '/checkout', saved: 'de', entriesByLang: { de: { Checkout: 'Kasse' } } })
  await saved.mount()
  assert.equal(saved.view.lang, 'de')
  assert.equal(saved.view.entries.Checkout, 'Kasse')
  assert.deepEqual(saved.replaced, [])
})

test('product detail pages apply saved and chosen translations in place without leaving the route', async () => {
  const productPath = '/collections/fine-silk-ribbons/pearl-white-hand-frayed-silk-ribbon'
  const product = languageHarness({
    pathname: productPath,
    saved: 'de',
    entriesByLang: {
      de: { 'Product not found': 'Produkt nicht gefunden', 'description:p1': 'Beschreibung' },
      fr: { 'Product not found': 'Produit introuvable', 'description:p1': 'Description' },
    },
  })
  await product.mount()
  assert.ok(product.fetches.includes('/api/translations?lang=de'))
  assert.deepEqual(product.replaced, [])
  assert.equal(product.view.lang, 'de')
  assert.equal(product.view.entries['Product not found'], 'Produkt nicht gefunden')
  assert.equal(product.view.entries['description:p1'], 'Beschreibung')
  assert.equal(product.context.document.documentElement.lang, 'en-GB')

  await product.chooseAndReload('fr')
  assert.ok(product.fetches.includes('/api/translations?lang=fr'))
  assert.deepEqual(product.replaced, [])
  assert.deepEqual(product.writes.at(-1), ['osr-language-v1', 'fr'])
  assert.equal(product.view.lang, 'fr')
  assert.equal(product.view.entries['Product not found'], 'Produit introuvable')
  assert.equal(product.view.entries['description:p1'], 'Description')

  const studioProduct = languageHarness({
    pathname: '/collections/studio-tools/adjustable-beechwood-embroidery-hoop',
    saved: 'de',
    entriesByLang: { de: { 'Product not found': 'Produkt nicht gefunden' } },
  })
  await studioProduct.mount()
  assert.equal(studioProduct.view.lang, 'de')
  assert.equal(studioProduct.view.entries['Product not found'], 'Produkt nicht gefunden')
  assert.deepEqual(studioProduct.replaced, [])
})

test('localized homepage Studio Tools links keep the active locale', () => {
  const home = read('app/HomeClient.jsx')
  assert.match(home, /<Link className="osr-textlink" href=\{localPath\('\/collections\/studio-tools', lang\)\}>/)
  assert.match(home, /<Link className="osr-tools-cross" href=\{localPath\('\/collections\/fine-silk-ribbons', lang\)\}>/)
  assert.doesNotMatch(home, /href="\/collections\/fine-silk-ribbons"/)
  assert.doesNotMatch(home, /href="\/collections\/studio-tools"/)
})

test('scroll lock measures the scrollbar gap before setting body overflow hidden', () => {
  let effect
  let overflowValue = 'clip'
  let measuredWhileHidden = null
  const events = []
  const bodyStyle = { paddingRight: '0px' }
  Object.defineProperty(bodyStyle, 'overflow', {
    get: () => overflowValue,
    set: value => { events.push('overflow:' + value); overflowValue = value },
  })
  const document = { body: { style: bodyStyle } }
  Object.defineProperty(document, 'documentElement', {
    get() {
      events.push('documentElement')
      return {
        get clientWidth() {
          measuredWhileHidden = overflowValue === 'hidden'
          events.push('clientWidth')
          return overflowValue === 'hidden' ? 1000 : 985
        },
      }
    },
  })
  const context = vm.createContext({
    window: { innerWidth: 1000, getComputedStyle: () => ({ paddingRight: '10px' }) },
    document,
    useEffect: callback => { effect = callback },
  })
  vm.runInContext(read('lib/use-body-scroll-lock.js').replace(/^import .*$/gm, '').replace('export function', 'function'), context)
  context.useBodyScrollLock(true)
  const cleanup = effect()
  assert.equal(measuredWhileHidden, false, 'gap must be measured before overflow is hidden')
  assert.ok(events.indexOf('clientWidth') < events.indexOf('overflow:hidden'))
  assert.equal(bodyStyle.overflow, 'hidden')
  assert.equal(bodyStyle.paddingRight, '25px')
  cleanup()
  assert.equal(bodyStyle.overflow, 'clip')
  assert.equal(bodyStyle.paddingRight, '0px')
})

test('navbar search error strings exist in every locale catalog entry', () => {
  const navbar = read('components/Navbar.jsx')
  assert.match(navbar, /setSearchError\('Some search sources are unavailable right now\. Please try again\.'\)/)
  assert.match(navbar, /setSearchError\('Search is unavailable right now\. Please try again\.'\)/)
  assert.match(navbar, /<p><T>\{searchError\}<\/T><\/p>/)
  const { catalog } = require('../lib/translation-catalog.js')
  const { targets, validTranslation } = require('../lib/languages.js')
  for (const source of [
    'Some search sources are unavailable right now. Please try again.',
    'Search is unavailable right now. Please try again.',
  ]) {
    const rows = catalog.filter(row => row[1] === source)
    assert.equal(rows.length, 1, source)
    const values = rows[0].slice(2)
    assert.equal(values.length, targets.length, source)
    for (const value of values) {
      assert.ok(validTranslation(source, value), source)
      assert.notEqual(value, source, source)
    }
  }
})

function extractFunction(source, name) {
  const start = source.indexOf(`function ${name}`)
  assert.ok(start >= 0, `missing ${name}`)
  const end = source.indexOf('\n}', start) + 2
  return new Function(source.slice(start, end) + `\nreturn ${name}`)()
}

function extractArrow(source, marker) {
  const start = source.indexOf(marker)
  assert.ok(start >= 0, `missing ${marker}`)
  const braceStart = source.indexOf('{', start)
  let depth = 0
  for (let index = braceStart; index < source.length; index++) {
    if (source[index] === '{') depth++
    else if (source[index] === '}') {
      depth--
      if (depth === 0) return source.slice(start, index + 1)
    }
  }
  throw new Error(`unclosed ${marker}`)
}

test('track order distinguishes not found, rate limited, unavailable and invalid responses', async () => {
  const source = read('app/track-order/page.jsx')
  const trackingErrorMessage = extractFunction(source, 'trackingErrorMessage')
  assert.match(trackingErrorMessage(404), /^Order not found\./)
  assert.match(trackingErrorMessage(429), /Too many tracking requests/)
  assert.match(trackingErrorMessage(429), /wait/i)
  assert.match(trackingErrorMessage(429), /try again/i)
  assert.doesNotMatch(trackingErrorMessage(429), /Order not found/)
  for (const status of [500, 502, 503]) {
    assert.match(trackingErrorMessage(status), /unavailable/i)
    assert.doesNotMatch(trackingErrorMessage(status), /Order not found/)
  }
  assert.doesNotMatch(trackingErrorMessage(400), /Order not found/)

  const handleSource = extractArrow(source, 'const handleTrack = async (e) => {')
  const makeHandler = () => new Function(
    'orderNum', 'email', 'setLoading', 'setError', 'setResult', 'fetch', 'trackingErrorMessage',
    handleSource + '\nreturn handleTrack',
  )
  async function submit(status, payload = {}, throws = false) {
    const calls = { loading: [], errors: [], result: null }
    const fetchStub = async () => {
      if (throws) throw new Error('offline')
      return { ok: status >= 200 && status < 300, status, json: async () => payload }
    }
    const handleTrack = makeHandler()(
      'OSR-2026-0001', 'buyer@example.test',
      value => calls.loading.push(value), value => calls.errors.push(value), value => { calls.result = value },
      fetchStub, trackingErrorMessage,
    )
    await handleTrack({ preventDefault() {} })
    return calls
  }

  const notFound = await submit(404, { error: 'Order not found' })
  assert.match(notFound.errors.at(-1), /Order not found/)
  assert.equal(notFound.result, null)
  assert.equal(notFound.loading.at(-1), false)

  const limited = await submit(429, { error: 'Too many tracking requests' })
  assert.match(limited.errors.at(-1), /Too many tracking requests/)
  assert.match(limited.errors.at(-1), /wait/i)
  assert.doesNotMatch(limited.errors.at(-1), /Order not found/)
  assert.equal(limited.result, null)
  assert.equal(limited.loading.at(-1), false)

  const unavailable = await submit(503, { error: 'Tracking service unavailable' })
  assert.match(unavailable.errors.at(-1), /unavailable/i)
  assert.doesNotMatch(unavailable.errors.at(-1), /Order not found/)
  assert.equal(unavailable.result, null)
  assert.equal(unavailable.loading.at(-1), false)

  const invalid = await submit(400, { error: 'Order number and email are required' })
  assert.doesNotMatch(invalid.errors.at(-1), /Order not found/)
  assert.equal(invalid.loading.at(-1), false)

  const offline = await submit(0, {}, true)
  assert.match(offline.errors.at(-1), /Unable to fetch tracking information/)
  assert.equal(offline.result, null)
  assert.equal(offline.loading.at(-1), false)

  const payload = { orderNumber: 'OSR-2026-0001', status: 'paid', events: [] }
  const success = await submit(200, payload)
  assert.deepEqual(success.result, payload)
  assert.deepEqual(success.errors, [''])
  assert.equal(success.loading.at(-1), false)
})

test('track order hides delivery estimates for closed orders and keeps them for active orders', () => {
  const source = read('app/track-order/page.jsx')
  const trackEstimate = extractFunction(source, 'trackEstimate')
  assert.equal(trackEstimate({ status: 'refunded', estimatedDelivery: '7–15 days' }), null)
  assert.equal(trackEstimate({ status: 'cancelled', estimatedDelivery: 'Delivered' }), null)
  assert.equal(trackEstimate({ status: 'paid', estimatedDelivery: '7–15 days' }), '7–15 days')
  assert.equal(trackEstimate({ status: 'Delivered', estimatedDelivery: 'Delivered' }), 'Delivered')
  assert.equal(trackEstimate({ status: 'pending', estimatedDelivery: 'To be confirmed' }), 'Estimated delivery to be confirmed')
  assert.match(source, /const estimate = trackEstimate\(d\)/)
  assert.match(source, /\{estimate && \(\s*<p style=\{\{ fontSize: 11, color: 'var\(--(?:taupe|osr-muted)\)' \}\}>\s*\{estimate === 'Estimated delivery to be confirmed'/)
  assert.doesNotMatch(source, /hasEstimate/)
})

test('product page tolerates missing or malformed option-family settings', async () => {
  const page = read('app/collections/[slug]/[productSlug]/page.jsx')
  assert.match(page, /family\?\.colours\?\.\[product\.id\]/)
  assert.match(page, /family\?\.sizes\?\.\[product\.id\]/)
  assert.match(page, /spoolFamily\?\.sizes\?\.\[product\.id\]/)
  const start = page.indexOf('  const familyRequest =')
  const end = page.indexOf('  const fabricProduct =', start)
  assert.ok(start >= 0 && end > start, 'product page family block shape changed')
  const block = page.slice(start, end)
  const run = env => new Function(...Object.keys(env),
    `return (async () => {\n${block}\nreturn { colours, spoolSizes };\n})();`,
  )(...Object.values(env))
  const base = {
    slug: 'fine-silk-ribbons',
    FINE_SILK_COLLECTION: 'fine-silk-ribbons',
    WOOD_SPOOL_SPLIT: { collection: 'studio-tools' },
    FABRIC_COLLECTION: 'silk-fabric',
    getCachedFineSilkFamily: async () => null,
    getCachedWoodSpoolFamily: async () => null,
    getCachedFineSilkChoices: async () => ['fine-choice'],
    getCachedWoodSpoolChoices: async () => ['spool-choice'],
    getProductSkus: async () => [],
    product: { id: 'p1', collection: 'fine-silk-ribbons' },
    getSettings: async () => null,
    getRelatedProducts: async () => [],
    getPublicFabricTypes: async () => [],
  }
  for (const family of [{}, { colours: null }, { colours: {} }, 'broken', null, undefined]) {
    const result = await run({ ...base, getCachedFineSilkFamily: async () => family })
    assert.deepEqual(result.colours, [])
  }
  for (const spoolFamily of [{}, { sizes: null }, { sizes: {} }, 'broken', null, undefined]) {
    const result = await run({
      ...base,
      slug: 'studio-tools',
      product: { id: 'p1', collection: 'studio-tools' },
      getCachedWoodSpoolFamily: async () => spoolFamily,
    })
    assert.deepEqual(result.spoolSizes, [])
  }
  const valid = await run({ ...base, getCachedFineSilkFamily: async () => ({ colours: { p1: 'Pearl White' } }) })
  assert.deepEqual(valid.colours, ['fine-choice'])
  const validSpool = await run({
    ...base,
    slug: 'studio-tools',
    product: { id: 'p1', collection: 'studio-tools' },
    getCachedWoodSpoolFamily: async () => ({ sizes: { p1: 'Large' } }),
  })
  assert.deepEqual(validSpool.spoolSizes, ['spool-choice'])
})
