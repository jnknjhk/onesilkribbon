const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { loadPaymentModule } = require('./helpers/load-payment-module.cjs')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const compile = (source, bindings, result) => new Function(...Object.keys(bindings),
  source.replace(/^import .*$/gm, '').replace(/^export /gm, '') + `; return ${result}`,
)(...Object.values(bindings))

test('corrupted market settings degrade to base delivery rules instead of throwing', async () => {
  const markets = require('../lib/markets.js')
  const { readShippingSettings } = require('../lib/read-shipping-settings.js')
  const originalError = console.error
  const logs = []
  console.error = (...args) => logs.push(args.join(' '))
  try {
    for (const raw of ['{', 'null', '"broken"', '[]', '{"model":{"mode":"closed"}}']) {
      assert.deepEqual(markets.marketDocument({ [markets.marketKey]: raw }), { revision: null, model: markets.emptyMarkets })
    }
    assert.deepEqual(markets.marketDocument({}), { revision: null, model: markets.emptyMarkets })
    const db = { from: () => ({ select() { return this }, in: async () => ({ data: [
      { key: markets.marketKey, value: '{' }, { key: markets.fxKey, value: '{' }, { key: 'shipping_rate', value: '5.90' },
    ] }) }) }
    const result = await readShippingSettings(db, undefined, 'US', 'USD')
    assert.equal(result.settings.shipping_rate, '5.90')
    assert.equal(result.quote, null)
  } finally {
    console.error = originalError
  }
  assert.ok(logs.some(line => /Invalid market settings/.test(line)))
})

test('localPrice formats with the requested locale while keeping en-GB as the default', () => {
  const { localPrice } = require('../lib/markets.js')
  assert.match(localPrice('9.90', 'JPY', 200), /1,980$/)
  assert.match(localPrice('9.90', 'USD', 1.25), /12\.38$/)
  assert.match(localPrice('9.90', 'USD', 1.25, 'de'), /^12,38\s*USD$/)
  assert.match(localPrice('9.90', 'USD', 1.25, 'fr'), /^12,38\s*USD$/)
})

test('productTitle translates full-name catalog keys and overrides for non-auto-suffixed products', () => {
  const { productTitle } = require('../lib/languages.js')
  const name = '10mm Vintage Crinkle Silk Ribbon on Wooden Spool'
  assert.equal(productTitle({}, 'p1', name), name)
  assert.equal(productTitle({ [name]: '木轴复古褶皱丝带' }, 'p1', name), '木轴复古褶皱丝带')
  assert.equal(productTitle({ 'name:p1': '自定义名称' }, 'p1', name), '自定义名称')
  assert.equal(productTitle({ 'Ultra-Fine Mulberry Silk Ribbon': '超细桑蚕丝带', Black: '黑色' }, 'p1', 'Black Ultra-Fine Mulberry Silk Ribbon'), '超细桑蚕丝带 · 黑色')
})

test('journal dates use UTC and null journal text never becomes the word null', () => {
  const journal = require('../lib/journal-text.js')
  assert.equal(journal.formatJournalDate('2026-11-30T20:00:00.000Z'), 'November 2026')
  assert.equal(journal.formatJournalDate('2026-01-01T00:30:00.000Z'), 'January 2026')
  assert.equal(journal.formatJournalDate('not-a-date'), '')
  assert.equal(journal.formatJournalDate(''), '')
  assert.deepEqual(journal.journalInlineParts(null), [])
  assert.deepEqual(journal.journalTextBlocks(null), [])
  assert.deepEqual(journal.journalInlineParts(undefined), [])
  assert.deepEqual(journal.journalTextBlocks(undefined), [])
})

test('scroll lock compensates for the removed scrollbar and restores padding when the last lock closes', () => {
  let effect
  const bodyStyle = { overflow: 'clip', paddingRight: '0px' }
  const context = vm.createContext({
    window: { innerWidth: 1020, getComputedStyle: () => ({ paddingRight: '10px' }) },
    document: { body: { style: bodyStyle }, documentElement: { clientWidth: 1005 } },
    useEffect: callback => { effect = callback },
  })
  vm.runInContext(read('lib/use-body-scroll-lock.js').replace(/^import .*$/gm, '').replace('export function', 'function'), context)
  context.useBodyScrollLock(true)
  const first = effect()
  assert.equal(bodyStyle.overflow, 'hidden')
  assert.equal(bodyStyle.paddingRight, '25px')
  context.useBodyScrollLock(true)
  const second = effect()
  first()
  assert.equal(bodyStyle.overflow, 'hidden')
  assert.equal(bodyStyle.paddingRight, '25px')
  second()
  assert.equal(bodyStyle.overflow, 'clip')
  assert.equal(bodyStyle.paddingRight, '0px')
})

