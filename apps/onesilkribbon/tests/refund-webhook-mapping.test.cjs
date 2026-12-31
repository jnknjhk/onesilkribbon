const { loadPaymentModule } = require('./helpers/load-payment-module.cjs')
const { test } = require('node:test')
const assert = require('node:assert/strict')
const load = loadPaymentModule

test('a Stripe refund delivered before the payment webhook maps through PaymentIntent metadata', async () => {
  const refunds = []
  const event = {
    type: 'refund.created',
    data: { object: { id: 're_early', status: 'succeeded', payment_intent: 'pi_early', amount: 2000, currency: 'gbp' } },
  }
  const supabaseAdmin = { from(table) {
    const filters = {}
    const q = {
      select: () => q,
      eq: (column, value) => { filters[column] = value; return q },
      maybeSingle: async () => {
        if (table === 'payment_receipts') return { data: null, error: null }
        if (table === 'orders') {
          return { data: filters.order_number === 'OSR-EARLY'
            ? { order_number: 'OSR-EARLY', total_gbp: 20, status: 'pending', payment_method: 'stripe' }
            : null, error: null }
        }
        return { data: null, error: null }
      },
    }
    return q
  } }
  const Stripe = class {
    constructor() { this.webhooks = { constructEvent: () => event }; this.paymentIntents = { retrieve: async () => ({ id: 'pi_early', metadata: { orderNumber: 'OSR-EARLY' } }) } }
  }
  const POST = load('app/api/stripe/webhook/route.js', {
    Stripe, supabaseAdmin, errorResponse: (err, options) => Response.json({ error: err.message }, { status: options.status }),
    recordExternalRefund: async input => { refunds.push(input) },
    recordPayment: async () => {}, completeOrder: async () => {}, deliverNotifications: async () => {},
    stripeProviderScope: () => '0'.repeat(64), mapStripeDispute: () => ({}), recordAndNotifyDispute: async () => {},
    prepareOrder: async () => {},
  }, 'POST')
  const response = await POST({ text: async () => '', headers: new Headers({ 'stripe-signature': 'sig' }) })
  assert.equal(response.status, 200)
  assert.equal(refunds.length, 1)
  assert.equal(refunds[0].orderNumber, 'OSR-EARLY')
  assert.equal(refunds[0].refundId, 're_early')
  assert.equal(refunds[0].amountPence, 2000)
})

function paypalWebhookHarness({ event, lookup, session = null, order = null }) {
  const refunds = []
  const supabaseAdmin = { from(table) {
    const filters = {}
    const q = {
      select: () => q,
      eq: (column, value) => { filters[column] = value; return q },
      maybeSingle: async () => {
        if (table === 'payment_receipts') return { data: null, error: null }
        if (table === 'paypal_sessions') {
          return { data: session && filters.paypal_order_id === session.paypal_order_id ? session : null, error: null }
        }
        if (table === 'orders') {
          if (filters.order_number) return { data: order && filters.order_number === order.order_number ? order : null, error: null }
          if (filters.payment_intent_id) return { data: order && filters.payment_intent_id === order.payment_intent_id ? order : null, error: null }
        }
        return { data: null, error: null }
      },
    }
    return q
  } }
  const fetch = async url => {
    const target = String(url)
    if (target.endsWith('/v1/oauth2/token')) return Response.json({ access_token: 'token' })
    if (target.includes('/v1/notifications/verify-webhook-signature')) {
      return Response.json({ verification_status: 'SUCCESS' })
    }
    if (target.includes('/v2/payments/captures/')) return lookup()
    return Response.json({})
  }
  const POST = load('app/api/paypal/webhook/route.js', {
    supabaseAdmin, fetch,
    errorResponse: (err, options) => Response.json({ error: err.message }, { status: options.status }),
    recordExternalRefund: async input => { refunds.push(input) },
    recoverPayPal: async () => {}, mapPayPalDispute: () => ({}), recordAndNotifyDispute: async () => {},
    process: { env: { PAYPAL_MODE: 'sandbox', PAYPAL_WEBHOOK_ID: 'wh', NEXT_PUBLIC_PAYPAL_CLIENT_ID: 'id', PAYPAL_SECRET: 'secret' } },
  }, 'POST')
  const headers = new Headers({
    'paypal-auth-algo': 'SHA256withRSA', 'paypal-cert-url': 'https://api.sandbox.paypal.com/v1/notifications/certs/CERT-1',
    'paypal-transmission-id': 't', 'paypal-transmission-sig': 's', 'paypal-transmission-time': new Date().toISOString(),
  })
  return {
    refunds,
    async send() { return POST({ json: async () => event, headers }) },
  }
}

