const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { loadPaymentModule } = require('./helpers/load-payment-module.cjs')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')

const { targets, translate } = require('../lib/languages.js')
const { catalog } = require('../lib/translation-catalog.js')
const nav = require('../lib/storefront-nav.js')
const { COLLECTIONS } = require('../lib/collections.js')
const { chromeEntries, chromeSourceStrings, CHROME_EXTRA_SOURCES, CHROME_GROUPS } = require('../lib/chrome-translations.js')

const defaultsFor = lang => Object.fromEntries(catalog.map(([, source, ...values]) => [source, values[targets.indexOf(lang)]]))
const zhCatalog = defaultsFor('zh')
const zhChrome = chromeEntries(zhCatalog)

function extractLiterals(file) {
  const source = read(file)
  const found = new Set()
  const clean = value => value
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\\(['"\\])/g, '$1')
  for (const match of source.matchAll(/<T(?:\s+[^>]*)?>\s*([^<{]+?)\s*<\/T>/g)) {
    found.add(clean(match[1]))
  }
  for (const match of source.matchAll(/\bt\(\s*'((?:[^'\\]|\\.)*)'/g)) {
    found.add(clean(match[1]))
  }
  for (const match of source.matchAll(/\bt\(\s*"((?:[^"\\]|\\.)*)"/g)) {
    found.add(clean(match[1]))
  }
  return found
}

test('chrome translation keys cover the literal strings used by Navbar, Footer, Market, Language and nav data', () => {
  const sources = chromeSourceStrings()
  for (const [group, source] of catalog) {
    if (CHROME_GROUPS.includes(group)) assert.ok(sources.has(source), `missing chrome group key: ${source}`)
  }
  const componentFiles = ['components/Navbar.jsx', 'components/Footer.jsx', 'components/Market.jsx', 'components/Language.jsx']
  for (const file of componentFiles) {
    const literals = extractLiterals(file)
    assert.ok(literals.size > 0, file)
    for (const literal of literals) {
      assert.ok(sources.has(literal), `${file} literal missing from chrome keys: ${literal}`)
      assert.ok(Object.hasOwn(zhCatalog, literal), `${file} literal missing from catalog: ${literal}`)
    }
  }

  for (const fabricAvailable of [false, true]) {
    for (const group of nav.shopGroupsFor(fabricAvailable)) {
      for (const value of [group.label, group.note]) assert.ok(sources.has(value), value)
      for (const link of group.links) {
        for (const value of [link.label, link.note]) assert.ok(sources.has(value), value)
      }
    }
    for (const link of nav.footerShopLinksFor(fabricAvailable)) assert.ok(sources.has(link.label), link.label)
  }
  for (const house of nav.RIBBON_HOUSES) {
    for (const value of [house.label, house.note, house.blurb]) assert.ok(sources.has(value), value)
  }
  assert.equal(COLLECTIONS.length > 0, true)

  const required = [
    'Shop', 'About', 'Bespoke', 'Journal', 'Studio', 'Support', 'Our Story', 'Bespoke & Wholesale',
    'Choosing Silk Ribbon', 'Shipping & Returns', 'Track Your Order', 'Silk Care Guide', 'Contact Us', 'FAQ',
    'Privacy Policy', 'Terms', 'Cookies', 'Cookie settings', 'All', 'View the collection',
    'Main navigation', 'Mobile navigation', 'Shop menu', 'Close menu', 'Open menu', 'Close search',
    'Search', 'Search products', 'Search products…', 'Searching…', 'Basket', 'My account', 'Sign in',
    'Home', 'The Ribbon House', 'Pearl White · hand-torn crepe satin', 'Retry search',
    'Some results could not be loaded.', 'No products found for "{query}"',
    'Language', 'Translations unavailable. Showing English.', 'Retry',
    "'Silk ribbons and carefully chosen materials, made to last.'",
    '© {year} One Silk Ribbon. All rights reserved. · VAT Registered',
    'Language / Delivery / Currency', 'Delivery country and currency: {value}',
    'Delivery & currency', 'Deliver to', 'Display currency', 'Local currency', 'Close region settings',
    'Apply preferences', 'Please choose another destination.', '£1 ≈ {rate}.',
    'Local rate unavailable. Showing GBP.',
    'Currency options are unavailable. You can still shop in GBP and select a destination at checkout.',
    'Converted prices are estimates. You’ll pay in British pounds (GBP) at checkout.',
    ...CHROME_EXTRA_SOURCES,
  ]
  for (const source of required) {
    assert.ok(sources.has(source), `missing required chrome key: ${source}`)
    assert.ok(Object.hasOwn(zhChrome, source), `missing zh chrome translation: ${source}`)
    assert.notEqual(zhChrome[source], source, `zh chrome translation is still English: ${source}`)
    assert.equal(translate(zhChrome, source), zhChrome[source])
  }
})

test('chrome entries keep chrome defaults and admin overrides without leaking descriptions or page copy', () => {
  const allZh = {
    ...zhCatalog,
    Shop: '管理员商店',
    'description:p1': '产品描述',
    'name:p1': '商品名称',
    'The quiet theatre of silk.': '自定义首页文案',
  }
  const chrome = chromeEntries(allZh)
  assert.equal(chrome.Shop, '管理员商店')
  assert.equal(chrome.About, zhCatalog.About)
  assert.equal(chrome['The Ribbon House'], zhCatalog['The Ribbon House'])
  assert.equal(chrome['description:p1'], undefined)
  assert.equal(chrome['name:p1'], undefined)
  assert.equal(chrome['The quiet theatre of silk.'], undefined)
  assert.equal(chrome['Add to Basket'], undefined)
  assert.ok(Object.keys(chrome).length > 100)
  assert.ok(Object.keys(chrome).length < Object.keys(zhCatalog).length)
})

function providerHarness({
  pathname,
  params = {},
  saved = null,
  initialLang = '',
  initialEntries = null,
  entriesByLang = {},
  navigatorLanguages = ['en-GB'],
  fetchFails = false,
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
  let currentPathname = pathname
  let currentParams = params
  let failing = fetchFails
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
    usePathname: () => currentPathname,
    useRouter: () => ({ replace: url => replaced.push(url) }),
    useParams: () => currentParams,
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
      if (failing) throw new Error('offline')
      const code = new URL(url, 'https://onesilkribbon.test').searchParams.get('lang')
      return { ok: true, json: async () => entriesByLang[code] || {} }
    },
    setTimeout, clearTimeout,
  })
  const LanguageProvider = vm.runInContext(body + '\nLanguageProvider', context)
  const flush = async () => {
    await new Promise(resolve => setTimeout(resolve, 0))
    await new Promise(resolve => setTimeout(resolve, 0))
  }
  let view
  let firstView
  function render() {
    stateIndex = 0
    effectIndex = 0
    pendingEffects = []
    return LanguageProvider({ children: null, initialLang, initialEntries })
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
    firstView = view
    commit()
    await flush()
    view = render()
    commit()
    await flush()
    return view
  }
  async function navigate(nextPathname, nextParams) {
    currentPathname = nextPathname
    currentParams = nextParams
    view = render()
    commit()
    await flush()
    view = render()
    commit()
    await flush()
    return view
  }
  async function choose(code) {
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
    get firstView() { return firstView },
    context,
    writes,
    replaced,
    fetches,
    mount,
    navigate,
    choose,
    setFailing(value) { failing = value },
  }
}

