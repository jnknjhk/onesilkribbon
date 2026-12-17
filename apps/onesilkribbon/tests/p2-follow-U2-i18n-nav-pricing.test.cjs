const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadPaymentModule } = require('./helpers/load-payment-module.cjs')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const { catalog } = require('../lib/translation-catalog.js')
const { COLLECTIONS, COLLECTION_META } = require('../lib/collections.js')
const { CHECKOUT_COUNTRIES } = require('../lib/checkout-countries.js')
const languages = require('../lib/languages.js')
const { storefrontCopy } = require('../lib/storefront-copy.js')
const nav = require('../lib/storefront-nav.js')
const keys = new Set(catalog.map(row => row[1]))

test('ribbon houses derive slug, label and href from the collection directory and nav copy is translatable', () => {
  assert.deepEqual(nav.RIBBON_HOUSES.map(house => house.slug), [
    'fine-silk-ribbons', 'hand-frayed-silk-ribbons', 'vintage-inspired-ribbons',
  ])
  for (const house of nav.RIBBON_HOUSES) {
    const meta = COLLECTION_META[house.slug]
    assert.ok(meta, house.slug)
    assert.equal(house.label, meta.name)
    assert.equal(house.href, '/collections/' + house.slug)
    for (const value of [house.label, house.note, house.blurb]) assert.ok(keys.has(value), value)
  }
  for (const fabricAvailable of [false, true]) {
    assert.equal(nav.shopGroupsFor(fabricAvailable).some(group => group.id === 'silk-fabric'), fabricAvailable)
    for (const group of nav.shopGroupsFor(fabricAvailable)) {
      for (const value of [group.label, group.note]) assert.ok(keys.has(value), value)
      for (const link of group.links) {
        for (const value of [link.label, link.note]) assert.ok(keys.has(value), value)
        assert.ok(COLLECTIONS.length > 0)
      }
    }
    for (const link of nav.footerShopLinksFor(fabricAvailable)) assert.ok(keys.has(link.label), link.label)
  }
  const source = read('lib/storefront-nav.js')
  assert.match(source, /import \{ COLLECTIONS \} from '\.\/collections\.js'/)
  assert.doesNotMatch(source, /£\s*\d/)
  assert.doesNotMatch(source, /from £0\.40/)
  assert.match(source, /note: 'Beechwood'/)
})

test('localized collection routes guard missing collection metadata with notFound()', () => {
  const source = read('app/[lang]/collections/[slug]/page.jsx')
  assert.match(source, /const meta = hub \? null : COLLECTION_META\[slug\]/)
  assert.match(source, /if \(!hub && !meta\) notFound\(\)/)
  assert.match(source, /if \(slug !== 'silk-ribbons' && !COLLECTION_META\[slug\]\) notFound\(\)/)
  assert.match(source, /meta\.seoTitle/)
  assert.doesNotMatch(source, /COLLECTION_META\[slug\]\.seoTitle/)
})

