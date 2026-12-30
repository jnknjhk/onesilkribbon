const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')

function languageHarness({
  pathname,
  params = {},
  saved = null,
  entriesByLang = {},
  navigatorLanguages = ['en-GB'],
  bodyLang = '',
}) {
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
  const depHistory = []
  const cleanups = []
  let stateIndex = 0
  let effectIndex = 0
  let pendingEffects = []
  const context = vm.createContext({
    useEffect(callback, deps) {
      const index = effectIndex++
      const previous = depHistory[index]
      const changed = !deps || !previous ||
        deps.length !== previous.length ||
        deps.some((value, position) => !Object.is(value, previous[position]))
      if (changed) pendingEffects.push({ index, callback, deps: deps ? Array.from(deps) : null })
    },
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
    document: { documentElement: { lang: 'en-GB' }, body: { lang: bodyLang } },
    window: { location: { search: '', hash: '' } },
    indexedPaths: localePaths.indexedPaths,
    targets: languages.targets,
    languages: languages.languages,
    detectLanguage: languages.detectLanguage,
    localPath: localePaths.localPath,
    languageTag: localePaths.languageTag,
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
    effectIndex = 0
    pendingEffects = []
    return LanguageProvider({ children: null })
  }
  function commit() {
    const effects = pendingEffects
    pendingEffects = []
    for (const { index, callback, deps } of effects) {
      if (typeof cleanups[index] === 'function') cleanups[index]()
      depHistory[index] = deps
      cleanups[index] = callback()
    }
  }
  async function mount() {
    view = render()
    commit()
    await flush()
    view = render()
    commit()
    await flush()
    return view
  }
  async function chooseAndReload(code) {
    view.choose(code)
    view = render()
    commit()
    await flush()
    view = render()
    commit()
    await flush()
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

test('English base URLs keep html lang en-GB after saved translations load, localized routes expose their language', async () => {
  const entries = { fr: { Checkout: 'Commande' }, de: { Checkout: 'Kasse' }, zh: { Checkout: '结账' } }
  for (const pathname of ['/', '/collections/fine-silk-ribbons']) {
    const page = languageHarness({ pathname, saved: 'fr', entriesByLang: entries })
    await page.mount()
    assert.ok(page.fetches.includes('/api/translations?lang=fr'), pathname)
    assert.equal(page.view.lang, 'fr', pathname)
    assert.equal(page.view.entries.Checkout, 'Commande', pathname)
    assert.equal(page.context.document.documentElement.lang, 'en-GB', pathname)
    assert.equal(page.context.document.body.lang, 'fr', pathname)
    assert.deepEqual(page.replaced, [], pathname)
  }

  const englishCollection = languageHarness({ pathname: '/collections/fine-silk-ribbons', saved: 'fr', entriesByLang: entries })
  await englishCollection.mount()
  englishCollection.view.choose('de')
  assert.deepEqual(englishCollection.replaced, ['/de/collections/fine-silk-ribbons'])

  const home = languageHarness({ pathname: '/', saved: 'fr', entriesByLang: entries })
  await home.mount()
  home.view.choose('de')
  assert.deepEqual(home.replaced, ['/de'])

  const localizedHome = languageHarness({ pathname: '/fr', params: { lang: 'fr' }, entriesByLang: entries })
  await localizedHome.mount()
  assert.equal(localizedHome.context.document.documentElement.lang, 'fr')
  assert.equal(localizedHome.context.document.body.lang, 'fr')
  assert.equal(localizedHome.view.lang, 'fr')
  assert.equal(localizedHome.view.entries.Checkout, 'Commande')
  assert.deepEqual(localizedHome.writes.at(-1), ['osr-language-v1', 'fr'])
  localizedHome.view.choose('de')
  assert.deepEqual(localizedHome.replaced, ['/de'])

  const localizedCollection = languageHarness({
    pathname: '/fr/collections/fine-silk-ribbons',
    params: { lang: 'fr' },
    entriesByLang: entries,
  })
  await localizedCollection.mount()
  assert.equal(localizedCollection.context.document.documentElement.lang, 'fr')
  assert.equal(localizedCollection.context.document.body.lang, 'fr')
  localizedCollection.view.choose('de')
  assert.deepEqual(localizedCollection.replaced, ['/de/collections/fine-silk-ribbons'])

  const localizedChinese = languageHarness({ pathname: '/zh', params: { lang: 'zh' }, entriesByLang: entries })
  await localizedChinese.mount()
  assert.equal(localizedChinese.context.document.documentElement.lang, 'zh-Hans')
  assert.equal(localizedChinese.context.document.body.lang, 'zh-Hans')
  assert.equal(localizedChinese.view.entries.Checkout, '结账')
})

test('client-translated checkout and product pages expose content lang while html stays en-GB', async () => {
  const checkout = languageHarness({
    pathname: '/checkout',
    saved: 'de',
    entriesByLang: { de: { Checkout: 'Kasse' }, fr: { Checkout: 'Commande' } },
  })
  await checkout.mount()
  assert.equal(checkout.view.lang, 'de')
  assert.equal(checkout.view.entries.Checkout, 'Kasse')
  assert.equal(checkout.context.document.documentElement.lang, 'en-GB')
  assert.equal(checkout.context.document.body.lang, 'de')
  assert.deepEqual(checkout.replaced, [])

  await checkout.chooseAndReload('fr')
  assert.equal(checkout.view.lang, 'fr')
  assert.equal(checkout.context.document.documentElement.lang, 'en-GB')
  assert.equal(checkout.context.document.body.lang, 'fr')
  assert.deepEqual(checkout.replaced, [])

  await checkout.chooseAndReload('en')
  assert.equal(checkout.view.lang, 'en')
  assert.deepEqual(Object.keys(checkout.view.entries), [])
  assert.equal(checkout.context.document.documentElement.lang, 'en-GB')
  assert.equal(checkout.context.document.body.lang, 'en-GB')
  assert.deepEqual(checkout.replaced, [])

  const chosenCheckout = languageHarness({
    pathname: '/checkout',
    entriesByLang: { de: { Checkout: 'Kasse' } },
  })
  await chosenCheckout.mount()
  assert.equal(chosenCheckout.view.lang, 'en')
  assert.equal(chosenCheckout.context.document.body.lang, 'en-GB')
  await chosenCheckout.chooseAndReload('de')
  assert.equal(chosenCheckout.view.lang, 'de')
  assert.equal(chosenCheckout.view.entries.Checkout, 'Kasse')
  assert.equal(chosenCheckout.context.document.documentElement.lang, 'en-GB')
  assert.equal(chosenCheckout.context.document.body.lang, 'de')
  assert.deepEqual(chosenCheckout.replaced, [])

  const productPath = '/collections/fine-silk-ribbons/pearl-white-hand-frayed-silk-ribbon'
  const product = languageHarness({
    pathname: productPath,
    saved: 'de',
    entriesByLang: {
      de: { 'Product not found': 'Produkt nicht gefunden' },
      fr: { 'Product not found': 'Produit introuvable' },
    },
  })
  await product.mount()
  assert.equal(product.view.lang, 'de')
  assert.equal(product.view.entries['Product not found'], 'Produkt nicht gefunden')
  assert.equal(product.context.document.documentElement.lang, 'en-GB')
  assert.equal(product.context.document.body.lang, 'de')
  assert.deepEqual(product.replaced, [])

  await product.chooseAndReload('fr')
  assert.equal(product.view.lang, 'fr')
  assert.equal(product.view.entries['Product not found'], 'Produit introuvable')
  assert.equal(product.context.document.documentElement.lang, 'en-GB')
  assert.equal(product.context.document.body.lang, 'fr')
  assert.deepEqual(product.replaced, [])

  const studioProduct = languageHarness({
    pathname: '/collections/studio-tools/adjustable-beechwood-embroidery-hoop',
    saved: 'de',
    entriesByLang: { de: { 'Product not found': 'Produkt nicht gefunden' } },
  })
  await studioProduct.mount()
  assert.equal(studioProduct.view.lang, 'de')
  assert.equal(studioProduct.context.document.documentElement.lang, 'en-GB')
  assert.equal(studioProduct.context.document.body.lang, 'de')
  assert.deepEqual(studioProduct.replaced, [])
})

test('static English pages restore en-GB and admin keeps its document language', async () => {
  for (const pathname of ['/privacy', '/terms']) {
    const page = languageHarness({ pathname, saved: 'fr', bodyLang: 'de' })
    await page.mount()
    assert.equal(page.context.document.documentElement.lang, 'en-GB', pathname)
    assert.equal(page.context.document.body.lang, 'en-GB', pathname)
    assert.equal(page.view.lang, 'en', pathname)
    assert.deepEqual(Object.keys(page.view.entries), [], pathname)
    assert.deepEqual(page.fetches, [], pathname)
    assert.deepEqual(page.replaced, [], pathname)
    page.context.window.location.search = '?from=privacy'
    page.context.window.location.hash = '#section'
    page.view.choose('de')
    assert.deepEqual(page.replaced, ['/de'], pathname)
    assert.deepEqual(page.writes, [], pathname)
    assert.equal(page.context.document.documentElement.lang, 'en-GB', pathname)
    assert.equal(page.context.document.body.lang, 'en-GB', pathname)
  }

  for (const pathname of ['/about', '/faq']) {
    const page = languageHarness({
      pathname,
      saved: 'de',
      entriesByLang: { de: { Help: 'Hilfe', 'About the studio': 'Über das Atelier' } },
    })
    await page.mount()
    assert.equal(page.view.lang, 'de', pathname)
    assert.equal(page.context.document.documentElement.lang, 'en-GB', pathname)
    assert.equal(page.context.document.body.lang, 'de', pathname)
    assert.deepEqual(page.replaced, [], pathname)
  }

  const admin = languageHarness({ pathname: '/admin/orders', saved: 'fr', bodyLang: '' })
  await admin.mount()
  assert.equal(admin.context.document.documentElement.lang, 'zh-Hans')
  assert.equal(admin.view.lang, 'zh')
  assert.deepEqual(admin.fetches, [])
  assert.deepEqual(admin.replaced, [])
  assert.deepEqual(admin.writes, [])
  assert.equal(admin.context.document.body.lang, '')
})


test('collection listing pages translate in place while keeping html lang en-GB', async () => {
  for (const pathname of ['/collections/patterned-ribbons']) {
    const page = languageHarness({
      pathname,
      saved: 'de',
      entriesByLang: { de: { Checkout: 'Kasse' }, fr: { Checkout: 'Commande' } },
    })
    await page.mount()
    assert.equal(page.view.lang, 'de', pathname)
    assert.equal(page.view.entries.Checkout, 'Kasse', pathname)
    assert.equal(page.context.document.documentElement.lang, 'en-GB', pathname)
    assert.equal(page.context.document.body.lang, 'de', pathname)
    await page.chooseAndReload('fr')
    assert.equal(page.view.lang, 'fr', pathname)
    assert.equal(page.context.document.documentElement.lang, 'en-GB', pathname)
    assert.equal(page.context.document.body.lang, 'fr', pathname)
    assert.deepEqual(page.replaced, [], pathname)
  }

  // Indexed multilingual routes redirect to /[lang]/... on language switch
  for (const [pathname, target] of [
    ['/collections/studio-tools', '/fr/collections/studio-tools'],
    ['/collections', '/fr/collections'],
    ['/about', '/fr/about'],
    ['/faq', '/fr/faq'],
  ]) {
    const page = languageHarness({
      pathname,
      saved: 'de',
      entriesByLang: { de: { Checkout: 'Kasse' }, fr: { Checkout: 'Commande' } },
    })
    await page.mount()
    await page.chooseAndReload('fr')
    assert.deepEqual(page.replaced, [target], pathname)
  }
})