test('root layout reads the locale header and passes server chrome entries only for localized routes', async () => {
  const layout = read('app/layout.jsx')
  assert.match(layout, /export default async function RootLayout/)
  assert.match(layout, /const requestHeaders = await headers\(\)/)
  assert.match(layout, /targets\.includes\(requested\)/)
  assert.match(layout, /<LanguageProvider initialLang=\{lang\} initialEntries=\{entries\}>/)
  assert.match(layout, /<StoreDocument/)
  assert.match(layout, /__html: safeJsonLd\(organizationSchema\)/)
  assert.ok(layout.indexOf('<LanguageProvider') < layout.indexOf('<Analytics nonce={nonce} />'))
  assert.ok(layout.indexOf('<WelcomePopup') < layout.indexOf('<Analytics nonce={nonce} />'))
  assert.match(layout, /<script[\s\S]*type="application\/ld\+json"[\s\S]*nonce=\{nonce\}[\s\S]*safeJsonLd\(organizationSchema\)/)

  const fnStart = layout.indexOf('export default async function RootLayout')
  const signatureEnd = layout.indexOf(') {', fnStart)
  const brace = signatureEnd + 2
  const returnAt = layout.indexOf('\n  return (', brace)
  assert.ok(fnStart >= 0 && signatureEnd > fnStart && returnAt > brace, 'RootLayout shape changed')
  const prelude = layout.slice(brace + 1, returnAt)
  const makeRun = (headersImpl, chromeImpl) => new Function('headers', 'targets', 'localizedChromeEntries',
    `return async function run() {${prelude}\nreturn { lang, entries };\n}`)(headersImpl, targets, chromeImpl)
  const headerList = value => ({ get: name => name === 'x-osr-lang' ? value : null })

  let chromeCalls = []
  const localized = await makeRun(async () => headerList('zh'), async lang => {
    chromeCalls.push(lang)
    return zhChrome
  })()
  assert.deepEqual(chromeCalls, ['zh'])
  assert.equal(localized.lang, 'zh')
  assert.equal(localized.entries.Shop, zhChrome.Shop)

  const english = await makeRun(async () => new Headers(), async () => {
    chromeCalls.push('en')
    return zhChrome
  })()
  assert.deepEqual(chromeCalls, ['zh'])
  assert.deepEqual(english, { lang: '', entries: {} })

  const invalid = await makeRun(async () => headerList('xx'), async () => { throw new Error('must not load') })()
  assert.deepEqual(invalid, { lang: '', entries: {} })

  const missing = await makeRun(async () => ({}), async () => { throw new Error('must not load') })()
  assert.deepEqual(missing, { lang: '', entries: {} })

  const failed = await makeRun(async () => headerList('ja'), async () => { throw new Error('db down') })()
  assert.deepEqual(failed, { lang: 'ja', entries: {} })

  const nonObject = await makeRun(async () => headerList('de'), async () => null)()
  assert.deepEqual(nonObject, { lang: 'de', entries: {} })
})

