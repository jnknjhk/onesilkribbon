import { supabaseAdmin } from '@osr/core/lib/supabase'
import { getAuthUser } from '@osr/core/lib/get-auth-user'
import { errorResponse } from '@osr/core/lib/api-error'
import { newOrderNumber, orderRecord, prepareOrder } from '@/lib/payment-orders'
import { saveCheckoutDetailsToAccount } from '@/lib/user-records'
import { checkoutForm } from '@/lib/checkout-form'
import { createCancelProof } from '@/lib/payment-proof'
import { releaseFailedPayPalCreation, recoverPayPalCheckout } from '@/lib/paypal-payment'
import { PAYPAL_BASE, getPayPalToken } from '@/lib/paypal-api'
import { refreshCheckoutReservations } from '@/lib/stripe-reservations'
import { claimCheckout, saveCheckoutReply, discardUnusedCheckoutClaim, assertCheckoutClaim, priceCheckout } from '@/lib/checkout-requests'
import { consumeCheckoutBudget } from '@/lib/checkout-budget'
import { publicOrigin } from '@/lib/public-origin'
import { checkoutInProgress, checkoutAlreadyCompleted, checkoutRestarted, invalidCheckoutDetails, checkoutStockChanged } from '@/lib/checkout-conflicts'
import { lineSubtotalPence, penceToGBP } from '@/lib/pricing'
import { currencyMinorUnits, minorToDecimalString } from '@/lib/markets'

function paymentOrigin(req) {
  if (typeof publicOrigin === 'function' && typeof req?.headers?.get === 'function') {
    try { return publicOrigin(req).replace(/\/+$/, '') } catch {}
  }
  const configured = process.env.NEXT_PUBLIC_SITE_URL || 'https://onesilkribbon.com'
  try { return new URL(configured).origin } catch { return 'https://onesilkribbon.com' }
}

async function checkoutOrderPending(orderNumber) {
  const orders = supabaseAdmin.from('orders')
  if (typeof orders?.select !== 'function') return true
  const query = orders.select('status').eq('order_number', orderNumber)
  if (typeof query?.maybeSingle !== 'function') return true
  const { data, error } = await query.maybeSingle()
  if (error) throw error
  return data?.status === 'pending'
}

