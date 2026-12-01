import Stripe from 'stripe'
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { gbpToPence } from '@/lib/pricing'
import { computeAuthoritativeOrder, checkoutPriceChange, checkoutPricingFailure } from '@/lib/order-pricing'
import { getAuthUser } from '@osr/core/lib/get-auth-user'
import { errorResponse } from '@osr/core/lib/api-error'
import { saveCheckoutDetailsToAccount } from '@/lib/user-records'
import { newOrderNumber, orderRecord } from '@/lib/payment-orders'
import { checkoutForm } from '@/lib/checkout-form'
import { createCancelProof } from '@/lib/payment-proof'
import { releaseFailedStripeCreation, refreshCheckoutReservations, prepareStripeOrder, beginStripeCreation, recoverStripeCheckout } from '@/lib/stripe-reservations'
import { claimCheckout, saveCheckoutReply, discardCheckoutClaim, assertCheckoutClaim } from '@/lib/checkout-requests'

const inProgress = () => Response.json({
  code: 'checkout_in_progress',
  error: 'This checkout is still being processed. Wait a moment and retry the same payment method.',
}, { status: 409 })
const alreadyCompleted = () => Response.json({
  code: 'checkout_already_completed',
  error: 'This checkout is already complete. Check your order confirmation before paying again.',
}, { status: 409 })
const checkoutRestarted = () => Response.json({
  code: 'checkout_restarted',
  error: 'This checkout was restarted in another tab or request. Refresh the page and try again.',
}, { status: 409 })

export async function POST(req) {
  let orderNumber, stripe, session
  let prepared = false, attempted = false
  let claimKey, preparationStarted = false, boundReply = false, recovering = false
  try {
    const { items, form: rawForm, coupon, totals: reviewedTotals, requestKey } = (await req.json()) || {}
    const form = checkoutForm(rawForm)
    await refreshCheckoutReservations()
    const user = await getAuthUser(req)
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
      if (['paid', 'shipped', 'delivered', 'refunded'].includes(outcome.status)) return alreadyCompleted()
      if (outcome.status !== 'restart') return inProgress()
      orderNumber = newOrderNumber()
      claim = await claimCheckout({ provider: 'stripe', requestKey, form, items, coupon, reviewedTotals, userId, orderNumber })
      if (claim.response) return claim.response
      claimKey = claim.key
      recovering = false
    }

    const priced = await computeAuthoritativeOrder({ items, couponCode: coupon?.code })
    if (!priced.ok) return checkoutPricingFailure(priced)
    const { lineItems, totals } = priced
    if (reviewedTotals !== undefined) {
      const change = checkoutPriceChange(reviewedTotals, priced)
      if (change) return change
    }
    // Never prepare after losing the claim (another tab/retry may own it now).
    if (!await assertCheckoutClaim(claimKey, orderNumber)) return checkoutRestarted()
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
    if (!await assertCheckoutClaim(claimKey, orderNumber)) return checkoutRestarted()
    await beginStripeCreation(orderNumber)
    attempted = true
    session = await stripe.checkout.sessions.create({
      payment_method_types: ['card'], mode: 'payment', customer_email: form.email,
      expires_at: expiresAt,
      line_items: [{ price_data: { currency: 'gbp', unit_amount: gbpToPence(totals.total),
        product_data: { name: 'One Silk Ribbon Order',
          description: lineItems.map(i => `${i.unit === 'm' && i.skuDesc ? `${i.name} — ${i.skuDesc}` : i.name} ×${i.qty}`).join(', ').slice(0, 500) } }, quantity: 1 }],
      success_url: `${process.env.NEXT_PUBLIC_SITE_URL}/api/payment-confirmation?order=${orderNumber}&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${process.env.NEXT_PUBLIC_SITE_URL}/api/stripe/cancel?order=${encodeURIComponent(orderNumber)}&proof=${encodeURIComponent(createCancelProof(orderNumber))}`,
      metadata: { orderNumber, couponCode: totals.couponCode || '' },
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
    const reply = { url: session.url, sessionId: session.id }
    boundReply = true
    await saveCheckoutReply(claimKey, orderNumber, reply, new Date(expiresAt * 1000).toISOString())
    return Response.json(reply)
  } catch (err) {
    if (prepared && !boundReply) {
      try { await releaseFailedStripeCreation({ orderNumber, stripe, session, attempted, error: err }) }
      catch { console.error('Stripe checkout needs safe reconciliation', orderNumber) }
    }
    if (err?.code === 'INVALID_CHECKOUT_FORM' || err instanceof SyntaxError) return Response.json({ error: 'Please check your contact and delivery details.' }, { status: 400 })
    if (!prepared && err?.code === 'P0001') preparationStarted = false
    // While recovering, a P0001 means the old checkout cannot be released
    // safely (payment evidence exists); it must go to reconciliation, not be
    // reported as a basket/promo problem.
    if (err?.code === 'P0001' && recovering) return errorResponse(err, { tag: 'stripe-checkout-recovery' })
    if (err?.code === 'P0001') return Response.json({ error: 'Stock or promo availability changed. Please review your basket and try again.' }, { status: 409 })
    return errorResponse(err, { tag: 'stripe-create-checkout-session' })
  } finally {
    if (claimKey && !preparationStarted && !recovering) {
      try { await discardCheckoutClaim(claimKey, orderNumber) }
      catch { console.error('Checkout request cleanup failed', orderNumber) }
    }
  }
}
