const { test } = require('node:test')
const assert = require('node:assert/strict')
const { loadPaymentModule } = require('./helpers/load-payment-module.cjs')
const { listCoupons, orderStats } = loadPaymentModule('admin/api/coupons.js', {}, '({ listCoupons, orderStats })')

test('archive only exhausted welcome codes and mask the recipient, including in email searches', () => {
  const code = 'OSR-K8XM7PR4'
  const rows = [
    {code, description:'Welcome discount for test@example.com', uses_count:1,max_uses:1,active:true},
    {code:'SALE', uses_count:1, max_uses:2,active:true},
    {code:'OLD', expires_at:'2020-01-01',active:true},
  ]
  const list = (filter,q='') => listCoupons(rows,new Set([code]),filter,q)
  assert.deepEqual(list('current').summary,{total:3,valid:1,uses:2,archived:1})
  assert.deepEqual(list('current').coupons.map(c=>c.code),['SALE','OLD'])
  assert.equal(list('marketing').coupons.length,2)
  assert.equal(list('used').coupons.length,2)
  assert.equal(list('expired').coupons.length,1)
  assert.equal(list('archived').coupons[0].code,code)
  assert.equal(list('all').coupons.length,3)
  assert.equal(list('auto','osrk8xm').coupons.length,1)
  const found = list('current','TEST@example.com')
  assert.equal(found.coupons[0].maskedEmail,'t***@example.com')
  assert.ok(!JSON.stringify(found).includes('test@example.com'))
  rows[0].description = 'Welcome discount（客户已删除）'
  assert.equal(list('all','test@example.com').coupons.length,0)
})

test('only paid, shipped and delivered orders contribute to totals', () => {
  const orders = ['paid','shipped','delivered','pending','cancelled','refunded'].map(status=>({status,total_gbp:'10.01',discount_gbp:'0.10'}))
  assert.deepEqual(orderStats(orders),{paid:3,sales:30.03,discounts:0.3})
})

test('email carries code as a fragment and keeps the delivery key', async () => {
  let email
  const send = loadPaymentModule('app/api/verify-email/route.js', {
    sendEmail: async msg => { email = msg }, unsubscribeFooter: () => '',
    prepareUnsubscribeLinks: async () => ({ token: 't'.repeat(64), pageUrl: '', apiUrl: '', headers: {} }),
  }, 'sendCouponEmail')
  await send('example@example.com','OSR-K8XM7PR4')
  assert.match(email.html,/collections#osr-promo=OSR-K8XM7PR4/)
  assert.match(email.html,/translate="no"[^>]*>OSR-K8XM7PR4/)
  assert.equal(email.deliveryKey,'welcome/OSR-K8XM7PR4')
})
