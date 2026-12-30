import Stripe from 'stripe'
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { gbpToPence } from '@/lib/pricing'
import { getAuthUser } from '@osr/core/lib/get-auth-user'
import { errorResponse } from '@osr/core/lib/api-error'
import { saveCheckoutDetailsToAccount } from '@/lib/user-records'
import { newOrderNumber, orderRecord } from '@/lib/payment-orders'
import { checkoutForm } from '@/lib/checkout-form'
import { createCancelProof } from '@/lib/payment-proof'
import { releaseFailedStripeCreation, refreshCheckoutReservations, prepareStripeOrder, beginStripeCreation, recoverStripeCheckout } from '@/lib/stripe-reservations'
import { claimCheckout, saveCheckoutReply, discardUnusedCheckoutClaim, assertCheckoutClaim, priceCheckout } from '@/lib/checkout-requests'
import { consumeCheckoutBudget } from '@/lib/checkout-budget'
import { publicOrigin } from '@/lib/public-origin'
import { checkoutInProgress, checkoutAlreadyCompleted, checkoutRestarted, invalidCheckoutDetails, checkoutStockChanged } from '@/lib/checkout-conflicts'

function paymentOrigin(req) {
  if (typeof publicOrigin === 'function' && typeof req?.headers?.get === 'function') {
    try { return publicOrigin(req).replace(/\/+$/, '') } catch {}
  }
  const configured = process.env.NEXT_PUBLIC_SITE_URL || 'https://onesilkribbon.com'
  try { return new URL(configured).origin } catch { return 'https://onesilkribbon.com' }
}

