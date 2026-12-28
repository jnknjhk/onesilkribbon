const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadPaymentModule } = require('./helpers/load-payment-module.cjs')
const { storefrontCopy } = require('../lib/storefront-copy.js')
const markets = require('../lib/markets.js')
const variantsPromise = import('../lib/product-variants.js')
const fabricPromise = import('../lib/fabric.js')
const returnPolicyPromise = import('../lib/merchant-return-policy.js')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')

function makeFeedDb(products, skus) {
  return {
    from(table) {
      const state = { table, inIds: null, gt: null, limit: 500 }
      const query = {
        select() { return query },
        eq() { return query },
        in(_k, ids) { state.inIds = ids; return query },
        order() { return query },
        gt(_f, value) { state.gt = value; return query },
        limit(n) { state.limit = n; return query },
        then(resolve, reject) {
          let rows = table === 'products' ? products : skus
          if (table === 'product_skus' && state.inIds) rows = rows.filter(r => state.inIds.includes(r.product_id))
          if (state.gt != null) rows = rows.filter(r => r.id > state.gt)
          Promise.resolve({ data: rows.slice(0, state.limit), error: null }).then(resolve, reject)
        },
      }
      return query
    },
  }
}

test('market helpers convert prices consistently with checkout and validate ?market= search params', () => {
  const {
    convertGbpAmountString, localPrice, marketCountryFromSearch, resolveOfferMarket,
  } = markets

  // £3.00 at USD 1.2784 -> 383.52 -> 384 cents -> 3.84
  assert.equal(convertGbpAmountString(3, 'USD', 1.2784), '3.84')
  assert.match(localPrice(3, 'USD', 1.2784), /3\.84$/)

  // £19.90 at JPY 207.09 -> 4121 yen (zero decimals)
  assert.equal(convertGbpAmountString(19.9, 'JPY', 207.09), '4121')
  assert.match(localPrice(19.9, 'JPY', 207.09), /4,121$/)

  // Search param validation
  assert.equal(marketCountryFromSearch('?sku=abc&market=us', {}), 'US')
  assert.equal(marketCountryFromSearch('?market=CA', { CA: { mode: 'closed' } }), null)
  assert.equal(marketCountryFromSearch('?market=ZZ', {}), null)
  assert.equal(marketCountryFromSearch('?sku=abc', {}), null)

  // Offer market resolution
  const snapshot = {
    model: { rules: { AU: { mode: 'closed' } } },
    rates: { USD: 1.2784, CAD: 1.8355, AUD: 1.9636, EUR: 1.1954 },
    base: { shippingRate: '5.90', freeShippingThreshold: '49.00', freeShippingEnabled: true },
  }
  assert.equal(resolveOfferMarket('GB', snapshot), null)
  assert.equal(resolveOfferMarket('AU', snapshot), null)
  assert.equal(resolveOfferMarket('ZZ', snapshot), null)
  const us = resolveOfferMarket('US', snapshot)
  assert.equal(us.country, 'US')
  assert.equal(us.currency, 'USD')
  assert.equal(us.rate, 1.2784)
  assert.equal(us.delivery.shippingRate, '5.90')
})