const unmatchedRefundEvent = {
  event_type: 'PAYMENT.CAPTURE.REFUNDED',
  resource: {
    id: 'PP-REFUND-LOOKUP', status: 'COMPLETED',
    amount: { value: '20.00', currency_code: 'GBP' },
    // No related order id: the route must look the capture up.
    supplementary_data: { related_ids: { capture_id: 'CAP-LOOKUP' } },
  },
}

const matchedOrder = {
  order_number: 'OSR-LOOKUP', total_gbp: '20.00', status: 'pending', payment_method: 'paypal',
}

test('a PayPal refund capture lookup timeout is retryable, not acknowledged', async () => {
  const h = paypalWebhookHarness({
    event: unmatchedRefundEvent,
    lookup: async () => { throw new Error('socket timeout') },
    session: { order_number: 'OSR-LOOKUP', paypal_order_id: 'PP-LOOKUP' },
    order: matchedOrder,
  })
  const response = await h.send()
  assert.equal(response.status, 503)
  assert.equal(h.refunds.length, 0)
})

test('a PayPal refund capture lookup with a server error is retryable', async () => {
  const h = paypalWebhookHarness({
    event: unmatchedRefundEvent,
    lookup: async () => new Response('{}', { status: 500 }),
    session: { order_number: 'OSR-LOOKUP', paypal_order_id: 'PP-LOOKUP' },
    order: matchedOrder,
  })
  const response = await h.send()
  assert.equal(response.status, 503)
  assert.equal(h.refunds.length, 0)
})

test('a PayPal refund capture lookup with a client error other than 404 stays retryable', async () => {
  const h = paypalWebhookHarness({
    event: unmatchedRefundEvent,
    lookup: async () => new Response('{}', { status: 400 }),
    session: { order_number: 'OSR-LOOKUP', paypal_order_id: 'PP-LOOKUP' },
    order: matchedOrder,
  })
  const response = await h.send()
  assert.equal(response.status, 503)
  assert.equal(h.refunds.length, 0)
})

test('an invalid PayPal refund capture response stays retryable', async () => {
  const h = paypalWebhookHarness({
    event: unmatchedRefundEvent,
    lookup: async () => new Response('not json', { status: 200 }),
    session: { order_number: 'OSR-LOOKUP', paypal_order_id: 'PP-LOOKUP' },
    order: matchedOrder,
  })
  const response = await h.send()
  assert.equal(response.status, 503)
  assert.equal(h.refunds.length, 0)
})

test('a capture the provider reports as missing is safely ignored as unrelated', async () => {
  const h = paypalWebhookHarness({
    event: unmatchedRefundEvent,
    lookup: async () => new Response('{}', { status: 404 }),
  })
  const response = await h.send()
  assert.equal(response.status, 200)
  assert.equal(h.refunds.length, 0)
})

test('a retry after a lookup failure records the refund once the capture maps to our order', async () => {
  let calls = 0
  const h = paypalWebhookHarness({
    event: unmatchedRefundEvent,
    lookup: async () => {
      calls++
      if (calls === 1) throw new Error('socket timeout')
      return Response.json({
        id: 'CAP-LOOKUP',
        status: 'REFUNDED',
        amount: { value: '20.00', currency_code: 'GBP' },
        supplementary_data: { related_ids: { order_id: 'PP-LOOKUP' } },
      })
    },
    session: { order_number: 'OSR-LOOKUP', paypal_order_id: 'PP-LOOKUP' },
    order: matchedOrder,
  })

  assert.equal((await h.send()).status, 503)
  assert.equal(h.refunds.length, 0)

  assert.equal((await h.send()).status, 200)
  assert.equal(h.refunds.length, 1)
  assert.equal(h.refunds[0].orderNumber, 'OSR-LOOKUP')
  assert.equal(h.refunds[0].refundId, 'PP-REFUND-LOOKUP')
  assert.equal(h.refunds[0].paymentId, 'CAP-LOOKUP')
  assert.equal(h.refunds[0].amountPence, 2000)
  assert.equal(h.refunds[0].full, true)
})

test('a capture with no related order id is not acknowledged without evidence', async () => {
  const h = paypalWebhookHarness({
    event: unmatchedRefundEvent,
    lookup: async () => Response.json({
      id: 'CAP-LOOKUP', status: 'REFUNDED',
      amount: { value: '20.00', currency_code: 'GBP' },
      supplementary_data: { related_ids: {} },
    }),
  })
  const response = await h.send()
  assert.equal(response.status, 503)
  assert.equal(h.refunds.length, 0)
})