test('auth layout provides its own page title', async () => {
  const source = read('app/auth/layout.jsx').replace(/export default[\s\S]*/, '')
  const { metadata } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'))
  assert.equal(metadata.title, 'Signing In')
  assert.equal(metadata.robots.index, false)
})

test('cookie policy, banner and footer match GA4, expose consent settings and use the studio email', () => {
  const policy = read('app/cookies/page.jsx')
  assert.match(policy, /Google Analytics 4 \(GA4\)/)
  assert.match(policy, /G-D48ERTWL0R/)
  assert.match(policy, /_ga/)
  assert.match(policy, /policies\.google\.com\/privacy/)
  assert.match(policy, /Sentry/)
  assert.match(policy, /local storage/)
  assert.match(policy, /Cookie settings/)
  assert.match(policy, /song@onesilkribbon\.com/)
  assert.match(policy, /import Link from 'next\/link'/)
  assert.doesNotMatch(policy, /Vercel Analytics/)
  assert.doesNotMatch(policy, /hello@onesilkribbon\.com/)

  const banner = read('components/CookieBanner.jsx')
  assert.match(banner, /export const OPEN_CONSENT_EVENT/)
  assert.match(banner, /addEventListener\(OPEN_CONSENT_EVENT, openSettings\)/)

  const footer = read('components/Footer.jsx')
  assert.match(footer, /import \{ OPEN_CONSENT_EVENT \} from '\.\/CookieBanner'/)
  assert.match(footer, /OPEN_CONSENT_EVENT/)
  assert.match(footer, /<T>Cookie settings<\/T>/)
  assert.match(footer, /localPath\('\/', lang\)/)
  assert.match(footer, /localPath\(link\.href, lang\)/)
  assert.match(footer, /<T>&apos;Silk ribbons and carefully chosen materials, made to last\.&apos;<\/T>/)
})