export async function POST(req) {
  let orderNumber, stripe, session
  let prepared = false, attempted = false
  let claimKey, preparationStarted = false, boundReply = false, recovering = false, pricingContext = null
  try {
    const { items, form: rawForm, coupon, totals: reviewedTotals, requestKey, attribution } = (await req.json()) || {}
    const form = checkoutForm(rawForm)
    const user = await getAuthUser(req)
    const budgetResponse = await consumeCheckoutBudget({ req, form, user })
    if (budgetResponse) return budgetResponse
    await refreshCheckoutReservations()
    const userId = user?.id
    orderNumber = newOrderNumber()
    let claim = await claimCheckout({ provider: 'stripe', requestKey, form, items, coupon, reviewedTotals, userId, orderNumber })
    if (claim.response) return claim.response
    claimKey = claim.key

    if (claim.recover) {
      // A previous attempt created (or may have created) a provider session but
      // never stored its reply. Reuse that session, or release an unusable one
      // before starting a fresh checkout.
      recovering = true
      const outcome = await recoverStripeCheckout(claim.recover.orderNumber)
      if (outcome.status === 'open') {
        const reply = { url: outcome.url, sessionId: outcome.sessionId }
        await saveCheckoutReply(claimKey, claim.recover.orderNumber, reply, outcome.expiresAt)
        await saveCheckoutDetailsToAccount({ userId, form })
        return Response.json(reply)
      }
      if (['paid', 'shipped', 'delivered', 'refunded'].includes(outcome.status)) return checkoutAlreadyCompleted()
      if (outcome.status !== 'restart') return checkoutInProgress()
      orderNumber = newOrderNumber()
      claim = await claimCheckout({ provider: 'stripe', requestKey, form, items, coupon, reviewedTotals, userId, orderNumber })
      if (claim.response) return claim.response
      claimKey = claim.key
      recovering = false
    }

    const { response, lineItems, totals } = await priceCheckout({ items, coupon, reviewedTotals, country: form.country, provider: 'stripe' })
    if (response) return response
    pricingContext = {
      items,
      country: form.country,
      couponCode: totals.couponCode || coupon?.code || '',
      displayCurrency: reviewedTotals?.settlementCurrency || reviewedTotals?.displayCurrency || totals.settlementCurrency,
    }
    // Never prepare after losing the claim (another tab/retry may own it now).
    if (!await assertCheckoutClaim(claimKey, orderNumber)) {
      const err = new Error('Checkout restarted'); err.code = 'CHECKOUT_RESTARTED'; throw err
    }
    // The order, every item, and its recovery snapshot commit BEFORE a payable URL exists.
    // Leave headroom above Stripe's 30-minute minimum for DB/network latency.
    const expiresAt = Math.floor(Date.now() / 1000) + 45 * 60
    preparationStarted = true
    await prepareStripeOrder(orderRecord({ orderNumber, form, totals, userId: user?.id, provider: 'stripe' }), lineItems, expiresAt)
    prepared = true
    // Do not turn a first-response timeout into a later 4xx that appears definitive.
    // Ambiguous creation is recovered through the saved attempt/provider lookup.
    stripe = new Stripe(process.env.STRIPE_SECRET_KEY, { timeout: 15000, maxNetworkRetries: 0 })
    // Preparation can be slow; re-assert ownership before starting the provider
    // call so a request that lost its claim cannot create a second payable session.
    if (!await assertCheckoutClaim(claimKey, orderNumber)) {
      const err = new Error('Checkout restarted'); err.code = 'CHECKOUT_RESTARTED'; throw err
    }
    await beginStripeCreation(orderNumber)
    attempted = true
    const stripeCurrency = String(totals.settlementCurrency || 'GBP').toLowerCase()
    const stripeAmount = Number.isSafeInteger(totals.settlementAmountMinor) && totals.settlementAmountMinor > 0
      ? totals.settlementAmountMinor
      : gbpToPence(totals.total)
    session = await stripe.checkout.sessions.create({
      // Omit payment_method_types so Stripe Checkout dynamically enables every
      // Dashboard-configured method eligible for the session currency (Cards,
      // Apple Pay, Google Pay, Link, Klarna, iDEAL, Bancontact, etc.).
      mode: 'payment', customer_email: form.email,
      expires_at: expiresAt,
      line_items: [{ price_data: { currency: stripeCurrency, unit_amount: stripeAmount,
        product_data: { name: 'One Silk Ribbon Order',
          description: lineItems.map(i => i.unit === 'm' && i.skuDesc
            ? `${i.name} — ${i.skuDesc}`
            : `${i.name} ×${i.qty}`).join(', ').slice(0, 500) } }, quantity: 1 }],
      success_url: `${paymentOrigin(req)}/api/payment-confirmation?order=${orderNumber}&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${paymentOrigin(req)}/api/stripe/cancel?order=${encodeURIComponent(orderNumber)}&proof=${encodeURIComponent(createCancelProof(orderNumber))}`,
      metadata: { orderNumber, couponCode: totals.couponCode || '', settlementCurrency: stripeCurrency.toUpperCase() },
      payment_intent_data: { metadata: { orderNumber } },
    }, { idempotencyKey: `checkout/${orderNumber}` })
    const { error: identityError } = await supabaseAdmin.from('stripe_checkout_attempts')
      .update({ session_id: session.id }).eq('order_number', orderNumber)
    if (identityError) throw identityError
    const { data: bound, error } = await supabaseAdmin.from('orders')
      .update({ payment_intent_id: session.id }).eq('order_number', orderNumber).eq('status', 'pending')
      .select('id').single()
    if (error || !bound || !session.url) {
      // Never hand out a payment URL whose binding was not saved.
      throw error || new Error('Checkout binding failed')
    }
    await saveCheckoutDetailsToAccount({ userId: user?.id, form })
    if (attribution && typeof attribution === 'object') {
      try {
        const mod = await import('@/lib/customer-acquisition')
        if (typeof mod?.recordCustomerAcquisition === 'function') {
          await mod.recordCustomerAcquisition({ email: form.email, entrySource: 'checkout', attribution })
        }
      } catch { /* non-fatal */ }
    }
    const reply = { url: session.url, sessionId: session.id }
    boundReply = true
    await saveCheckoutReply(claimKey, orderNumber, reply, new Date(expiresAt * 1000).toISOString())
    return Response.json(reply)
  } catch (err) {
    if (prepared && !boundReply) {
      try { await releaseFailedStripeCreation({ orderNumber, stripe, session, attempted, error: err }) }
      catch { console.error('Stripe checkout needs safe reconciliation', orderNumber) }
    }
    if (err?.code === 'CHECKOUT_RESTARTED') return checkoutRestarted()
    if (err?.code === 'INVALID_CHECKOUT_FORM' || err instanceof SyntaxError) return invalidCheckoutDetails()
    if (!prepared && err?.code === 'P0001') preparationStarted = false
    // While recovering, a P0001 means the old checkout cannot be released
    // safely (payment evidence exists); it must go to reconciliation, not be
    // reported as a basket/promo problem.
    if (err?.code === 'P0001' && recovering) return errorResponse(err, { tag: 'stripe-checkout-recovery' })
    if (err?.code === 'P0001' && pricingContext?.couponCode && /promo|discount/i.test(err.message || '')) {
      // The preview passed but the coupon lost a race before preparation.
      // Return a quote without the coupon so the customer can review and retry.
      try {
        const base = await priceCheckout({
          items: pricingContext.items,
          coupon: null,
          country: pricingContext.country,
          displayCurrency: pricingContext.displayCurrency,
          provider: 'stripe',
        })
        if (!base.response) return Response.json({
          code: 'coupon_unavailable',
          error: 'This promo code is no longer valid. It has been removed from this order; review the updated total and place your order again.',
          totals: base.totals,
          lineItems: base.lineItems.map(({ skuId, price }) => ({ skuId, price })),
        }, { status: 409 })
        return base.response
      } catch {}
    }
    if (err?.code === 'P0001') return checkoutStockChanged()
    return errorResponse(err, { tag: 'stripe-create-checkout-session' })
  } finally {
    if (claimKey && !preparationStarted && !recovering) await discardUnusedCheckoutClaim(claimKey, orderNumber)
  }
}