test('LanguageProvider uses server entries on the first localized render without flashing English', async () => {
  const page = providerHarness({
    pathname: '/zh',
    params: { lang: 'zh' },
    initialLang: 'zh',
    initialEntries: zhChrome,
  })
  const settled = await page.mount()
  assert.equal(page.firstView.lang, 'zh')
  assert.equal(page.firstView.entries.Shop, zhChrome.Shop)
  assert.equal(page.firstView.entries.Language, zhChrome.Language)
  assert.equal(page.firstView.entries['The Ribbon House'], zhChrome['The Ribbon House'])
  assert.equal(page.firstView.entries['Delivery & currency'], zhChrome['Delivery & currency'])
  assert.ok(page.fetches.includes('/api/translations?lang=zh'), 'full entries are hydrated in the background after the translated SSR chrome')
  assert.equal(settled.lang, 'zh')
  assert.equal(settled.entries.Shop, zhChrome.Shop)
  assert.deepEqual(page.writes.at(-1), ['osr-language-v1', 'zh'])
  assert.equal(page.context.document.documentElement.lang, 'zh-Hans')
  assert.equal(page.context.document.body.lang, 'zh-Hans')
})

test('server chrome hydrates immediately and refetches when navigating to another localized route', async () => {
  const page = providerHarness({
    pathname: '/zh',
    params: { lang: 'zh' },
    initialLang: 'zh',
    initialEntries: zhChrome,
    entriesByLang: { de: { About: 'Über uns', Language: 'Sprache', Shop: 'Shop' } },
  })
  await page.mount()
  assert.deepEqual(page.fetches, ['/api/translations?lang=zh'])
  const settled = await page.navigate('/de', { lang: 'de' })
  assert.ok(page.fetches.includes('/api/translations?lang=de'))
  assert.equal(settled.lang, 'de')
  assert.equal(settled.entries.About, 'Über uns')
  assert.equal(settled.entries.Language, 'Sprache')
})