test('a capture mapped to a PayPal order with no local checkout is confirmed unrelated', async () => {
  const h = paypalWebhookHarness({
    event: unmatchedRefundEvent,
    lookup: async () => Response.json({
      id: 'CAP-LOOKUP', status: 'REFUNDED',
      amount: { value: '20.00', currency_code: 'GBP' },
      supplementary_data: { related_ids: { order_id: 'PP-NOT-OURS' } },
    }),
    session: null,
    order: null,
  })
  const response = await h.send()
  assert.equal(response.status, 200)
  assert.equal(h.refunds.length, 0)
})

test('duplicate PayPal refund callbacks keep the same canonical refund id', async () => {
  const h = paypalWebhookHarness({
    event: unmatchedRefundEvent,
    lookup: async () => Response.json({
      id: 'CAP-LOOKUP', status: 'REFUNDED',
      amount: { value: '20.00', currency_code: 'GBP' },
      supplementary_data: { related_ids: { order_id: 'PP-LOOKUP' } },
    }),
    session: { order_number: 'OSR-LOOKUP', paypal_order_id: 'PP-LOOKUP' },
    order: matchedOrder,
  })
  assert.equal((await h.send()).status, 200)
  assert.equal((await h.send()).status, 200)
  assert.equal(h.refunds.length, 2)
  assert.equal(h.refunds[0].refundId, h.refunds[1].refundId)
})

test('a PayPal capture refund delivered before capture finalization maps through the checkout session', async () => {
  const refunds = []
  const event = {
    event_type: 'PAYMENT.CAPTURE.REFUNDED',
    resource: {
      id: 'PP-REFUND-1', status: 'COMPLETED',
      amount: { value: '25.00', currency_code: 'GBP' },
      supplementary_data: { related_ids: { capture_id: 'CAP-EARLY', order_id: 'PP-ORDER-EARLY' } },
    },
  }
  const supabaseAdmin = { from(table) {
    const filters = {}
    const q = {
      select: () => q,
      eq: (column, value) => { filters[column] = value; return q },
      maybeSingle: async () => {
        if (table === 'payment_receipts') return { data: null, error: null }
        if (table === 'paypal_sessions') return { data: { order_number: 'OSR-PP-EARLY' }, error: null }
        if (table === 'orders') {
          return { data: filters.order_number === 'OSR-PP-EARLY'
            ? { order_number: 'OSR-PP-EARLY', total_gbp: '25.00', status: 'pending', payment_method: 'paypal' }
            : null, error: null }
        }
        return { data: null, error: null }
      },
    }
    return q
  } }
  const fetch = async url => {
    if (String(url).endsWith('/v1/oauth2/token')) return Response.json({ access_token: 'token' })
    if (String(url).includes('/v1/notifications/verify-webhook-signature')) return Response.json({ verification_status: 'SUCCESS' })
    return Response.json({})
  }
  const POST = load('app/api/paypal/webhook/route.js', {
    supabaseAdmin, fetch,
    errorResponse: (err, options) => Response.json({ error: err.message }, { status: options.status }),
    recordExternalRefund: async input => { refunds.push(input) },
    recoverPayPal: async () => {}, mapPayPalDispute: () => ({}), recordAndNotifyDispute: async () => {},
    process: { env: { PAYPAL_MODE: 'sandbox', PAYPAL_WEBHOOK_ID: 'wh', NEXT_PUBLIC_PAYPAL_CLIENT_ID: 'id', PAYPAL_SECRET: 'secret' } },
  }, 'POST')
  const headers = new Headers({
    'paypal-auth-algo': 'SHA256withRSA', 'paypal-cert-url': 'https://api.sandbox.paypal.com/v1/notifications/certs/CERT-1',
    'paypal-transmission-id': 't', 'paypal-transmission-sig': 's', 'paypal-transmission-time': new Date().toISOString(),
  })
  const response = await POST({ json: async () => event, headers })
  assert.equal(response.status, 200)
  assert.equal(refunds.length, 1)
  assert.equal(refunds[0].orderNumber, 'OSR-PP-EARLY')
  assert.equal(refunds[0].refundId, 'PP-REFUND-1')
  assert.equal(refunds[0].amountPence, 2500)
})

