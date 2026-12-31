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

test('multi-currency settlement rounds shipping up to .90, free thresholds up to 9, handles zero-decimal JPY and PayPal fallbacks', () => {
  const {
    convertShippingRateMinor, convertFreeThresholdMinor, calculateSettlementTotals,
    settlementCurrencyFor, orderExpectedSettlement,
  } = markets

  // GBP stays exact
  assert.equal(convertShippingRateMinor('5.90', 'GBP', 1), 590)
  assert.equal(convertFreeThresholdMinor('49.00', 'GBP', 1), 4900)
  assert.equal(convertShippingRateMinor('0', 'USD', 1.28), 0)

  // USD at 1.2786: £5.90 -> $7.54 -> $7.90; £49 -> $62.65 -> $69.00
  assert.equal(convertShippingRateMinor('5.90', 'USD', 1.2786), 790)
  assert.equal(convertFreeThresholdMinor('49.00', 'USD', 1.2786), 6900)

  // EUR at 1.1955: £5.90 -> €7.05 -> €7.90; £49 -> €58.58 -> €59.00
  assert.equal(convertShippingRateMinor('5.90', 'EUR', 1.1955), 790)
  assert.equal(convertFreeThresholdMinor('49.00', 'EUR', 1.1955), 5900)

  // Boundary values already ending in .90 or 9 stay put; 1 cent above steps up
  assert.equal(convertShippingRateMinor('7.90', 'USD', 1), 790)
  assert.equal(convertShippingRateMinor('7.91', 'USD', 1), 890)
  assert.equal(convertFreeThresholdMinor('59.00', 'EUR', 1), 5900)
  assert.equal(convertFreeThresholdMinor('59.01', 'EUR', 1), 6900)

  // Zero-decimal JPY at 207.08: £5.90 -> ¥1,222 -> ¥1,290; £49 -> ¥10,147 -> ¥10,900
  assert.equal(convertShippingRateMinor('5.90', 'JPY', 207.08), 1290)
  assert.equal(convertFreeThresholdMinor('49.00', 'JPY', 207.08), 10900)

  // PayPal falls back to GBP for CNY / AED while Stripe settles natively
  assert.equal(settlementCurrencyFor('CNY', 8.55, 'stripe'), 'CNY')
  assert.equal(settlementCurrencyFor('CNY', 8.55, 'paypal'), 'GBP')
  assert.equal(settlementCurrencyFor('AED', 4.7, 'paypal'), 'GBP')
  assert.equal(settlementCurrencyFor('USD', 1.28, 'paypal'), 'USD')

  // Full settlement calculation below and above free threshold
  const shippingSettings = { shippingRate: '5.90', freeShippingThreshold: '49.00', freeShippingEnabled: true }
  const usdBelow = calculateSettlementTotals({
    linePenceList: [2000, 2000], subtotalGbp: '40.00', shippingSettings, currency: 'USD', rate: 1.2786,
  })
  assert.equal(usdBelow.settlementCurrency, 'USD')
  assert.equal(usdBelow.subtotalMinor, 5114) // 2557 + 2557
  assert.equal(usdBelow.freeShipping, false)
  assert.equal(usdBelow.shippingMinor, 790)
  assert.equal(usdBelow.totalMinor, 5904)
  assert.equal(usdBelow.settlementTotal, '59.04')
  assert.equal(usdBelow.amountToFreeShippingMinor, 1786) // 6900 - 5114

  const usdAbove = calculateSettlementTotals({
    linePenceList: [5500], subtotalGbp: '55.00', shippingSettings, currency: 'USD', rate: 1.2786,
  })
  assert.equal(usdAbove.freeShipping, true)
  assert.equal(usdAbove.shippingMinor, 0)
  assert.equal(usdAbove.totalMinor, 7032)

  const jpyOrder = calculateSettlementTotals({
    linePenceList: [1990], subtotalGbp: '19.90', shippingSettings, currency: 'JPY', rate: 207.08,
  })
  assert.equal(jpyOrder.settlementCurrency, 'JPY')
  assert.equal(jpyOrder.minorUnits, 0)
  assert.equal(jpyOrder.shippingMinor, 1290)
  assert.equal(jpyOrder.settlementTotal, String(jpyOrder.totalMinor))

  // Legacy GBP orders vs native multi-currency orders
  assert.deepEqual(orderExpectedSettlement({ total_gbp: '24.90' }), { currency: 'GBP', amountMinor: 2490, total: '24.90' })
  assert.deepEqual(
    orderExpectedSettlement({ total_gbp: '45.90', settlement_currency: 'USD', settlement_amount_minor: 5904, settlement_total: '59.04' }),
    { currency: 'USD', amountMinor: 5904, total: '59.04' },
  )
})

