'use client'
import { T, useLanguage } from '@/components/Language'
import { useMarket } from '@/components/Market'
import { useCart } from '@/lib/cart'
import { lineSubtotalPence } from '@/lib/pricing'
import { calculateSettlementTotals, formatMinorCurrency } from '@/lib/markets'
import { languageTag } from '@/lib/locale-paths'

const PAYMENT_BADGES = ['Visa', 'Mastercard', 'Amex', 'Apple Pay', 'Google Pay', 'Klarna', 'Link']

export function FreeShippingProgress({ shippingSettings, projectedPriceGbp = 0, projectedQty = 1 }) {
  const { t, lang } = useLanguage()
  const { currency, rate, ready } = useMarket()
  const basketItems = useCart(state => state.items)

  if (!ready || !shippingSettings?.freeShippingEnabled) return null
  const thresholdGbp = Number(shippingSettings.freeShippingThreshold)
  if (!Number.isFinite(thresholdGbp) || thresholdGbp <= 0) return null

  const basketPence = basketItems.map(lineSubtotalPence)
  const itemPrice = Number(projectedPriceGbp)
  const itemQty = Number(projectedQty)
  const extraPence = Number.isFinite(itemPrice) && itemPrice > 0 && Number.isFinite(itemQty) && itemQty > 0
    ? lineSubtotalPence({ price: itemPrice, qty: itemQty })
    : 0
  const allPence = extraPence > 0 ? [...basketPence, extraPence] : basketPence
  const subtotalGbp = allPence.reduce((sum, p) => sum + p, 0) / 100

  const settlement = calculateSettlementTotals({
    linePenceList: allPence,
    subtotalGbp,
    shippingSettings,
    currency,
    rate,
  })
  if (!settlement.thresholdMinor || settlement.thresholdMinor <= 0) return null

  const locale = languageTag(lang)
  const fmtMinor = minor => formatMinorCurrency(minor, currency, locale)
  const pct = settlement.freeShipping
    ? 100
    : Math.min(99, Math.max(4, Math.round((settlement.subtotalMinor / settlement.thresholdMinor) * 100)))

  return (
    <div className={`product-free-shipping${settlement.freeShipping ? ' is-unlocked' : ''}`} aria-live="polite">
      <p className="product-free-shipping-text">
        {settlement.freeShipping ? (
          <>✓ <T>This order qualifies for free tracked delivery</T></>
        ) : (
          t('Free tracked delivery from {threshold} — add {amount} more', {
            threshold: fmtMinor(settlement.thresholdMinor),
            amount: fmtMinor(settlement.amountToFreeShippingMinor),
          })
        )}
      </p>
      <div className="product-free-shipping-track" aria-hidden="true">
        <div className="product-free-shipping-fill" style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

export function PaymentMethodsStrip() {
  const { t } = useLanguage()
  return (
    <div className="product-payment-strip" aria-label={t('Accepted payment methods')}>
      {PAYMENT_BADGES.map(label => (
        <span key={label} className="product-payment-pill">{label}</span>
      ))}
    </div>
  )
}