test('multi-country Google feed route converts prices, tags ?market= links, and fails closed on invalid or missing FX', async () => {
  const variants = await variantsPromise
  const fabric = await fabricPromise
  const product = {
    id: 'p-1',
    name: 'Black Hand-Frayed Silk Ribbon',
    slug: 'black-hand-frayed-silk-ribbon',
    description: 'Hand-torn mulberry silk ribbon on a wooden spool.',
    collection: 'hand-frayed-silk-ribbons',
    images: ['https://onesilkribbon.com/storage/v1/object/public/media/product/black.jpg'],
    attribute_config: [],
    specifications: [],
    is_active: true,
  }
  const skus = [{
    id: 'sku-us-1',
    product_id: 'p-1',
    sku_code: 'hf-black-16m-05',
    colour: 'Black',
    width_mm: null,
    length_m: null,
    price_gbp: 3.00,
    stock_qty: 12,
    images: [],
    attributes: { Width: '0.5"', Momme: '16 Momme', Length: '114 cm' },
    is_active: true,
  }]

  const snapshot = {
    model: { rules: { AE: { mode: 'closed' } } },
    rates: { USD: 1.2784, CAD: 1.8355, AUD: 1.9636, EUR: 1.1954 },
    base: { shippingRate: '5.90', freeShippingThreshold: '49.00', freeShippingEnabled: true },
  }

  const { GET } = loadPaymentModule('app/api/google-feed/[country]/route.js', {
    storefrontCopy,
    supabaseAdmin: makeFeedDb([product], skus),
    variantUrl: variants.variantUrl,
    variantImage: variants.variantImage,
    merchantVariantAttributes: variants.merchantVariantAttributes,
    merchantFeedIds: variants.merchantFeedIds,
    skuLabel: variants.skuLabel,
    merchantSkuInStock: variants.merchantSkuInStock,
    readFineSilkFamily: async () => null,
    readWoodSpoolFamily: async () => null,
    readVintageCrinkleFamily: async () => null,
    toPlainParagraphs: text => [String(text || '')],
    displayImageUrl: src => src,
    fabricSkuColour: fabric.fabricSkuColour,
    sellablePublicProducts: fabric.sellablePublicProducts,
    currencies: markets.currencies,
    convertGbpAmountString: markets.convertGbpAmountString,
    markets: async () => snapshot,
  }, '{ GET }')

  // US feed (.xml suffix also accepted)
  const usRes = await GET(null, { params: Promise.resolve({ country: 'us.xml' }) })
  assert.equal(usRes.status, 200)
  const usXml = await usRes.text()
  assert.match(usXml, /<g:price>3\.84 USD<\/g:price>/)
  assert.match(usXml, /<link>https:\/\/onesilkribbon\.com\/collections\/hand-frayed-silk-ribbons\/black-hand-frayed-silk-ribbon\?sku=sku-us-1&amp;market=US<\/link>/)
  assert.match(usXml, /<g:id>hf-black-16m-05<\/g:id>/)

  // CA / AU / IE feeds
  const caXml = await (await GET(null, { params: Promise.resolve({ country: 'ca' }) })).text()
  assert.match(caXml, /<g:price>5\.51 CAD<\/g:price>/)
  assert.match(caXml, /&amp;market=CA<\/link>/)

  const auXml = await (await GET(null, { params: Promise.resolve({ country: 'AU' }) })).text()
  assert.match(auXml, /<g:price>5\.89 AUD<\/g:price>/)
  assert.match(auXml, /&amp;market=AU<\/link>/)

  const ieXml = await (await GET(null, { params: Promise.resolve({ country: 'ie' }) })).text()
  assert.match(ieXml, /<g:price>3\.59 EUR<\/g:price>/)
  assert.match(ieXml, /&amp;market=IE<\/link>/)

  // GB keeps clean URL without &market=
  const gbXml = await (await GET(null, { params: Promise.resolve({ country: 'gb' }) })).text()
  assert.match(gbXml, /<g:price>3\.00 GBP<\/g:price>/)
  assert.doesNotMatch(gbXml, /market=GB/)

  // Unsupported and closed destinations return 404 XML
  assert.equal((await GET(null, { params: Promise.resolve({ country: 'zz' }) })).status, 404)
  assert.equal((await GET(null, { params: Promise.resolve({ country: 'ae' }) })).status, 404)

  // Missing FX rate fails closed with 503 rather than emitting GBP prices for SG
  assert.equal((await GET(null, { params: Promise.resolve({ country: 'sg' }) })).status, 503)
})

test('ProductGroup JSON-LD and return policy localize cleanly for ?market= landing URLs', async () => {
  const { productGroupSchema } = await variantsPromise
  const { productReturnPolicy } = await returnPolicyPromise

  const product = {
    id: 'p-1', name: 'Silk Ribbon', slug: 'silk-ribbon',
    collection: 'hand-frayed-silk-ribbons', description: 'Silk ribbon.',
    images: ['https://onesilkribbon.com/ribbon.jpg'],
  }
  const skus = [{ id: 's-1', sku_code: 'R1', colour: 'Ivory', price_gbp: 3, stock_qty: 5 }]
  const usReturn = productReturnPolicy(product, 'US')
  assert.equal(usReturn.applicableCountry, 'US')
  assert.equal(usReturn.merchantReturnDays, 14)

  const fabricUsReturn = productReturnPolicy({ collection: 'silk-fabric' }, 'US')
  assert.equal(fabricUsReturn.applicableCountry, 'US')
  assert.equal(fabricUsReturn.returnPolicyCategory, 'https://schema.org/MerchantReturnNotPermitted')

  const group = productGroupSchema(
    product,
    skus,
    'https://onesilkribbon.com/collections/hand-frayed-silk-ribbons/silk-ribbon',
    undefined,
    usReturn,
    null,
    src => src,
    { country: 'US', currency: 'USD', formatPrice: gbp => markets.convertGbpAmountString(gbp, 'USD', 1.2784) }
  )
  assert.equal(group.hasVariant[0].offers.priceCurrency, 'USD')
  assert.equal(group.hasVariant[0].offers.price, '3.84')
  assert.equal(group.hasVariant[0].offers.url, 'https://onesilkribbon.com/collections/hand-frayed-silk-ribbons/silk-ribbon?sku=s-1&market=US')
  assert.equal(group.hasVariant[0].offers.hasMerchantReturnPolicy.applicableCountry, 'US')

  // MarketProvider reads ?market= from URL so visual DOM price matches feed & JSON-LD
  const marketJsx = read('components/Market.jsx')
  assert.match(marketJsx, /marketCountryFromSearch\(window\.location\.search, data\.rules\)/)
})
