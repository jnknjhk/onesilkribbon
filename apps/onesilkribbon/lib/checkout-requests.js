import { createHmac } from 'node:crypto'
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { checkoutAlreadyCompleted, checkoutInProgress } from './checkout-conflicts'
import { computeAuthoritativeOrder, checkoutPriceChange, checkoutPricingFailure } from './order-pricing'

const table = () => supabaseAdmin.from('checkout_requests')
// A claim that never produced an order (process died between claim and
// prepare) is only reusable after this lease expires.
const CLAIM_LEASE_MS = 2 * 60 * 1000
const staleClaim = updatedAt => !updatedAt || Date.parse(updatedAt) < Date.now() - CLAIM_LEASE_MS

export async function claimCheckout({ provider, requestKey, form, items, coupon, reviewedTotals, userId, orderNumber }) {
  if (typeof requestKey !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestKey)) {
    return { response: Response.json({ error: 'Invalid checkout request. Refresh the page and try again.' }, { status: 400 }) }
  }
  const key = createHmac('sha256', process.env.SUPABASE_SERVICE_KEY)
    .update(JSON.stringify([provider, requestKey, userId || null, form, items, coupon?.code || '', reviewedTotals]))
    .digest('hex')
  const row = { request_key: key, order_number: orderNumber }
  const { error } = await table().insert(row)
  if (!error) return { key }
  if (error.code !== '23505') throw error

  const { data: saved, error: readError } = await table().select('order_number,reply,expires_at,updated_at')
    .eq('request_key', key).maybeSingle()
  if (readError) throw readError
  if (!saved) return { response: checkoutInProgress() }
  const { data: order, error: orderError } = await supabaseAdmin.from('orders')
    .select('status').eq('order_number', saved.order_number).maybeSingle()
  if (orderError) throw orderError

  if (!order || order.status === 'cancelled') {
    // A fresh claim without an order may still be preparing it.
    if (!order && !staleClaim(saved.updated_at)) return { response: checkoutInProgress() }
    let replacement = table()
      .update({ order_number: orderNumber, reply: null, expires_at: null, updated_at: new Date().toISOString() })
      .eq('request_key', key).eq('order_number', saved.order_number)
    if (!order) replacement = replacement.lt('updated_at', new Date(Date.now() - CLAIM_LEASE_MS).toISOString())
    const { data: claimed, error: claimError } = await replacement.select('request_key').maybeSingle()
    if (claimError) throw claimError
    return claimed ? { key } : { response: checkoutInProgress() }
  }
  if (order.status === 'pending') {
    if (saved.reply && saved.expires_at && Date.parse(saved.expires_at) > Date.now()) {
      return { response: Response.json(saved.reply, { headers: { 'Cache-Control': 'no-store' } }) }
    }
    // The provider session may exist even though the reply write was lost.
    // Let the route recover it instead of declaring the checkout stuck.
    return { key, recover: { orderNumber: saved.order_number } }
  }
  return { response: checkoutAlreadyCompleted() }
}

// A recovery path must not release a preparation that a live request is still
// working on. The same lease that guards claim reuse also guards release.
export async function checkoutClaimActive(orderNumber) {
  const { data, error } = await table().select('updated_at').eq('order_number', orderNumber)
    .order('updated_at', { ascending: false }).limit(1).maybeSingle()
  if (error) throw error
  return Boolean(data?.updated_at) && !staleClaim(data.updated_at)
}

// Heartbeat immediately before preparing an order. A stale claim can only be
// reclaimed after the lease; this closes the remaining window where a slow
// request could otherwise prepare a second order after losing its claim.
export async function assertCheckoutClaim(key, orderNumber) {
  const { data, error } = await table().update({ updated_at: new Date().toISOString() })
    .eq('request_key', key).eq('order_number', orderNumber)
    .select('request_key').maybeSingle()
  if (error) throw error
  return Boolean(data)
}

export async function saveCheckoutReply(key, orderNumber, reply, expiresAt) {
  const { error } = await table().update({ reply, expires_at: expiresAt, updated_at: new Date().toISOString() })
    .eq('request_key', key).eq('order_number', orderNumber).select('request_key').single()
  if (error) throw error
}

export async function discardUnusedCheckoutClaim(key, orderNumber) {
  try {
    const { error } = await table().delete().eq('request_key', key).eq('order_number', orderNumber)
    if (error) throw error
  } catch {
    console.error('Checkout request cleanup failed', orderNumber)
  }
}

export async function priceCheckout({ items, coupon, reviewedTotals, country, provider = 'stripe', displayCurrency }) {
  const priced = await computeAuthoritativeOrder({
    items, couponCode: coupon?.code, country,
    displayCurrency: displayCurrency || reviewedTotals?.settlementCurrency || reviewedTotals?.displayCurrency,
    provider,
  })
  if (!priced.ok) return { response: checkoutPricingFailure(priced) }
  const change = reviewedTotals !== undefined && checkoutPriceChange(reviewedTotals, priced)
  return change ? { response: change } : priced
}