test('failed translation refresh keeps usable server chrome but still falls back to English when nothing is usable', async () => {
  const page = providerHarness({
    pathname: '/zh',
    params: { lang: 'zh' },
    initialLang: 'zh',
    initialEntries: zhChrome,
  })
  await page.mount()
  page.setFailing(true)
  const settled = await page.choose('zh')
  assert.ok(page.fetches.includes('/api/translations?lang=zh'))
  assert.equal(settled.lang, 'zh')
  assert.equal(settled.entries.Shop, zhChrome.Shop)
  assert.equal(settled.failed, undefined)

  const failed = providerHarness({
    pathname: '/fr',
    params: { lang: 'fr' },
    fetchFails: true,
  })
  const failedSettled = await failed.mount()
  assert.deepEqual(Object.keys(failed.firstView.entries), [])
  assert.deepEqual(failed.fetches, ['/api/translations?lang=fr'])
  assert.equal(failedSettled.lang, 'fr')
  assert.deepEqual(Object.keys(failedSettled.entries), [])
  assert.equal(failedSettled.failed, true)

  const emptyServer = providerHarness({
    pathname: '/es',
    params: { lang: 'es' },
    initialLang: 'es',
    initialEntries: {},
    entriesByLang: { es: { Language: 'Idioma' } },
  })
  await emptyServer.mount()
  assert.deepEqual(emptyServer.fetches, ['/api/translations?lang=es'])
  assert.equal(emptyServer.view.entries.Language, 'Idioma')
})

test('English routes ignore localized entries and keep client-side switching behavior', async () => {
  const page = providerHarness({
    pathname: '/collections/fine-silk-ribbons',
    saved: 'fr',
    entriesByLang: { fr: { Shop: 'Boutique' } },
  })
  const settled = await page.mount()
  assert.deepEqual(Object.keys(page.firstView.entries), [])
  assert.equal(page.firstView.lang, 'en')
  assert.deepEqual(page.fetches, ['/api/translations?lang=fr'])
  assert.equal(settled.lang, 'fr')
  assert.equal(settled.entries.Shop, 'Boutique')
  assert.equal(page.context.document.documentElement.lang, 'en-GB')
  assert.equal(page.context.document.body.lang, 'fr')

  const invalidLang = providerHarness({
    pathname: '/',
    initialLang: 'en',
    initialEntries: { Shop: '选购' },
  })
  await invalidLang.mount()
  assert.deepEqual(Object.keys(invalidLang.firstView.entries), [])
  assert.equal(invalidLang.firstView.lang, 'en')
})

test('LocalizedContent prefers supplied words and falls back to same-language context entries', () => {
  const source = read('components/Language.jsx')
  const start = source.indexOf('export function LocalizedContent')
  const end = source.indexOf('\nexport function LanguageProvider', start)
  assert.ok(start >= 0 && end > start, 'LocalizedContent source shape changed')
  const block = source.slice(start, end)
  assert.match(block, /<Context\.Provider value=\{\{ \.\.\.state, lang, entries \}\}>/)
  assert.match(block, /<div lang=\{languageTag\(lang\)\}>\{children\}<\/div>/)
  const expression = block.match(/const entries = ([^\n]+)/)?.[1]
  assert.ok(expression, 'LocalizedContent entries expression missing')
  const resolve = new Function('words', 'state', 'lang', `return ${expression}`)
  assert.deepEqual(resolve({ Shop: '页面翻译' }, { lang: 'zh', entries: { Shop: '导航翻译' } }, 'zh'), { Shop: '页面翻译' })
  assert.deepEqual(resolve({}, { lang: 'zh', entries: { Shop: '导航翻译' } }, 'zh'), { Shop: '导航翻译' })
  assert.deepEqual(resolve(null, { lang: 'zh', entries: { Shop: '导航翻译' } }, 'zh'), { Shop: '导航翻译' })
  assert.deepEqual(resolve(undefined, { lang: 'de', entries: { Shop: '导航翻译' } }, 'zh'), {})
})

