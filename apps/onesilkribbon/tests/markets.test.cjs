const { test } = require('node:test')
const assert = require('node:assert/strict')
const { loadPaymentModule } = require('./helpers/load-payment-module.cjs')
const { CHECKOUT_COUNTRIES } = require('../lib/checkout-countries.js')
const { readShippingSettings } = require('../lib/read-shipping-settings.js')
const { shippingSettingsFromApi } = require('../lib/pricing.js')
const markets = require('../lib/markets.js')
const { validMarkets, foreignCurrencies, currencies, guessCountry, localPrice } = markets

test('currency map matches the existing destination list, and country overrides survive travel', () => {
  assert.deepEqual(Object.keys(currencies).sort(), CHECKOUT_COUNTRIES.map(c => c.code).sort())
  assert.equal(guessCountry('US','GB','Asia/Tokyo','en-GB',{}), 'US')
  assert.equal(guessCountry('US','GB','Asia/Tokyo','en-US',{ US: {mode:'closed'} }), 'GB')
  assert.equal(guessCountry(null,null,'Asia/Tokyo','en-US',{}), 'JP')
  assert.equal(guessCountry(null,null,null,'xx',{}), 'GB')
  assert.match(localPrice('9.90','JPY',200),/1,980$/)
  assert.match(localPrice('9.90','USD',1.25),/12.38$/)
})

test('invalid currencies, UK overrides, negative rates and malformed prices cannot be published', async () => {
  const rule = { mode: 'custom', free: true, threshold: '49', shipping: '5.90' }
  const model = { rules: { FR: rule }, manual: { EUR: '1.2' } }
  assert.equal(validMarkets(model),true)
  for (const patch of [{manual:{GBP:'1.1'}},{manual:{USD:'0'}},{manual:{XYZ:'1'}},{rules:{GB:rule}},
    {rules:{DE:{...rule,shipping:'-1'}}},{rules:{US:{...rule,threshold:'3.111'}}},{rules:{FR:{...rule,mode:'test'}}}]) {
    assert.equal(validMarkets({...model,...patch}),false)
  }
  const routes = loadPaymentModule('app/api/admin/markets/route.js', { verifyAdmin: async () => null }, '({GET,POST})')
  assert.equal((await routes.GET()).status,401)
  assert.equal((await routes.POST()).status,401)
})

test('daily reference refresh keeps last complete rates on partial responses and coalesces concurrent reads', async () => {
  const day = new Date().toISOString().slice(0,10)
  let writes = 0, reads = 0
  const previous = { checked: 1, dates: {}, rates: { USD: 1.2 } }
  const from = () => ({ select(){return this}, in:async()=>({data:[{key:markets.fxKey,value:JSON.stringify(previous)}]}),
    upsert:async()=>{writes++;return {}} })
  const setup = partial => loadPaymentModule('lib/market-server.js', {
    ...markets, readShippingSettings, shippingSettingsFromApi, db: { from },
    fetch: async () => { reads++; return Response.json(foreignCurrencies.slice(partial ? 1 : 0).map(quote=>({base:'GBP',quote,date:day,rate:2}))) },
  }, 'markets')
  assert.equal((await setup(true)()).rates.USD,1.2)
  assert.equal(writes,0)
  const run = setup(false)
  const results = await Promise.all([run(),run()])
  assert.equal(results[1].rates.USD,2)
  assert.equal(writes,1)
  assert.equal(reads,2)
})

test('corrupted reference rates leave GBP delivery available', async () => {
  const db = { from: () => ({ select(){return this}, in:async()=>({data:[
    {key:markets.fxKey,value:'{'},{key:'shipping_rate',value:'5.90'},
  ]}) }) }
  const result = await readShippingSettings(db, undefined, 'US', 'USD')
  assert.equal(result.settings.shipping_rate,'5.90')
  assert.equal(result.quote,null)
})