test('navbar localizes the ribbon house tile and wraps menu notes for translation', () => {
  const navbar = read('components/Navbar.jsx')
  assert.match(navbar, /localPath\('\/collections\/hand-frayed-silk-ribbons', lang\)/)
  assert.doesNotMatch(navbar, /href="\/collections\/hand-frayed-silk-ribbons"/)
  assert.match(navbar, /<T>\{group\.label\}<\/T> <span><T>\{group\.note\}<\/T><\/span>/)
  assert.match(navbar, /<strong><T>\{link\.label\}<\/T><\/strong>\s*<small><T>\{link\.note\}<\/T><\/small>/)
  assert.match(navbar, /<T>\{group\.label\}<\/T>\s*<small><T>\{group\.note\}<\/T><\/small>/)
  assert.match(navbar, /<T>\{link\.label\}<\/T>\s*<small><T>\{link\.note\}<\/T><\/small>/)
  assert.match(navbar, /<T>Retry search<\/T>/)
  assert.match(navbar, /<T>Some results could not be loaded\.<\/T>/)
  assert.match(navbar, /t\('No products found for "\{query\}"'/)
})

function welcomeHarness({ pathname = '/', matches = false } = {}) {
  const source = read('components/WelcomePopup.jsx').split('\n  if (!show) return null')[0]
  const states = [], refs = [], effects = [], timers = new Map()
  let stateIndex = 0, refIndex = 0
  const Component = compile(source.replace('export default function', 'function') + '\nreturn { handleClose };\n}', {
    useState(initial) {
      const index = stateIndex++
      if (!(index in states)) states[index] = initial
      return [states[index], next => { states[index] = typeof next === 'function' ? next(states[index]) : next }]
    },
    useRef: value => { const index = refIndex++; return refs[index] ||= { current: value } },
    useCallback: fn => fn,
    useEffect: callback => effects.push(callback),
    usePathname: () => pathname,
    useSearchParams: () => new URLSearchParams(),
    useBodyScrollLock() {},
    targets: require('../lib/languages.js').targets,
    localStorage: { getItem: () => null, setItem() {} },
    sessionStorage: { getItem: () => null, setItem() {} },
    window: {
      location: { hash: '', pathname, search: '' },
      history: { replaceState() {} },
      matchMedia: () => ({ matches }),
      addEventListener() {},
      removeEventListener() {},
    },
    setTimeout: (callback, delay) => { const id = { delay }; timers.set(id, callback); return id },
    clearTimeout: id => timers.delete(id),
  }, 'WelcomePopup')
  Component()
  return { effects, states, timers }
}

test('welcome offer runs on localized homepages, still yields to phones, and remains translatable', () => {
  const localized = welcomeHarness({ pathname: '/zh' })
  localized.effects[1]()
  assert.equal(localized.timers.size, 1)
  const otherPage = welcomeHarness({ pathname: '/about' })
  otherPage.effects[1]()
  assert.equal(otherPage.timers.size, 0)
  const phone = welcomeHarness({ pathname: '/zh', matches: true })
  phone.effects[1]()
  assert.equal(phone.timers.size, 0)

  const source = read('components/WelcomePopup.jsx')
  assert.match(source, /window\.matchMedia\('\(max-width: 900px\)'\)\.matches/)
  assert.doesNotMatch(source, /pointer: coarse/)
  assert.match(source, /if \(pathname !== '\/' && !targets\.some\(code => pathname === '\/' \+ code\)\) return/)
  for (const text of [
    'Check your inbox',
    'Your code is ready',
    'Link expired',
    'Something went wrong',
    'Got It',
    'Start Shopping',
    'Try Again',
    'Close welcome offer',
  ]) {
    assert.ok(source.includes(`'${text}'`) || source.includes(`>${text}<`), `missing translated string: ${text}`)
  }
  assert.match(source, /<T>We&apos;ve sent a confirmation link to<\/T>/)
  assert.match(source, /<T>You&apos;re already subscribed<\/T>/)
  assert.match(source, /<T>By subscribing you agree to receive marketing emails\. Unsubscribe anytime\.<\/T>/)
  assert.doesNotMatch(source, /setError\(result\.error\)/)
  assert.match(source, /setError\('We could not subscribe right now\. Please try again\.'\)/)
  assert.match(source, /<T>\{error\}<\/T>/)
})

test('market prices wait for confirmed currency, localize amounts and pass market currency to delivery text', () => {
  const market = read('components/Market.jsx')
  assert.match(market, /const pendingPrice = \(\) => '…'/)
  assert.match(market, /!ready \? pendingPrice : rate \? amount => localPrice\(amount, currency, rate, locale\) : amount => formatGBP\(amount, locale\)/)
  assert.match(market, /if \(!ready\) return <span aria-hidden="true"/)
  assert.match(market, /minWidth: '3\.5em'/)
  assert.match(market, /translatedDelivery\(t, delivery, quoteMoney/)
  assert.match(market, /localPrice\(1, local, rate, locale\)/)
  assert.match(market, /t\('£1 ≈ \{rate\}\.'/)
  assert.match(market, /t\('Local rate unavailable\. Showing GBP\.'\)/)
  assert.match(market, /<T>Currency options are unavailable\. You can still shop in GBP and select a destination at checkout\.<\/T>/)
  assert.match(market, /t\('Close region settings'\)/)
  assert.doesNotMatch(market, /translatedDelivery\(t,delivery,formatGBP\)/)
})

function runLanguageProvider({ pathname, params = {}, saved }) {
  const source = read('components/Language.jsx')
  const start = source.indexOf('export function LanguageProvider')
  const end = source.indexOf('return <Context.Provider', start)
  const keyLine = source.match(/const key = '[^']+'/)?.[0] || "const key = 'osr-language-v1'"
  const slice = keyLine + '\n' + source.slice(start, end).replace('export function LanguageProvider', 'function LanguageProvider')
  const body = slice + 'return { lang, entries: loaded?.lang === lang ? loaded.entries : {}, choose, failed: loaded?.failed };\n}'
  const localePaths = require('../lib/locale-paths.js')
  const languages = require('../lib/languages.js')
  const storage = new Map(saved ? [['osr-language-v1', saved]] : [])
  const writes = [], replaced = [], effects = [], states = []
  let stateIndex = 0, fetchCalls = 0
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
    navigator: { languages: ['en-GB'], language: 'en-GB' },
    document: { documentElement: { lang: 'en-GB' } },
    window: { location: { search: '', hash: '' } },
    indexedPaths: localePaths.indexedPaths,
    languageTag: localePaths.languageTag,
    targets: languages.targets,
    languages: languages.languages,
    detectLanguage: languages.detectLanguage,
    localPath: localePaths.localPath,
    AbortController,
    fetch: async () => { fetchCalls++; return { ok: true, json: async () => ({}) } },
    setTimeout, clearTimeout,
  })
  const LanguageProvider = vm.runInContext(body + '\nLanguageProvider', context)
  stateIndex = 0
  const view = LanguageProvider({ children: null })
  for (const effect of [...effects]) effect()
  return { view, context, writes, replaced, fetchCalls: () => fetchCalls }
}

test('saved language never changes html lang or persists from English-only pages, while localized routes redirect', () => {
  const privacy = runLanguageProvider({ pathname: '/privacy', saved: 'fr' })
  assert.equal(privacy.context.document.documentElement.lang, 'en-GB')
  assert.equal(privacy.view.lang, 'en')
  assert.equal(privacy.fetchCalls(), 0)
  privacy.view.choose('de')
  assert.deepEqual(privacy.writes, [])
  assert.deepEqual(privacy.replaced, ['/de'])

  const localized = runLanguageProvider({ pathname: '/fr', params: { lang: 'fr' } })
  assert.equal(localized.context.document.documentElement.lang, 'fr')
  assert.equal(localized.view.lang, 'fr')
  assert.deepEqual(localized.writes.at(-1), ['osr-language-v1', 'fr'])
  localized.view.choose('de')
  assert.equal(localized.writes.at(-1)[1], 'de')
  assert.deepEqual(localized.replaced, ['/de'])

  const englishLocalized = runLanguageProvider({ pathname: '/collections/fine-silk-ribbons', saved: 'fr' })
  assert.equal(englishLocalized.context.document.documentElement.lang, 'en-GB')
  englishLocalized.view.choose('fr')
  assert.deepEqual(englishLocalized.replaced, ['/fr/collections/fine-silk-ribbons'])
})

test('LanguageSelect failure notice is translatable and has a localized aria label', () => {
  const language = read('components/Language.jsx')
  assert.match(language, /<select aria-label=\{t\('Language'\)\}/)
  assert.match(language, /<T>Translations unavailable\. Showing English\.<\/T>/)
  assert.match(language, /<T>Retry<\/T>/)
})

test('FAQ page validates delivery settings, tolerates corrupt market rules and uses safeJsonLd', async () => {
  const page = read('app/faq/page.jsx')
  assert.match(page, /import \{ safeJsonLd \} from '@\/lib\/safe-json-ld'/)
  assert.match(page, /__html: safeJsonLd\(jsonLd\)/)
  assert.doesNotMatch(page, /__html: JSON\.stringify\(jsonLd\)/)
  assert.match(page, /if \(error\) throw new Error\('Unable to load delivery settings\. Please try again\.'\)/)
  assert.match(page, /marketDocument\(settings\)\.model\.rules/)
  assert.doesNotMatch(page, /JSON\.parse\(settings\.store_markets_v1\)/)

  const body = page.split("export default async function FAQPage({ lang = 'en' } = {}) {")[1].split('\n  return (')[0]
  const pricing = compile(read('lib/pricing.js'), {}, '({ shippingSettingsFromApi, shippingDescription })')
  const countries = compile(read('lib/checkout-countries.js'), {}, '({ CHECKOUT_COUNTRIES })')
  const getFaqs = compile(read('app/faq/faq-data.js'), countries, 'getFaqs')
  const markets = require('../lib/markets.js')
  const render = result => compile(`async function render(lang = 'en') {${body}\nreturn { faqs, jsonLd };}`, {
    ...pricing, getFaqs, marketDocument: markets.marketDocument,
    readShippingSettings: async () => result, supabaseServer: {},
    localPath: (p, l = 'en') => (l === 'en' ? p : '/' + l + (p === '/' ? '' : p)),
    languageTag: l => l,
    origin: 'https://onesilkribbon.com',
  }, 'render')
  await assert.rejects(render({ settings: {}, error: { message: 'down' } })(), /Unable to load delivery settings/)
  const originalError = console.error
  console.error = () => {}
  try {
    const { faqs } = await render({ settings: { shipping_rate: '5.90', store_markets_v1: '{' }, error: null })()
    const answer = faqs.flatMap(group => group.items).find(item => /free shipping/i.test(item.q)).a
    assert.match(answer, /UK shipping is free on orders of £45\.00 or more, otherwise £5\.90 per order\./)
  } finally {
    console.error = originalError
  }
})

test('dynamic FAQ answers are exposed as templates with live values for translation', () => {
  const languages = require('../lib/languages.js')
  const { catalog } = require('../lib/translation-catalog.js')
  const { storefrontCopy } = require('../lib/storefront-copy.js')
  const { COLLECTIONS } = require('../lib/collections.js')
  const { CHECKOUT_COUNTRIES } = require('../lib/checkout-countries.js')
  const getFaqs = loadPaymentModule('app/faq/faq-data.js', { CHECKOUT_COUNTRIES }, 'getFaqs')
  const server = loadPaymentModule('lib/translations-server.js', {
    ...languages, catalog, storefrontCopy, COLLECTIONS, CHECKOUT_COUNTRIES, getFaqs,
    unstable_cache: fn => fn,
    safeParseJsonObject: require('../lib/json-safety.js').safeParseJsonObject,
    STOREFRONT_TRANSLATIONS_CACHE_TAG: 'storefront-translations',
  }, '({ attachFaqTemplates, FAQ_ANSWER_TEMPLATES })')
  const rules = { US: { mode: 'closed', free: true, shipping: '1.00', threshold: '2.00' } }
  const raw = getFaqs('£3.95 per order', rules)
  const prepared = server.attachFaqTemplates(raw, '£3.95 per order', rules)
  const items = prepared.flatMap(group => group.items)
  const free = items.find(item => item.q === 'Do you offer free shipping?')
  assert.equal(free.template, server.FAQ_ANSWER_TEMPLATES['Do you offer free shipping?'])
  assert.deepEqual(free.values, { shipping: '£3.95 per order' })
  assert.equal(languages.translate({}, free.template, free.values), free.a)
  const international = items.find(item => item.q === 'Do you ship internationally?')
  assert.ok(international.values.destinations.includes('United Kingdom'))
  assert.ok(!international.values.destinations.includes('United States'))
  assert.equal(languages.translate({}, international.template, international.values), international.a)
  assert.match(read('lib/translations-server.js'), /item\.dynamic \? \(item\.template \|\| FAQ_ANSWER_TEMPLATES\[item\.q\]\) : item\.a/)
})

test('FAQ content uses heading elements and renders translated answer templates with values', () => {
  const faq = read('app/faq/FAQContent.jsx')
  assert.match(faq, /<h2[^>]*><T>\{category\}<\/T><\/h2>/)
  assert.match(faq, /<h3 style=\{\{ margin: 0 \}\}>/)
  assert.match(faq, /aria-expanded=\{open\}/)
  assert.match(faq, /aria-controls=\{panelId\}/)
  assert.match(faq, /<T values=\{values\}>\{template \|\| a\}<\/T>/)
})

test('shipping policy omits closed destinations from the server-rendered country list', async () => {
  const body = read('app/shipping-returns/page.jsx').split('export default async function ShippingReturns() {')[1].split('\n  return (')[0]
  const pricing = compile(read('lib/pricing.js'), {}, '({ shippingSettingsFromApi, shippingDescription })')
  const countries = compile(read('lib/checkout-countries.js'), {}, '({ CHECKOUT_COUNTRIES })')
  const markets = require('../lib/markets.js')
  const render = settings => compile(`async function render() {${body}\nreturn { destinations, shippingDesc };}`, {
    ...pricing, ...countries, STANDARD_RETURN_DAYS: 14, marketDocument: markets.marketDocument,
    readShippingSettings: async () => ({ settings, error: null }), supabaseServer: {},
  }, 'render')()
  const open = await render({ shipping_rate: '3.95' })
  assert.ok(open.destinations.includes('United States'))
  const closed = await render({
    shipping_rate: '3.95',
    store_markets_v1: JSON.stringify({ revision: 1, model: { rules: { US: { mode: 'closed', free: true, shipping: '1.00', threshold: '2.00' } }, manual: {} } }),
  })
  assert.ok(closed.destinations.includes('United Kingdom'))
  assert.ok(!closed.destinations.includes('United States'))
  assert.equal(closed.shippingDesc, 'free on orders of £45.00 or more, otherwise £3.95 per order')
})

test('journal standard layout shares paragraph and inline-link parsing for intros, sections and closing', () => {
  const page = read('app/journal/[slug]/page.jsx')
  assert.match(page, /import \{ formatJournalDate, journalInlineParts, journalTextBlocks, usesAutumnLayout \} from '@\/lib\/journal-text'/)
  assert.match(page, /function JournalBlocks\(/)
  assert.equal((page.match(/<JournalBlocks/g) || []).length, 3)
  assert.doesNotMatch(page, /<p[^>]*>\s*\{storefrontCopy\(/)
})

test('track order shows readable status labels, hides empty carrier separators and closed progress', () => {
  const track = read('app/track-order/page.jsx')
  const start = track.indexOf('const STATUS_LABELS =')
  const end = track.indexOf('function TrackOrderContent')
  const statusLabel = new Function(track.slice(start, end) + '; return statusLabel')()
  assert.equal(statusLabel('InfoReceived'), 'Label created')
  assert.equal(statusLabel('InTransit'), 'In transit')
  assert.equal(statusLabel('OutForDelivery'), 'Out for delivery')
  assert.equal(statusLabel('AttemptFail'), 'Delivery attempt failed')
  assert.equal(statusLabel('refunded'), 'Refunded')
  assert.equal(statusLabel('cancelled'), 'Cancelled')
  assert.equal(statusLabel('SomeOtherTag'), 'Some Other Tag')
  assert.match(track, />\{label\}</)
  assert.match(track, /\{d\.trackingNumber && \(/)
  assert.match(track, /Estimated delivery to be confirmed/)
  assert.match(track, /const closed = \['refunded', 'cancelled'\]\.includes/)
  assert.match(track, /\{closed \? \(/)
  assert.match(track, /song@onesilkribbon\.com/)
  assert.doesNotMatch(track, /orders@onesilkribbon\.com/)
  assert.doesNotMatch(track, /\{d\.carrier\} · \{d\.trackingNumber\}/)
})

test('owned support and policy pages use the studio email address', () => {
  for (const file of ['app/terms/page.jsx', 'app/cookies/page.jsx', 'app/track-order/page.jsx', 'app/shipping-returns/page.jsx', 'app/faq/FAQContent.jsx', 'app/bespoke/page.jsx']) {
    const source = read(file)
    assert.doesNotMatch(source, /hello@onesilkribbon\.com|orders@onesilkribbon\.com/, file)
    assert.match(source, /song@onesilkribbon\.com/, file)
  }
})

test('care guide scope and heading outline match the catalogue and accessibility structure', () => {
  const care = read('app/care-guide/page.jsx')
  assert.doesNotMatch(care, /all One Silk Ribbon products/i)
  assert.match(care, /apply to our silk ribbons/)
  assert.match(care, /wooden spools and handcrafted brooches/)
  assert.match(care, /<h3[^>]*>\{heading\}<\/h3>/)
  assert.match(care, /const sections = \[/)
  const about = read('app/about/page.jsx')
  assert.ok((about.match(/<h2\b/g) || []).length >= 6)
  assert.ok((about.match(/<h3\b/g) || []).length >= 4)
  assert.match(about, /<h2[^>]*>(?:<T>)?Where it began(?:<\/T>)?<\/h2>/)
  assert.match(about, /<h2[^>]*>(?:<T>)?A World of Colour(?:<\/T>)?<\/h2>/)
})
