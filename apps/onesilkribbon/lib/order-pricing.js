import { storefrontCopy } from '@/lib/storefront-copy'
import { skuAttributes } from '@/lib/product-variants'
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { readShippingSettings } from '@/lib/read-shipping-settings'
import { calculateTotals, gbpToPence, penceToGBP, cartSubtotalPence, couponDiscountPence, SHIPPING_RATE, FREE_SHIPPING_THRESHOLD } from '@/lib/pricing'
import { calculateSettlementTotals } from '@/lib/markets'
import { FABRIC_COLLECTION, addFabricLengths, fabricQuantityError, fabricSkuDescription, isFabricLength } from './fabric'

// 服务端权威计价：绝不信任客户端传来的 price / totals，一切以数据库为准。
// 返回 { ok:true, lineItems, totals } 或 { ok:false, error, unavailable }
export async function computeAuthoritativeOrder({ items, couponCode, shippingSettings, country, displayCurrency, provider = 'stripe' } = {}) {
  if (couponCode !== undefined && (typeof couponCode !== 'string' || couponCode.length > 100)) return { ok: false, error: 'Invalid promo code' }
  if (!Array.isArray(items) || items.length === 0) {
    return { ok: false, error: 'Your basket is empty' }
  }

  if (items.length > 200) return { ok: false, error: 'Too many basket items' }
  const grouped = new Map()
  for (const item of items) {
    if (!item || !['string', 'number'].includes(typeof item.qty)) return { ok: false, error: 'Invalid basket quantity' }
    const qty = Number(item?.qty)
    if (typeof item.skuId !== 'string' || !item.skuId.trim() || item.skuId.length > 100 || !isFabricLength(qty) || qty < 1 || qty > 10000) {
      return { ok: false, error: 'Invalid basket quantity' }
    }
    const previous = grouped.get(item.skuId)
    const totalQty = addFabricLengths(previous?.qty || 0, qty)
    if (totalQty > 10000) return { ok: false, error: 'Invalid basket quantity' }
    grouped.set(item.skuId, { qty: totalQty, hadFraction: previous?.hadFraction || !Number.isInteger(qty), name: item.name })
  }
  const skuIds = [...grouped.keys()]

  // Pricing and coupon preview are read-only; reservation expiry runs elsewhere.

  const { data: skus, error } = await supabaseAdmin
    .from('product_skus')
    .select('id, product_id, price_gbp, stock_qty, is_active, colour, width_mm, length_m, attributes, sku_code')
    .in('id', skuIds)

  if (error) {
    return { ok: false, error: 'Could not verify products, please try again' }
  }

  const { data: products, error: productError } = await supabaseAdmin.from('products')
    .select('id,name,is_active,slug,collection,attribute_config,specifications').in('id', [...new Set((skus || []).map(s => s.product_id))])
  if (productError) return { ok: false, error: 'Could not verify products, please try again' }
  const productMap = Object.fromEntries((products || []).map(p => [p.id, p]))

  const skuMap = Object.fromEntries((skus || []).map(s => [s.id, s]))
  const unavailable = []
  const lineItems = []

  for (const [skuId, item] of grouped) {
    const sku = skuMap[skuId]
    const qty = item.qty
    const product = sku && productMap[sku.product_id]

    if (!sku || sku.is_active === false || !product || product.is_active !== true) {
      unavailable.push({ name: storefrontCopy(item.name) || 'Item', reason: 'no longer available' })
      continue
    }
    if (!Number.isFinite(Number(sku.price_gbp)) || Number(sku.price_gbp) <= 0) {
      unavailable.push({ name: storefrontCopy(product.name), reason: 'price unavailable' })
      continue
    }
    if (product.collection === FABRIC_COLLECTION) {
      const fabricError = fabricQuantityError(product, sku, qty)
      if (fabricError) {
        unavailable.push({ name: storefrontCopy(product.name), reason: fabricError })
        continue
      }
    } else if (item.hadFraction) {
      return { ok: false, error: 'Invalid basket quantity' }
    } else if ((sku.stock_qty || 0) < qty) {
      unavailable.push({ name: storefrontCopy(item.name) || 'Item', reason: `only ${sku.stock_qty || 0} left in stock` })
      continue
    }

    const chosenAttributes = Object.values(skuAttributes(product, sku))
      .map(value => typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '')
      .filter(value => value && !/^(默认|default)$/i.test(value))
    lineItems.push({
      skuId: sku.id,
      productId: sku.product_id,
      name: storefrontCopy(product.name),
      skuDesc: product.collection === FABRIC_COLLECTION
        ? `${fabricSkuDescription(product, sku)} · continuous cut ${qty} m`
        : [...new Set(chosenAttributes)].join(' · '),
      qty,
      price: sku.price_gbp, // Preserve the database decimal for exact arithmetic.
      ...(product.collection === FABRIC_COLLECTION ? { unit: 'm' } : {}),
    })
  }

  if (unavailable.length > 0) {
    return {
      ok: false,
      error: 'Some items in your basket are no longer available: ' +
        unavailable.map(u => `${u.name} (${u.reason})`).join(', '),
      unavailable,
    }
  }

  let subtotalPence
  try { subtotalPence = cartSubtotalPence(lineItems) }
  catch { return { ok: false, error: 'Could not verify product prices' } }
  const subtotal = penceToGBP(subtotalPence)

  // 运费设置：调用方可以传入已查好的 shippingSettings，否则这里自己查
  let resolvedShippingSettings = shippingSettings
  let resolvedQuote = null
  if (!resolvedShippingSettings) {
    const { settings: map, error: settingsError, blocked, quote } = await readShippingSettings(supabaseAdmin, undefined, country, displayCurrency)
    if (blocked) return { ok: false, error: 'Delivery to this country is unavailable. Please choose another destination.' }
    if (quote) {
      resolvedQuote = quote
      lineItems[0].displayQuote = quote
    }
    if (settingsError) return { ok: false, error: 'Could not verify shipping, please try again' }
    resolvedShippingSettings = {
      shippingRate: map.shipping_rate ?? SHIPPING_RATE,
      freeShippingThreshold: map.free_shipping_threshold ?? FREE_SHIPPING_THRESHOLD,
      freeShippingEnabled: map.free_shipping_enabled !== 'false',
    }
  }

  const attachSettlement = (baseTotals, discountStr) => {
    baseTotals.discount = discountStr
    if (typeof calculateSettlementTotals !== 'function') {
      baseTotals.settlementCurrency = 'GBP'
      baseTotals.fxRate = 1
      baseTotals.settlementSubtotal = baseTotals.subtotal
      baseTotals.settlementDiscount = discountStr
      baseTotals.settlementShipping = baseTotals.shipping
      baseTotals.settlementTotal = baseTotals.total
      baseTotals.settlementAmountMinor = gbpToPence(baseTotals.total)
      baseTotals.settlementAmountToFreeShipping = baseTotals.amountToFreeShipping
      return baseTotals
    }
    const linePenceList = lineItems.map(item => cartSubtotalPence([item]))
    const settlement = calculateSettlementTotals({
      linePenceList,
      subtotalGbp: subtotal,
      discountGbp: discountStr,
      shippingSettings: resolvedShippingSettings,
      currency: resolvedQuote?.currency || 'GBP',
      rate: resolvedQuote?.rate || 1,
      provider,
    })
    lineItems.forEach((item, idx) => { item.settlementLineMinor = settlement.lineSettlementMinors[idx] })
    // Align GBP shipping/total free-shipping status with the authoritative settlement threshold.
    const gbpNet = Math.max(0, subtotalPence - gbpToPence(discountStr))
    const gbpShipping = settlement.freeShipping ? 0 : gbpToPence(resolvedShippingSettings.shippingRate ?? SHIPPING_RATE)
    baseTotals.freeShipping = settlement.freeShipping
    baseTotals.shipping = penceToGBP(gbpShipping)
    baseTotals.total = penceToGBP(gbpNet + gbpShipping)
    baseTotals.settlementCurrency = settlement.settlementCurrency
    baseTotals.fxRate = settlement.fxRate
    baseTotals.settlementSubtotal = settlement.settlementSubtotal
    baseTotals.settlementDiscount = settlement.settlementDiscount
    baseTotals.settlementShipping = settlement.settlementShipping
    baseTotals.settlementTotal = settlement.settlementTotal
    baseTotals.settlementAmountMinor = settlement.totalMinor
    baseTotals.settlementAmountToFreeShipping = settlement.settlementAmountToFreeShipping
    return baseTotals
  }

  // 优惠券：服务端重新校验有效期 / 使用次数 / 最低订单额，绝不信任客户端算好的折扣金额
  let discountAmount = 0
  let appliedCouponCode = ''
  if (couponCode) {
    const lookup = code => supabaseAdmin
      .from('coupons')
      .select('code,discount_type,discount_value,min_order_gbp,max_uses,uses_count,expires_at')
      .eq('code', code)
      .eq('active', true)
      .single()

    const input = couponCode.trim().toUpperCase()
    let { data: coupon } = await lookup(input)
    // Keep existing marketing codes authoritative, even when they resemble a welcome code.
    if (!coupon && /^(OSR[A-HJKMNP-Z2-9]{8}|WELCOME[A-F0-9]{32})$/.test(input)) {
      coupon = (await lookup(input.replace(/^(OSR|WELCOME)/, '$1-'))).data
    }
    if (coupon) {
      const notExpired = !coupon.expires_at || new Date(coupon.expires_at) >= new Date()
      // prepare_payment_checkout counts active/capturing holds against max_uses;
      // mirror that here so the preview does not offer a coupon that is about to fail.
      let reservedUses = 0
      if (coupon.max_uses != null) {
        try {
          const { count, error: holdError } = await supabaseAdmin.from('checkout_reservations')
            .select('order_number', { count: 'exact', head: true })
            .eq('coupon_code', coupon.code).in('state', ['active', 'capturing'])
          if (!holdError) reservedUses = Number.isSafeInteger(count) ? count : 0
        } catch {}
      }
      const notOverused = coupon.max_uses == null ||
        Number(coupon.uses_count || 0) + reservedUses < Number(coupon.max_uses)
      let meetsMin = false
      try { meetsMin = subtotalPence >= gbpToPence(coupon.min_order_gbp ?? 0) } catch {}

      if (notExpired && notOverused && meetsMin) {
        try {
          discountAmount = couponDiscountPence(coupon, subtotalPence)
          appliedCouponCode = coupon.code
        } catch {}
      }
    }
    if (!appliedCouponCode) {
      // A coupon that expired or sold out is a distinct, recoverable state:
      // return the recalculated basket without the coupon so the customer can
      // remove/replace it and confirm the new total explicitly.
      let baseTotals
      try { baseTotals = calculateTotals(subtotal, resolvedShippingSettings, 0) }
      catch { return { ok: false, error: 'Could not verify shipping, please try again' } }
      attachSettlement(baseTotals, penceToGBP(0))
      baseTotals.couponCode = ''
      return {
        ok: false,
        code: 'coupon_unavailable',
        error: 'This promo code is no longer valid. It has been removed from this order; review the updated total and place your order again.',
        totals: baseTotals,
        lineItems,
      }
    }
  }

  let totals
  try { totals = calculateTotals(subtotal, resolvedShippingSettings, penceToGBP(discountAmount)) }
  catch { return { ok: false, error: 'Could not verify shipping, please try again' } }
  attachSettlement(totals, penceToGBP(discountAmount))
  totals.couponCode = appliedCouponCode

  return { ok: true, lineItems, totals }
}

export function checkoutPricingFailure(priced) {
  return Response.json({
    ...(priced.code ? { code: priced.code } : {}),
    error: priced.error,
    ...(priced.unavailable ? { unavailable: priced.unavailable } : {}),
    ...(priced.totals
      ? { totals: priced.totals, lineItems: priced.lineItems.map(({ skuId, price }) => ({ skuId, price })) }
      : {}),
  }, { status: 409 })
}

export function checkoutPriceChange(reviewed, { totals, lineItems }) {
  const fields = ['subtotal', 'discount', 'shipping', 'total']
  const gbpMatches = fields.every(field => reviewed?.[field] === totals[field])
  const settlementMatches = !reviewed?.settlementCurrency || (
    reviewed.settlementCurrency === totals.settlementCurrency &&
    reviewed.settlementTotal === totals.settlementTotal
  )
  if (gbpMatches && settlementMatches) return null
  return Response.json({
    code: 'checkout_price_changed',
    error: 'Your prices or delivery charges changed. Review the updated total, then place your order again.',
    totals,
    lineItems: lineItems.map(({ skuId, price }) => ({ skuId, price })),
  }, { status: 409 })
}