test('welcome invite is available on localized homepages and dead result.already branches are removed', () => {
  const home = read('app/HomeClient.jsx')
  assert.match(home, /<WelcomeInvite \/>/)
  assert.doesNotMatch(home, /!lang && <WelcomeInvite/)
  const interactions = read('components/home/HomeInteractions.jsx')
  assert.doesNotMatch(interactions, /result\.already/)
  assert.match(interactions, /<T>10% off your first order<\/T>/)
  assert.match(interactions, /<T>View welcome offer<\/T>/)
  assert.match(interactions, /<T>Studio Newsletter<\/T>/)
  assert.match(interactions, /<T>Receive seasonal palette updates and artisan stories\.<\/T>/)
  assert.match(interactions, /aria-label=\{t\('Email address for newsletter'\)\}/)
  assert.match(interactions, /placeholder=\{t\('Email address'\)\}/)
  assert.match(interactions, /<T>\{status === 'loading' \? '…' : 'Subscribe'\}<\/T>/)
  assert.match(interactions, /We could not subscribe right now\. Please try again\./)

  const popup = read('components/WelcomePopup.jsx')
  assert.doesNotMatch(popup, /result\.already/)
  assert.match(popup, /if \(result\.ok\) setStep\('sent'\)/)
  assert.match(popup, /verified === 'already'/)
  assert.match(popup, /\{step === 'already' &&/)
})

test('translation catalog covers the storefront strings wrapped by the P2 follow-up fixes', () => {
  const required = [
    // Navbar / Footer / Market / Language chrome
    'Main navigation', 'Mobile navigation', 'Shop menu', 'Close menu', 'Open menu', 'Close search',
    'Search', 'Search products', 'Basket', 'My account', 'Sign in', 'Home', 'The Ribbon House',
    'Pearl White · hand-torn crepe satin', 'Retry search', 'Some results could not be loaded.',
    'No products found for "{query}"', 'Translations unavailable. Showing English.', 'Retry',
    'Cookie settings', "'Silk ribbons and carefully chosen materials, made to last.'",
    '© {year} One Silk Ribbon. All rights reserved. · VAT Registered',
    'Language / Delivery / Currency', 'Delivery country and currency: {value}', 'Close region settings',
    'Please choose another destination.', '£1 ≈ {rate}.', 'Local rate unavailable. Showing GBP.',
    'Currency options are unavailable. You can still shop in GBP and select a destination at checkout.',
    // Home / Hero / Newsletter
    'International shipping to {count} destinations',
    'Our story', 'Made by hand. Made with intention.', 'About our silk', 'How to choose mulberry silk ribbon',
    'The Journal', 'Stories from the studio.', 'Read more →', 'View all articles', 'Studio tools',
    'The workbench, kept in the exhibition.', 'Also used with the fine embroidery ribbon →',
    'Studio Newsletter', 'Receive seasonal palette updates and artisan stories.',
    'Email address for newsletter', 'Email address', 'Subscribe', 'Please enter a valid email',
    'Thank you! Please check your inbox to confirm.', 'We could not subscribe right now. Please try again.',
    // Welcome popup
    '10%', 'off', '10% off', 'your first order', 'Handcrafted mulberry silk ribbons, made with love',
    'Check your inbox', "We've sent a confirmation link to", 'Got It', 'Your code is ready',
    'Use this code at checkout for 10% off your first order:',
    "We've also sent it to your email for safekeeping.", 'Start Shopping', "You're already subscribed",
    'This email has already received a welcome discount. Please check your inbox for your code.',
    'Link expired', 'Your verification link has expired. Please subscribe again to receive a new link.',
    'Try Again', 'Something went wrong',
    "We couldn't verify this link. It may have already been used, or the link may be broken. Please subscribe again or contact us if this keeps happening.",
    'Close welcome offer', 'Sending…', 'Please enter a valid email address',
    'By subscribing you agree to receive marketing emails. Unsubscribe anytime.',
    // Product page and care tab
    'Only {count} left in stock', 'No specifications listed.', 'More from this Collection',
    'A beautiful silk ribbon, handcrafted with care.', 'All Available Stock in Basket', 'Back to Collections',
    'Browse', 'Caring for silk ribbon', 'Check the dimensions and what is included in the product description.',
    'Choose each option above to confirm your selection.', 'Choosing ribbon width and length',
    'Decrease quantity', 'Increase quantity', 'Loading delivery charges…', 'Next product photo',
    'Previous product photo', 'Product guides', 'Product not found', 'Redirecting…',
    'Retry delivery charges', 'Ribbon selection help', 'Selected product option',
    'Show product photo {number}', 'Shipping is {description}.', 'Studio tools for embroidery',
    'The Art of the Hand-Torn Edge', 'We could not load delivery charges. Please try again.',
    'Each ribbon is carefully hand-torn to create naturally frayed edges that celebrate the beauty of imperfection.',
    'Washing', 'Ironing & Storage', 'Handling',
    'Hand wash gently in cool water with a mild detergent',
    'Do not wring — lay flat to dry away from direct sunlight',
    'Avoid soaking for extended periods',
    'Iron on a low silk setting using a pressing cloth',
    'Store rolled or flat, away from moisture and heat',
    'Avoid contact with perfume, hairspray, or harsh chemicals',
    'Handle with clean, dry hands to preserve the natural sheen',
    'Keep away from sharp objects that may snag the delicate fibres',
    'Shipped by air, typically arriving within 5–14 days of dispatch',
    'Packaging & Dispatch',
    'All orders are carefully wrapped in tissue paper and sealed with our wax stamp. Dispatched within 2 business days of payment being received.',
    // Fabric product client
    '✓ Added to Basket', 'Cut length not configured',
  ]
  for (const key of required) assert.ok(keys.has(key), `missing catalog key: ${key}`)

  // Dynamic storefront-nav menu labels and notes are all catalog sources.
  for (const group of nav.shopGroupsFor(true)) {
    for (const value of [group.label, group.note]) assert.ok(keys.has(value), value)
    for (const link of group.links) {
      for (const value of [link.label, link.note]) assert.ok(keys.has(value), value)
    }
  }
})

test('dynamic FAQ answer templates are catalog sources with placeholder tokens', () => {
  const getFaqs = loadPaymentModule('app/faq/faq-data.js', { CHECKOUT_COUNTRIES }, 'getFaqs')
  const server = loadPaymentModule('lib/translations-server.js', {
    ...languages, catalog, storefrontCopy, COLLECTIONS, CHECKOUT_COUNTRIES, getFaqs,
    unstable_cache: fn => fn,
    safeParseJsonObject: require('../lib/json-safety.js').safeParseJsonObject,
    STOREFRONT_TRANSLATIONS_CACHE_TAG: 'storefront-translations',
  }, '({ FAQ_ANSWER_TEMPLATES })')
  const templates = Object.values(server.FAQ_ANSWER_TEMPLATES)
  assert.equal(templates.length, 2)
  for (const template of templates) assert.ok(keys.has(template), template)
  assert.ok(keys.has('UK shipping is {shipping}. For other destinations, select your delivery country to see rates and free shipping thresholds.'))
  assert.ok(keys.has('We ship to the destinations available at checkout: {destinations}. This is the complete list of destinations the storefront can currently accept, and we do not currently ship to other countries. International orders may be subject to customs duties, import taxes, or VAT, which are the responsibility of the customer unless otherwise stated at checkout.'))
})

test('formatGBP supports locale formatting while keeping en-GB as the default', () => {
  const { formatGBP } = require('../lib/pricing.js')
  assert.equal(formatGBP('1234.50'), '£1,234.50')
  assert.equal(formatGBP('9.90', undefined), '£9.90')
  assert.match(formatGBP('9.90', 'de'), /^9,90\s£$/)
  assert.match(formatGBP('9.90', 'fr'), /9,90\s*£/)
  assert.doesNotMatch(formatGBP('9.90', 'es'), /^£/)
  assert.equal(formatGBP('9.90', 'en-GB'), formatGBP('9.90'))

  const checkout = read('app/checkout/page.jsx')
  assert.match(checkout, /import \{ languageTag \} from '@\/lib\/locale-paths'/)
  assert.match(checkout, /const gbpMoney = amount => formatGBP\(amount, languageTag\(lang\)\)/)
  assert.match(checkout, /gbpMoney\(totals\.total\)/)
  for (const file of [
    'app/collections/[slug]/[productSlug]/ProductClient.jsx',
    'components/fabric/FabricProductClient.jsx',
    'components/home/GalleryHero.jsx',
  ]) {
    const source = read(file)
    assert.match(source, /import \{[^}]*\blanguageTag\b[^}]*\} from '@\/lib\/locale-paths'/, file)
    assert.match(source, /formatGBP\(amount, languageTag\(lang\)\)/, file)
  }
})