export async function POST(req) {
  let orderNumber
  let prepared = false
  let claimKey, preparationStarted = false, boundReply = false, recovering = false, pricingContext = null
  try {
    const { items, form: rawForm, coupon, totals: reviewedTotals, requestKey, attribution } = (await req.json()) || {}
    const form = checkoutForm(rawForm)
    const adminArea1 = typeof form?.adminArea1 === 'string' ? form.adminArea1.trim() : ''
    // userId 绝不信任客户端传的值，从 token/cookie 里解析出真正登录的用户
    const authUser = await getAuthUser(req)
    const budgetResponse = await consumeCheckoutBudget({ req, form, user: authUser })
    if (budgetResponse) return budgetResponse
    await refreshCheckoutReservations()
    const userId = authUser?.id || null

    // 服务端重新核算价格与库存，绝不信任客户端传来的 totals/price
    orderNumber = newOrderNumber()
    let claim = await claimCheckout({ provider: 'paypal', requestKey, form, items, coupon, reviewedTotals, userId, orderNumber })
    if (claim.response) return claim.response
    claimKey = claim.key

    if (claim.recover) {
      recovering = true
      const outcome = await recoverPayPalCheckout(claim.recover.orderNumber)
      if (outcome.status === 'open') {
        const reply = { approvalUrl: outcome.approvalUrl, checkoutToken: outcome.checkoutToken }
        await saveCheckoutReply(claimKey, claim.recover.orderNumber, reply,
          outcome.expiresAt || new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString())
        if (userId && typeof saveCheckoutDetailsToAccount === 'function') {
      await saveCheckoutDetailsToAccount({ userId, form })
    }
        return Response.json(reply)
      }
      if (['paid', 'shipped', 'delivered', 'refunded'].includes(outcome.status)) return checkoutAlreadyCompleted()
      if (outcome.status !== 'restart') return checkoutInProgress()
      orderNumber = newOrderNumber()
      claim = await claimCheckout({ provider: 'paypal', requestKey, form, items, coupon, reviewedTotals, userId, orderNumber })
      if (claim.response) return claim.response
      claimKey = claim.key
      recovering = false
    }

    const { response, lineItems: orderLineItems, totals } = await priceCheckout({ items, coupon, reviewedTotals, country: form.country, provider: 'paypal' })
    if (response) return response
    pricingContext = {
      items,
      country: form.country,
      couponCode: totals.couponCode || coupon?.code || '',
      displayCurrency: reviewedTotals?.settlementCurrency || reviewedTotals?.displayCurrency || totals.settlementCurrency,
    }

    const itemsTotal     = Number(totals.subtotal)
    const discountAmount = parseFloat(totals.discount) || 0
    const shippingAmount = parseFloat(totals.shipping) || 0
    const grandTotal     = parseFloat(totals.total)
    const ppCurrency     = String(totals.settlementCurrency || 'GBP').toUpperCase()
    const ppDecimals     = typeof currencyMinorUnits === 'function'
      ? currencyMinorUnits(ppCurrency, 'paypal')
      : (['JPY', 'TWD', 'HUF'].includes(ppCurrency) ? 0 : 2)
    const ppFormat       = value => Number(value).toFixed(ppDecimals)
    const ppMinorToStr   = minor => typeof minorToDecimalString === 'function'
      ? minorToDecimalString(minor, ppCurrency, 'paypal')
      : (ppDecimals === 0 ? String(minor) : `${Math.floor(minor / 100)}.${String(minor % 100).padStart(2, '0')}`)
    const ppItemsTotal   = totals.settlementSubtotal ?? itemsTotal.toFixed(ppDecimals)
    const ppShipping     = totals.settlementShipping ?? shippingAmount.toFixed(ppDecimals)
    const ppDiscount     = totals.settlementDiscount ?? discountAmount.toFixed(ppDecimals)
    const ppGrandTotal   = totals.settlementTotal ?? grandTotal.toFixed(ppDecimals)

    if (!await assertCheckoutClaim(claimKey, orderNumber)) return checkoutRestarted()
    // Persist the complete order before creating a payable provider order.
    preparationStarted = true
    await prepareOrder(orderRecord({ orderNumber, form,
      totals: { ...totals, subtotal: itemsTotal.toFixed(2) }, userId, provider: 'paypal' }), orderLineItems)
    prepared = true
    if (attribution && typeof attribution === 'object') {
      try {
        const mod = await import('@/lib/customer-acquisition')
        if (typeof mod?.recordCustomerAcquisition === 'function') {
          await mod.recordCustomerAcquisition({ email: form.email, entrySource: 'checkout', attribution })
        }
      } catch { /* non-fatal */ }
    }
    // Preparation can be slow; re-assert ownership before calling PayPal so a
    // request that lost its claim cannot create a new approval link.
    if (!await assertCheckoutClaim(claimKey, orderNumber)) {
      const err = new Error('Checkout restarted'); err.code = 'CHECKOUT_RESTARTED'; throw err
    }
    const token = await getPayPalToken()

    const paypalOrder = await fetch(`${PAYPAL_BASE}/v2/checkout/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`,
        'PayPal-Request-Id': orderNumber.slice(-36),
      },
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({
        intent: 'CAPTURE',
        purchase_units: [{
          reference_id: orderNumber,
          description: 'One Silk Ribbon order',
          amount: {
            currency_code: ppCurrency,
            value: ppFormat(ppGrandTotal),
            breakdown: {
              item_total: { currency_code: ppCurrency, value: ppFormat(ppItemsTotal) },
              shipping:   { currency_code: ppCurrency, value: ppFormat(ppShipping) },
              discount:   { currency_code: ppCurrency, value: ppFormat(ppDiscount) },
            },
          },
          items: orderLineItems.map(i => {
            const useLineTotal = i.unit === 'm' || ppCurrency !== 'GBP'
            const unitVal = ppCurrency !== 'GBP' && Number.isSafeInteger(i.settlementLineMinor)
              ? ppMinorToStr(i.settlementLineMinor)
              : (i.unit === 'm' ? penceToGBP(lineSubtotalPence(i)) : parseFloat(i.price).toFixed(2))
            const descBase = i.skuDesc || ''
            const desc = useLineTotal && i.unit !== 'm' && Number(i.qty) > 1
              ? `${descBase ? descBase + ' · ' : ''}×${i.qty}`
              : descBase
            return {
              name: String(i.name || '').slice(0, 127),
              description: desc.slice(0, 127),
              quantity: useLineTotal ? '1' : String(i.qty),
              unit_amount: { currency_code: ppCurrency, value: unitVal },
              category: 'PHYSICAL_GOODS',
            }
          }),
          shipping: {
            name: { full_name: `${form.firstName} ${form.lastName}` },
            address: {
              address_line_1: form.line1,
              address_line_2: form.line2 || '',
              admin_area_2:   form.city,
              ...(adminArea1 ? { admin_area_1: adminArea1 } : {}),
              postal_code:    form.postcode || '',
              country_code:   form.country,
            },
          },
        }],
        application_context: {
          brand_name: 'One Silk Ribbon',
          shipping_preference: 'SET_PROVIDED_ADDRESS',
          return_url: `${paymentOrigin(req)}/api/paypal/capture?order=${orderNumber}`,
          cancel_url: `${paymentOrigin(req)}/api/paypal/cancel?order=${encodeURIComponent(orderNumber)}&proof=${encodeURIComponent(createCancelProof(orderNumber))}`,
        },
      }),
    })

    const ppData = await paypalOrder.json()
    const approvalUrl = ppData.links?.find(l => l.rel === 'approve')?.href

    if (!paypalOrder.ok || !approvalUrl || !ppData.id) {
      // Throw so the catch block releases the stock reservation as well.
      throw new Error('PayPal did not return approval URL')
    }

    // The provider call can take time; never persist a session for a checkout
    // that was reclaimed, released or cancelled in the meantime.
    if (!await assertCheckoutClaim(claimKey, orderNumber)) {
      const err = new Error('Checkout restarted'); err.code = 'CHECKOUT_RESTARTED'; throw err
    }
    if (!await checkoutOrderPending(orderNumber)) throw new Error('PayPal checkout is no longer pending')
    // 存临时 session（服务端权威价格），支付成功后才创建正式订单
    const expiresAt = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString()
    const { error: saveError } = await supabaseAdmin.from('paypal_sessions').insert({
      order_number:    orderNumber,
      paypal_order_id: ppData.id,
      items:           JSON.stringify(orderLineItems),
      form:            JSON.stringify(form),
      totals:          JSON.stringify({
        subtotal:    itemsTotal.toFixed(2),
        shipping:    shippingAmount.toFixed(2),
        discount:    discountAmount.toFixed(2),
        total:       grandTotal.toFixed(2),
        settlementCurrency: ppCurrency,
        settlementSubtotal: ppFormat(ppItemsTotal),
        settlementShipping: ppFormat(ppShipping),
        settlementDiscount: ppFormat(ppDiscount),
        settlementTotal:    ppFormat(ppGrandTotal),
        settlementAmountMinor: totals.settlementAmountMinor ?? Math.round(grandTotal * 100),
        fxRate:      totals.fxRate ?? 1,
        couponCode:  totals.couponCode || '',
      }),
      user_id:         userId || null,
      expires_at:      expiresAt,
    })

    if (saveError) throw saveError

    if (userId && typeof saveCheckoutDetailsToAccount === 'function') {
      await saveCheckoutDetailsToAccount({ userId, form })
    }

    const reply = { approvalUrl, checkoutToken: ppData.id }
    boundReply = true
    await saveCheckoutReply(claimKey, orderNumber, reply, expiresAt)
    return Response.json(reply)
  } catch (err) {
    // From the customer's point of view this checkout never received an approval URL.
    // Release the local reservation instead of leaving stock locked for up to 2 hours.
    if (prepared && !boundReply) {
      try {
        await releaseFailedPayPalCreation(orderNumber)
      } catch (releaseError) {
        console.error('[paypal-create-order] reservation release failed; manual reconciliation required', {
          orderNumber,
          error: releaseError?.message,
        })
      }
    }
    if (err?.code === 'CHECKOUT_RESTARTED') return checkoutRestarted()
    if (err?.code === 'INVALID_CHECKOUT_FORM' || err instanceof SyntaxError) return invalidCheckoutDetails()
    if (!prepared && err?.code === 'P0001') preparationStarted = false
    if (err?.code === 'P0001' && recovering) return errorResponse(err, { tag: 'paypal-checkout-recovery' })
    if (err?.code === 'P0001' && pricingContext?.couponCode && /promo|discount/i.test(err.message || '')) {
      // The preview passed but the coupon lost a race before preparation.
      // Return a quote without the coupon so the customer can review and retry.
      try {
        const base = await priceCheckout({
          items: pricingContext.items,
          coupon: null,
          country: pricingContext.country,
          displayCurrency: pricingContext.displayCurrency,
          provider: 'paypal',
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
    return errorResponse(err, { tag: 'paypal-create-order' })
  } finally {
    if (claimKey && !preparationStarted && !recovering) await discardUnusedCheckoutClaim(claimKey, orderNumber)
  }
}
