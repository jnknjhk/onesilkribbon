const fs = require('node:fs')
const path = require('node:path')

const read = file => fs.readFileSync(path.join(__dirname, '../..', file), 'utf8')

function evaluate(source, bindings, result) {
  const body = source
    .replace(/^import .*$/gm, '')
    .replace(/^export (?=const |function |async function)/gm, '')
  return new Function(...Object.keys(bindings), body + `\nreturn ${result}`)(...Object.values(bindings))
}

function loadPaymentModule(file, bindings, result = 'POST') {
  const source = read(file)
  const shared = {}
  if (source.includes("from '@/lib/paypal-api'")) {
    Object.assign(shared, evaluate(read('lib/paypal-api.js'), {
      process: bindings.process ?? process,
      fetch: bindings.fetch ?? (() => { throw new Error('Missing PayPal fetch mock') }),
    }, '({ PAYPAL_BASE, getPayPalToken })'))
  }
  if (/from ['"](?:@\/lib\/|\.\/)checkout-conflicts['"]/.test(source)) {
    Object.assign(shared, evaluate(read('lib/checkout-conflicts.js'), {},
      '({ checkoutInProgress, checkoutAlreadyCompleted, checkoutRestarted, invalidCheckoutDetails, checkoutStockChanged })'))
  }
  if (source.includes("from '@/lib/checkout-requests'") && source.includes('priceCheckout')) {
    shared.priceCheckout = evaluate(read('lib/checkout-requests.js'), bindings, 'priceCheckout')
  }
  if (source.includes("from '@/lib/checkout-cancel-response'")) {
    Object.assign(shared, evaluate(read('lib/checkout-cancel-response.js'), bindings,
      '({ checkoutCancelOrder, checkoutCancelRedirect })'))
  }
  if (source.includes("from '@/lib/checkout-budget'")) {
    shared.consumeCheckoutBudget = bindings.consumeCheckoutBudget || (async () => null)
  }
  if (source.includes("from '@/lib/google-feed'")) {
    Object.assign(shared, evaluate(read('lib/google-feed.js'), bindings,
      '({ FEED_SITE_URL, FEED_BRAND, xmlEscape, readFeedActiveProducts, readFeedActiveSkus, buildFeedXml, emptyFeedResponse })'))
  }
  return evaluate(source, { ...shared, ...bindings }, result)
}

module.exports = { loadPaymentModule }