test('a partial PayPal refund with a larger running total keeps the real id and one checkpoint', async () => {
  const h = paypalWebhookHarness({
    event: {
      event_type: 'PAYMENT.CAPTURE.REFUNDED',
      resource: {
        id: 'PP-REFUND-B', status: 'COMPLETED',
        amount: { value: '10.00', currency_code: 'GBP' },
        seller_payable_breakdown: {
          total_refunded_amount: { value: '20.00', currency_code: 'GBP' },
        },
        supplementary_data: { related_ids: { capture_id: 'CAP-TWO', order_id: 'PP-TWO' } },
      },
    },
    lookup: async () => Response.json({}),
    session: { order_number: 'OSR-TWO', paypal_order_id: 'PP-TWO' },
    order: { order_number: 'OSR-TWO', total_gbp: '20.00', status: 'paid', payment_method: 'paypal' },
  })
  assert.equal((await h.send()).status, 200)
  assert.equal(h.refunds.length, 2)
  assert.equal(h.refunds[0].refundId, 'PP-REFUND-B')
  assert.equal(h.refunds[0].amountPence, 1000)
  // The provider's running total already proves the order is fully refunded.
  assert.equal(h.refunds[0].full, true)
  assert.equal(h.refunds[1].refundId, 'CAP-TWO:recovered:2000')
  assert.equal(h.refunds[1].amountPence, 2000)
  assert.equal(h.refunds[1].full, true)
  assert.equal(h.refunds[1].evidence.recovered_from, 'capture')
})

function stripeRetrieveHarness(retrieve) {
  const refunds = []
  const event = {
    type: 'refund.created',
    data: { object: { id: 're_lookup', status: 'succeeded', payment_intent: 'pi_lookup', amount: 2000, currency: 'gbp' } },
  }
  const supabaseAdmin = { from() {
    const q = {
      select: () => q,
      eq: () => q,
      maybeSingle: async () => ({ data: null, error: null }),
    }
    return q
  } }
  const Stripe = class {
    constructor() {
      this.webhooks = { constructEvent: () => event }
      this.paymentIntents = { retrieve }
    }
  }
  const POST = load('app/api/stripe/webhook/route.js', {
    Stripe, supabaseAdmin,
    errorResponse: (err, options) => Response.json({ error: err.message }, { status: options.status }),
    recordExternalRefund: async input => { refunds.push(input) },
    recordPayment: async () => {}, completeOrder: async () => {}, deliverNotifications: async () => {},
    stripeProviderScope: () => '0'.repeat(64), mapStripeDispute: () => ({}), recordAndNotifyDispute: async () => {},
    prepareOrder: async () => {},
  }, 'POST')
  return {
    refunds,
    send: () => POST({ text: async () => '', headers: new Headers({ 'stripe-signature': 'sig' }) }),
  }
}

test('a transient PaymentIntent lookup failure keeps the Stripe refund retryable', async () => {
  const h = stripeRetrieveHarness(async () => {
    const error = new Error('Stripe timeout')
    error.statusCode = 500
    throw error
  })
  const response = await h.send()
  assert.equal(response.status, 503)
  assert.equal(h.refunds.length, 0, 'no refund is recorded before the lookup succeeds')
})

test('a missing PaymentIntent is acknowledged without inventing a refund', async () => {
  const h = stripeRetrieveHarness(async () => {
    const error = new Error('No such payment_intent')
    error.statusCode = 404
    error.code = 'resource_missing'
    throw error
  })
  const response = await h.send()
  assert.equal(response.status, 200)
  assert.equal(h.refunds.length, 0)
})

test('a PayPal capture reversal is stored once as a cumulative full-refund checkpoint', async () => {
  const h = paypalWebhookHarness({
    event: {
      event_type: 'PAYMENT.CAPTURE.REVERSED',
      resource: {
        id: 'PP-REVERSAL',
        status: 'REVERSED',
        amount: { value: '20.00', currency_code: 'GBP' },
        supplementary_data: { related_ids: { capture_id: 'CAP-REV' } },
      },
    },
    lookup: async () => Response.json({}),
    order: {
      order_number: 'OSR-REVERSED', total_gbp: '20.00', status: 'paid',
      payment_method: 'paypal', payment_intent_id: 'CAP-REV',
    },
  })
  assert.equal((await h.send()).status, 200)
  assert.equal(h.refunds.length, 1)
  assert.equal(h.refunds[0].refundId, 'CAP-REV:recovered:2000')
  assert.equal(h.refunds[0].amountPence, 2000)
  assert.equal(h.refunds[0].full, true)
  assert.equal(h.refunds[0].evidence.recovered_from, 'capture')
  assert.equal(h.refunds[0].evidence.capture_status, 'REVERSED')
})
