const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const { loadPaymentModule } = require('./helpers/load-payment-module.cjs')
const { shippingSettingsFromApi } = require('../lib/pricing.js')
const markets = require('../lib/markets.js')
const { profitError, validCost, initialProfit } = require('../admin/lib/profit.js')

function makeSettings(marketValue) {
  return {
    admin_profit_v1: JSON.stringify({ revision: 'rev-1', model: initialProfit }),
    shipping_rate: '5.90',
    free_shipping_threshold: '49.00',
    free_shipping_enabled: 'true',
    store_markets_v1: marketValue !== undefined ? marketValue : JSON.stringify({
      revision: 'markets-1',
      model: {
        rules: {
          US: { mode: 'custom', shipping: '9.90', threshold: '79.00', free: true },
          FR: { mode: 'closed', shipping: '0.00', threshold: '0.00', free: false },
          DE: { mode: 'inherit', shipping: '6.90', threshold: '59.00', free: true },
        },
        manual: {},
      },
    }),
  }
}

function loadRoute({ settings = makeSettings(), withMarkets = true } = {}) {
  const bindings = {
    verifyAdmin: async () => ({ id: 'admin' }),
    db: { rpc: async () => ({ error: { code: 'PGRST202' } }) },
    isMissingRpc: error => error?.code === 'PGRST202',
    readSettings: async () => settings,
    shippingSettingsFromApi,
    profitError,
    initialProfit,
    validCost,
  }
  if (withMarkets) {
    bindings.marketDocument = markets.marketDocument
    bindings.marketKey = markets.marketKey
  }
  return loadPaymentModule('app/api/admin/profit/route.js', bindings, '({GET})')
}

const get = (route, query = 'view=model') => route.GET({ nextUrl: new URL(`https://example.test/profit?${query}`) })

test('profit GET exposes base shipping plus market rules from store_markets_v1', async () => {
  const route = loadRoute()
  const response = await get(route)
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.migrated, false)
  assert.deepEqual(body.shipping, { shippingRate: '5.90', freeShippingThreshold: '49.00', freeShippingEnabled: true })
  assert.deepEqual(body.baseShipping, body.shipping)
  assert.equal(body.markets.rules.US.mode, 'custom')
  assert.equal(body.markets.rules.FR.mode, 'closed')
})

test('profit GET resolves custom, inherited and closed markets for the country parameter', async () => {
  const route = loadRoute()

  const custom = await (await get(route, 'view=model&country=US')).json()
  assert.equal(custom.country, 'US')
  assert.equal(custom.market.mode, 'custom')
  assert.equal(custom.blocked, false)
  assert.deepEqual(custom.shipping, { shippingRate: '9.90', freeShippingThreshold: '79.00', freeShippingEnabled: true })

  const closedResponse = await get(route, 'view=model&country=fr')
  assert.equal(closedResponse.status, 200)
  const closed = await closedResponse.json()
  assert.equal(closed.country, 'FR')
  assert.equal(closed.market.mode, 'closed')
  assert.equal(closed.market.closed, true)
  assert.equal(closed.blocked, true)
  assert.equal(closed.shipping, null)

  const inherited = await (await get(route, 'view=model&country=DE')).json()
  assert.equal(inherited.market.mode, 'inherit')
  assert.deepEqual(inherited.shipping, custom.baseShipping)

  const uk = await (await get(route, 'view=model&country=GB')).json()
  assert.equal(uk.market.mode, 'inherit')
  assert.deepEqual(uk.shipping, custom.baseShipping)

  const invalid = await get(route, 'view=model&country=USA')
  assert.equal(invalid.status, 400)
  assert.match((await invalid.json()).error, /配送地区/)
})

test('corrupted market settings and stripped-import harnesses fall back to base shipping', async () => {
  const original = console.error
  console.error = () => {}
  try {
    const route = loadRoute({ settings: makeSettings('{') })
    const body = await (await get(route, 'view=model&country=US')).json()
    assert.deepEqual(body.shipping, { shippingRate: '5.90', freeShippingThreshold: '49.00', freeShippingEnabled: true })
    assert.deepEqual(body.markets.rules, {})
    assert.equal(body.market.mode, 'inherit')
  } finally {
    console.error = original
  }

  // Existing isolated route harnesses strip imports; the local fallback still
  // parses valid rules with the same contract.
  const isolated = loadRoute({ withMarkets: false })
  const body = await (await get(isolated, 'view=model&country=US')).json()
  assert.equal(body.market.mode, 'custom')
  assert.deepEqual(body.shipping, { shippingRate: '9.90', freeShippingThreshold: '79.00', freeShippingEnabled: true })
  const closed = await (await get(isolated, 'view=model&country=FR')).json()
  assert.equal(closed.market.closed, true)
  assert.equal(closed.shipping, null)
})

test('ProductProfit resolves the selected market shipping rule for estimates', () => {
  const profitSource = read('admin/pages/products/ProductProfit.jsx')
  const helperSource = profitSource
    .slice(profitSource.indexOf('export function marketShippingFor'), profitSource.indexOf('export default function ProductProfit'))
    .replace(/^export /gm, '')
  const { marketShippingFor } = new Function(`${helperSource};return { marketShippingFor }`)()
  const base = { shippingRate: 3.95, freeShippingThreshold: 45, freeShippingEnabled: true }
  const rules = {
    US: { mode: 'custom', shipping: '9.90', threshold: '79.00', free: true },
    FR: { mode: 'closed', shipping: '5.00', threshold: '50.00', free: false },
    DE: { mode: 'inherit', shipping: '6.90', threshold: '59.00', free: true },
    IT: { mode: 'custom', shipping: 'bad', threshold: '50.00', free: true },
  }
  assert.deepEqual(marketShippingFor('US', base, rules), {
    code: 'US', mode: 'custom', closed: false,
    shipping: { shippingRate: 9.9, freeShippingThreshold: 79, freeShippingEnabled: true },
  })
  assert.deepEqual(marketShippingFor('fr', base, rules), {
    code: 'FR', mode: 'closed', closed: true, blocked: true, shipping: null,
  })
  assert.deepEqual(marketShippingFor('DE', base, rules), {
    code: 'DE', mode: 'inherit', closed: false, shipping: base,
  })
  assert.deepEqual(marketShippingFor('IT', base, rules), {
    code: 'IT', mode: 'inherit', closed: false, shipping: base,
  })
  assert.equal(marketShippingFor('GB', base, {}).shipping, base)

  assert.match(profitSource, /import \{ CHECKOUT_COUNTRIES \} from '@\/lib\/checkout-countries'/)
  assert.match(profitSource, /const \[country, setCountry\] = useState\('GB'\)/)
  assert.match(profitSource, /marketShippingFor\(country, data\.baseShipping \|\| data\.shipping, data\.markets\?\.rules \|\| \{\}\)/)
  assert.match(profitSource, /estimateProfit\(row, em, shippingInfo\.shipping, country === 'US', Number\(deferredQuantity\)\)/)
  assert.match(profitSource, /CHECKOUT_COUNTRIES\.map\(item => <option key=\{item\.code\} value=\{item\.code\}>/)
  assert.match(profitSource, /!deferredValidation && deferredQtyOk && !marketClosed && matrixValue/)
  assert.match(profitSource, /当前配送地区暂停配送，无法试算订单利润/)
  assert.match(profitSource, /const canEstimate = !deferredValidation && deferredQtyOk && deferredReady && !marketClosed/)
})