test('admin order formatters and order/slip/recovery screens display multi-currency settlement cleanly', async () => {
  const fs = require('node:fs')
  const path = require('node:path')
  const fmt = await import('../admin/lib/format.js')

  const gbpOrder = { total_gbp: 45.9, subtotal_gbp: 40, shipping_gbp: 5.9, discount_gbp: 0, settlement_currency: 'GBP' }
  assert.equal(fmt.orderCurrency(gbpOrder), 'GBP')
  assert.equal(fmt.hasForeignSettlement(gbpOrder), false)
  assert.equal(fmt.orderSettledMoney(gbpOrder, 'total'), '£45.90')
  assert.equal(fmt.orderDualMoney(gbpOrder, 'total'), '£45.90')
  assert.equal(fmt.fxRateLabel(gbpOrder), '')

  const usdOrder = {
    subtotal_gbp: 40, discount_gbp: 4, shipping_gbp: 5.9, total_gbp: 41.9,
    settlement_currency: 'USD', settlement_subtotal: 51.14, settlement_discount: 5.11,
    settlement_shipping: 7.9, settlement_total: 53.93, fx_rate_snapshot: 1.2786,
  }
  assert.equal(fmt.orderCurrency(usdOrder), 'USD')
  assert.equal(fmt.hasForeignSettlement(usdOrder), true)
  assert.equal(fmt.orderSettledMoney(usdOrder, 'total'), 'USD\u00a053.93')
  assert.equal(fmt.orderDualMoney(usdOrder, 'total'), 'USD\u00a053.93 (£41.90)')
  assert.equal(fmt.fxRateLabel(usdOrder), '1 GBP = 1.2786 USD')

  const jpyOrder = {
    subtotal_gbp: 40, discount_gbp: 0, shipping_gbp: 5.9, total_gbp: 45.9,
    settlement_currency: 'JPY', settlement_subtotal: 8283, settlement_discount: 0,
    settlement_shipping: 1290, settlement_total: 9573, fx_rate_snapshot: 207.08,
  }
  assert.equal(fmt.orderSettledMoney(jpyOrder, 'total'), 'JPY\u00a09,573')
  assert.equal(fmt.minorCurrencyMoney(9573, 'JPY'), 'JPY\u00a09,573')
  assert.equal(fmt.minorCurrencyMoney(5393, 'USD'), 'USD\u00a053.93')

  const read = rel => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8')
  const listSrc = read('admin/pages/orders/OrdersList.jsx')
  assert.match(listSrc, /Settlement Currency/)
  assert.match(listSrc, /orderSettledMoney\(o, 'total'\)/)
  assert.match(listSrc, /orderDualMoney\(order, 'total'\)/)

  const detailSrc = read('admin/pages/orders/OrderDetail.jsx')
  assert.match(detailSrc, /结算币种/)
  assert.match(detailSrc, /下单汇率/)
  assert.match(detailSrc, /const refundAmountLabel = orderDualMoney\(order, 'total'\)/)

  const slipsSrc = read('admin/pages/orders/PrintSlips.jsx')
  assert.match(slipsSrc, /隐藏金额（礼品单）/)
  assert.match(slipsSrc, /Total Paid \(\{settledCurr\}\)/)
  assert.match(slipsSrc, /orderSettledMoney\(o, 'total'\)/)

  const recoverySrc = read('admin/pages/settings/PaymentRecovery.jsx')
  assert.match(recoverySrc, /minorCurrencyMoney\(row\.amount_pence, row\.currency \|\| 'GBP', row\.provider\)/)
  assert.match(recoverySrc, /orderDualMoney\(row\.orders, 'total'\)/)
})