test('localizedPage and layout chrome share one cached dictionary and publicEntries computation per request', async () => {
  let dictionaryCalls = 0
  let publicCalls = 0
  let notFoundCalls = 0
  const sampleEntries = {
    Shop: '选购',
    About: '关于我们',
    'The quiet theatre of silk.': '静赏真丝之美',
    'description:p1': '产品介绍',
    'name:p1': '商品名称',
  }
  const cache = fn => {
    const memo = new Map()
    return (...args) => {
      const key = JSON.stringify(args)
      if (!memo.has(key)) memo.set(key, fn(...args))
      return memo.get(key)
    }
  }
  const { indexedPaths } = require('../lib/locale-paths.js')
  const seo = loadPaymentModule('lib/localized-seo.js', {
    cache,
    notFound: () => { notFoundCalls++; const error = new Error('NEXT_NOT_FOUND'); error.digest = 'NEXT_NOT_FOUND'; throw error },
    targets,
    translate,
    dictionary: async lang => {
      dictionaryCalls++
      if (lang === 'de') throw new Error('database down')
      return { entries: sampleEntries }
    },
    publicEntries: async entries => {
      publicCalls++
      return Object.fromEntries(Object.entries(entries).filter(([key]) => !key.startsWith('description:')))
    },
    chromeEntries: require('../lib/chrome-translations.js').chromeEntries,
    alternateLinks: () => ({}),
    languageTag: code => code === 'zh' ? 'zh-Hans' : code,
    localPath: (pathnameValue, lang) => '/' + lang + (pathnameValue === '/' ? '' : pathnameValue),
    indexedPaths,
    pageMetadata: () => ({}),
  }, '({ localizedPage, localizedChromeEntries })')

  const page = await seo.localizedPage('zh', '/')
  assert.equal(dictionaryCalls, 1)
  assert.equal(publicCalls, 1)
  assert.equal(page.t('Shop'), '选购')
  assert.equal(page.words.Shop, '选购')
  assert.equal(page.words['The quiet theatre of silk.'], '静赏真丝之美')
  assert.equal(page.words['description:p1'], undefined)
  assert.equal(page.path, '/zh')
  assert.equal(page.tag, 'zh-Hans')

  const chrome = await seo.localizedChromeEntries('zh')
  assert.equal(dictionaryCalls, 1, 'layout chrome must reuse the cached dictionary')
  assert.equal(publicCalls, 1, 'layout chrome must reuse the cached publicEntries computation')
  assert.deepEqual(chrome, { Shop: '选购', About: '关于我们' })
  assert.equal(chrome['description:p1'], undefined)
  assert.equal(chrome['name:p1'], undefined)
  assert.equal(chrome['The quiet theatre of silk.'], undefined)

  assert.deepEqual(await seo.localizedChromeEntries('xx'), {})
  assert.equal(dictionaryCalls, 1)
  await assert.rejects(seo.localizedPage('xx', '/'), /NEXT_NOT_FOUND/)
  await assert.rejects(seo.localizedPage('zh', '/about'), /NEXT_NOT_FOUND/)
  assert.equal(notFoundCalls, 2)
  assert.equal(dictionaryCalls, 1)

  const originalError = console.error
  console.error = () => {}
  try {
    assert.deepEqual(await seo.localizedChromeEntries('de'), {})
    assert.equal(dictionaryCalls, 2)
    assert.deepEqual(await seo.localizedChromeEntries('de'), {})
    assert.equal(dictionaryCalls, 2)
  } finally {
    console.error = originalError
  }
})
