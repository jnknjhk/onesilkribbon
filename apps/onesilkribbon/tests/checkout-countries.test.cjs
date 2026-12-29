const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
function load(file, bindings, exported) {
  const source = read(file).replace(/^import .*$/gm, '').replace(/^export (?=const |function |async function)/gm, '')
  return new Function(...Object.keys(bindings), source + `;return ${exported}`)(...Object.values(bindings))
}
const countries = load('lib/checkout-countries.js', {}, '({ CHECKOUT_COUNTRIES, CONTINENTS, checkoutCountry, isCheckoutCountry, checkoutPostcodeError, checkoutAdminAreaError, CHECKOUT_DIAL_CODES })')
const phone = load('lib/checkout-phone.js', {}, '({ splitCheckoutPhone, hasCheckoutTrunkZero })')
const checkoutForm = load('lib/checkout-form.js', { ...countries, ...phone }, 'checkoutForm')

test('the checkout destination list is unique and every region has at least one destination', () => {
  const codes = countries.CHECKOUT_COUNTRIES.map(country => country.code)
  assert.equal(new Set(codes).size, codes.length)
  assert.equal(codes.length, 60)
  for (const continent of countries.CONTINENTS) {
    assert.ok(countries.CHECKOUT_COUNTRIES.some(country => country.continent === continent), continent)
  }
  // Only the destinations without postal codes are allowed to skip them.
  assert.deepEqual(countries.CHECKOUT_COUNTRIES.filter(country => country.noPostcode).map(country => country.code), ['HK', 'MO', 'AE', 'QA'])
})

test('the server accepts every destination the checkout offers and rejects others', () => {
  const base = {
    email: 'buyer@example.org', firstName: 'Test', lastName: 'Buyer',
    line1: '1 Street', city: 'London', country: 'GB', dialCode: '+44', phone: '07700900123',
  }
  for (const country of countries.CHECKOUT_COUNTRIES) {
    const postcode = country.noPostcode ? '' : country.postcodeTip
    const adminArea1 = country.adminAreaRequired ? country.adminAreaTip : undefined
    const parsed = checkoutForm({ ...base, country: country.code, postcode, adminArea1 })
    assert.equal(parsed.country, country.code)
    assert.equal(parsed.postcode, postcode)
  }
  for (const country of ['ZZ', 'XX', 'GBR', '']) {
    assert.throws(() => checkoutForm({ ...base, postcode: 'SW1A 2AA', country }), { code: 'INVALID_CHECKOUT_FORM' })
  }
})

test('postcode rules match the destination and postal-code-free destinations remain usable', () => {
  const base = { email: 'buyer@example.org', firstName: 'Test', lastName: 'Buyer', line1: '1 Street', city: 'London', dialCode: '+44', phone: '07700900123' }
  assert.equal(checkoutForm({ ...base, country: 'GB', postcode: 'sw1a 2aa' }).postcode, 'sw1a 2aa')
  assert.throws(() => checkoutForm({ ...base, country: 'GB', postcode: '10001' }), { code: 'INVALID_CHECKOUT_FORM' })
  assert.throws(() => checkoutForm({ ...base, country: 'US', postcode: '' }), { code: 'INVALID_CHECKOUT_FORM' })
  assert.throws(() => checkoutForm({ ...base, country: 'DE', postcode: 'ABC' }), { code: 'INVALID_CHECKOUT_FORM' })
  assert.equal(checkoutForm({ ...base, country: 'HK', postcode: '' }).postcode, '')
  assert.equal(checkoutForm({ ...base, country: 'AE', postcode: '' }).postcode, '')
})

test('the FAQ and home hero do not promise worldwide delivery and use the checkout destinations', () => {
  const { getFaqs } = load('app/faq/faq-data.js',
    { CHECKOUT_COUNTRIES: countries.CHECKOUT_COUNTRIES }, '({ getFaqs })')
  const international = getFaqs('free').flatMap(group => group.items)
    .find(item => /ship internationally/i.test(item.q))
  assert.ok(international)
  assert.doesNotMatch(international.a, /worldwide/i)
  for (const country of countries.CHECKOUT_COUNTRIES) {
    assert.ok(international.a.includes(country.name), `FAQ answer is missing ${country.name}`)
  }
  assert.match(international.a, /complete list of destinations/)

  const hero = read('components/home/GalleryHero.jsx')
  assert.doesNotMatch(hero, /Worldwide shipping/i)
  assert.match(hero, /useMarket/)
  assert.match(hero, /<T values=\{\{ count: available\.length \}\}>\{'International shipping to \{count\} destinations'\}<\/T>/)
})

test('the shipping policy, checkout form and server validator share one destination list', () => {
  const policy = read('app/shipping-returns/page.jsx')
  const page = read('app/checkout/page.jsx')
  assert.match(policy, /from '@\/lib\/checkout-countries'/)
  assert.match(policy, /CHECKOUT_COUNTRIES\.map/)
  assert.doesNotMatch(policy, /and worldwide/)
  assert.match(page, /CHECKOUT_COUNTRIES as COUNTRIES/)
  assert.match(page, /checkoutPostcodeError/)
  assert.doesNotMatch(page, /code:'GB', name:'United Kingdom'/)
  assert.match(read('lib/checkout-form.js'), /isCheckoutCountry/)
  assert.match(read('app/account/addresses/page.jsx'), /CHECKOUT_COUNTRIES as COUNTRIES/)
})
