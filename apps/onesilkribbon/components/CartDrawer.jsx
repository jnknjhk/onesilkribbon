'use client'
import { T, ProductName, useLanguage } from '@/components/Language'
import { useMarket } from './Market'
import { storefrontCopy } from '@/lib/storefront-copy'
import React from 'react'
import { useCart, basketItemCount, basketQuantityLimit } from '@/lib/cart'
import { FABRIC_METRE_STEP, addFabricLengths, fabricCartItemDescription } from '@/lib/fabric'
import { lineSubtotalPence } from '@/lib/pricing'
import { calculateSettlementTotals, formatMinorCurrency, isUkVatIncluded } from '@/lib/markets'
import { languageTag } from '@/lib/locale-paths'
import { fetchShippingSettings } from '@/lib/shipping-settings-request'
import Link from 'next/link'
import Image from 'next/image'
import { useBodyScrollLock } from '@/lib/use-body-scroll-lock'
import { loopTabFocus } from '@/lib/loop-tab-focus'
import { trackBeginCheckout } from '@/lib/storefront-analytics'

export function CartDrawer() {
    const items = useCart(state => state.items)
    const isOpen = useCart(state => state.isOpen)
    const closeCart = useCart(state => state.closeCart)
    const removeItem = useCart(state => state.removeItem)
    const updateQty = useCart(state => state.updateQty)
    const subtotal = useCart(state => state.getSubtotal())
    const drawerRef = React.useRef(null)
    const { t, lang } = useLanguage()
    const { country, currency, rate, shipping: marketShipping, ready } = useMarket()
    const locale = languageTag(lang)
    const fmtMinor = minor => !ready ? '…' : formatMinorCurrency(minor, currency, locale)
    const [delivery, setDelivery] = React.useState(null)
    const [deliveryFailedCountry, setDeliveryFailedCountry] = React.useState(null)
    const shippingSettings = delivery?.country === country ? delivery.settings : marketShipping || null
    const deliveryFailed = !shippingSettings && deliveryFailedCountry === country
    const [imagesReady, setImagesReady] = React.useState(false)

    // Only mount line-item thumbnails once the drawer has been opened. The
    // 64px colour block reserves the space, so the first open does not shift
    // the layout; images stay mounted for every later open.
    React.useEffect(() => {
      if (!isOpen) return
      const frame = window.requestAnimationFrame(() => setImagesReady(true))
      return () => window.cancelAnimationFrame(frame)
    }, [isOpen])

    React.useEffect(() => {
      if (!isOpen) return
      const controller = new AbortController()
      fetchShippingSettings(controller.signal, country)
        .then(settings => { if (!controller.signal.aborted) { setDelivery({ country, settings }); setDeliveryFailedCountry(null) } })
        .catch(() => { if (!controller.signal.aborted) setDeliveryFailedCountry(country) })
      return () => controller.abort()
    }, [isOpen, country])

    useBodyScrollLock(isOpen)
    React.useEffect(() => {
      if (!isOpen) return
      const previousFocus = document.activeElement
      const focusable = () => [...(drawerRef.current?.querySelectorAll('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), [tabindex="0"]') || [])]
      focusable()[0]?.focus({ preventScroll: true })
      const onKeyDown = event => {
        if (event.key === 'Escape') closeCart()
        if (event.key !== 'Tab') return
        loopTabFocus(event, focusable(), document.activeElement, active => drawerRef.current?.contains(active))
      }
      document.addEventListener('keydown', onKeyDown)
      return () => {
        document.removeEventListener('keydown', onKeyDown)
        if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true })
      }
    }, [isOpen, closeCart])

    const settlement = calculateSettlementTotals({
      linePenceList: items.map(lineSubtotalPence),
      subtotalGbp: subtotal,
      shippingSettings,
      currency,
      rate,
    })

  return (
    <>
      {isOpen && (
        <div onClick={closeCart} style={{
          position: 'fixed', inset: 0, background: 'rgba(28,23,20,0.4)',
          zIndex: 200, backdropFilter: 'blur(2px)',
        }} />
      )}

      <div ref={drawerRef} className="cart-drawer" role="dialog" aria-modal={isOpen ? true : undefined} aria-label={lang === "en" ? "Your basket" : t("Your Basket")} aria-hidden={!isOpen} style={{
        position: 'fixed', top: 0, right: 0, bottom: 0,
        background: 'var(--cream)', zIndex: 201,
        transform: isOpen ? 'translateX(0)' : 'translateX(100%)',
        visibility: isOpen ? 'visible' : 'hidden',
        transition: 'transform 0.45s cubic-bezier(0.25, 0.46, 0.45, 0.94)',
        display: 'flex', flexDirection: 'column',
      }}>

        <div style={{
          padding: '24px', borderBottom: '1px solid var(--sand)',
          display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexShrink: 0,
        }}>
          <div>
            <span className="eyebrow" style={{ marginBottom: 4 }}><T>Your Basket</T></span>
            <p style={{ fontSize: 12, color: 'var(--taupe)' }}>
              {items.length === 0 ? t('Empty') : t(basketItemCount(items) === 1 ? '{count} item' : '{count} items',{ count:basketItemCount(items) })}
            </p>
          </div>
          <button aria-label={t('Close basket')} onClick={closeCart} style={{
            background: 'none', border: 'none', color: 'var(--taupe)',
            fontSize: 22, lineHeight: 1, padding: 8,
            minWidth: 44, minHeight: 44,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>✕</button>
        </div>

        <div className="cart-items" style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '20px 24px', WebkitOverflowScrolling: 'touch' }}>
          {items.length === 0 ? (
            <div style={{ textAlign: 'center', paddingTop: 80 }}>
              <p style={{ fontFamily: 'var(--font-display)', fontSize: 24, fontStyle: 'italic', color: 'var(--taupe)', marginBottom: 24 }}>
                <T>Your basket is empty</T>
              </p>
              <button onClick={closeCart} className="btn-text" style={{ margin: '0 auto' }}>
                <span className="line" /><T>Continue Shopping</T>
              </button>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
              {items.map(item => (
                <CartItem key={item.skuId} item={item} showImage={imagesReady}
                  onNavigate={closeCart}
                  onRemove={() => removeItem(item.skuId)}
                  onQtyChange={(q) => updateQty(item.skuId, q)} />
              ))}
            </div>
          )}
        </div>

        {items.length > 0 && (
          <div className="cart-actions" style={{ padding: '20px 24px 32px', borderTop: '1px solid var(--sand)', flexShrink: 0 }}>
            {shippingSettings?.freeShippingEnabled && (
              settlement.freeShipping ? (
                <div style={{ marginBottom: 16 }}>
                  <p style={{ fontSize: 11, color: '#1B5E20', marginBottom: 8, letterSpacing: '0.05em' }}>
                    ✓ <T>Free shipping unlocked</T>
                  </p>
                  <div style={{ height: 2, background: 'var(--osr-gold)', borderRadius: 1 }} />
                </div>
              ) : (
                <div style={{ marginBottom: 16 }}>
                  <p style={{ fontSize: 11, color: 'var(--osr-muted)', marginBottom: 8, letterSpacing: '0.05em' }}>
                    {t('Add {amount} more for free shipping',{ amount:fmtMinor(settlement.amountToFreeShippingMinor) })}
                  </p>
                  <div style={{ height: 2, background: 'var(--sand)', borderRadius: 1 }}>
                    <div style={{
                      height: '100%', background: 'var(--osr-gold)', borderRadius: 1,
                      width: `${Math.min(100, settlement.thresholdMinor > 0 ? (settlement.subtotalMinor / settlement.thresholdMinor) * 100 : 100)}%`,
                      transition: 'width 0.5s ease',
                    }} />
                  </div>
                </div>
              )
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 20 }}>
              <Row label="Subtotal" value={fmtMinor(settlement.subtotalMinor)} />
              <Row label={t('Shipping') + ' · ' + country} value={!shippingSettings ? t('Calculated at checkout') : settlement.freeShipping ? t('Free') : fmtMinor(settlement.shippingMinor)} />
              <div style={{ height: 1, background: 'var(--sand)', margin: '4px 0' }} />
              <Row label="Total" value={!shippingSettings ? (deliveryFailed ? t('Calculated at checkout') : t('Calculating…')) : fmtMinor(settlement.totalMinor)} bold />
              <p style={{ fontSize: 10, color: 'var(--osr-muted)', letterSpacing: '.04em' }}>
                {isUkVatIncluded(country, subtotal)
                  ? (currency !== 'GBP' && shippingSettings
                    ? t('UK VAT included · Charged in {currency}', { currency })
                    : t('UK VAT included'))
                  : (currency !== 'GBP' && shippingSettings
                    ? t('Charged in {currency} · Local import duties or VAT may apply on delivery', { currency })
                    : t('Local import duties or VAT may apply on delivery'))}
              </p>
            </div>

            <Link href="/checkout" onClick={() => { trackBeginCheckout(items, subtotal); closeCart() }} className="btn-primary" style={{ marginBottom: 10 }}><T>Proceed to Checkout</T></Link>
            <button onClick={closeCart} className="btn-secondary"><T>Continue Shopping</T></button>
          </div>
        )}
      </div>


    </>
  )
}

function CartItem({ item, onRemove, onQtyChange, onNavigate, showImage }) {
  const { currency, rate, ready } = useMarket()
  const { t, lang } = useLanguage()
  const locale = languageTag(lang)
  const lineMinor = calculateSettlementTotals({ linePenceList: [lineSubtotalPence(item)], currency, rate }).subtotalMinor
  const formattedLine = !ready ? '…' : formatMinorCurrency(lineMinor, currency, locale)
  const metres = item.unit === 'm'
  const decRef = React.useRef(null)
  const incRef = React.useRef(null)
  const removeRef = React.useRef(null)
  const itemHref = typeof item.href === 'string' && item.href.startsWith('/') ? item.href : ''
  const change = delta => {
    const next = metres ? addFabricLengths(item.qty, delta * FABRIC_METRE_STEP) : item.qty + delta
    if (delta > 0 && next >= basketQuantityLimit(item.stockQty, item.unit)) {
      // The increase button disables at the stock limit; keep focus on a
      // control that is still usable in the same row.
      window.requestAnimationFrame(() => {
        const target = decRef.current && !decRef.current.disabled ? decRef.current : removeRef.current
        target?.focus({ preventScroll: true })
      })
    } else if (delta < 0 && metres && next <= 1) {
      window.requestAnimationFrame(() => {
        const target = incRef.current && !incRef.current.disabled ? incRef.current : removeRef.current
        target?.focus({ preventScroll: true })
      })
    }
    onQtyChange(next)
  }
  const thumb = (
    <div style={{ width: 64, height: 64, flexShrink: 0, background: item.colourHex || 'var(--sand)', position: 'relative', overflow: 'hidden' }}>
      {showImage && item.image && <Image src={item.image} alt={storefrontCopy(item.name)} fill sizes="64px" style={{ objectFit: 'cover' }} />}
    </div>
  )
  return (
    <div style={{ display: 'flex', gap: 14 }}>
      {itemHref ? <Link href={itemHref} onClick={onNavigate} style={{ flexShrink: 0, display: 'block' }}>{thumb}</Link> : thumb}
      <div style={{ flex: 1, minWidth: 0 }}>
        <p style={{ fontFamily: 'var(--font-display)', fontSize: 15, fontWeight: 400, marginBottom: 4, color: 'var(--ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {itemHref
            ? <Link href={itemHref} onClick={onNavigate} style={{ color: 'inherit', textDecoration: 'none' }}><ProductName id={item.productId} name={storefrontCopy(item.name)} /></Link>
            : <ProductName id={item.productId} name={storefrontCopy(item.name)} />}
        </p>
        <p style={{ fontSize: 11, color: 'var(--osr-muted)', marginBottom: 10, letterSpacing: '0.04em' }}>{fabricCartItemDescription(item)}</p>
        <div className="cart-item-controls" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div className="cart-quantity" style={{ display: 'flex', alignItems: 'center', border: '1px solid var(--warm)' }}>
            <button ref={decRef} aria-label={t('Decrease quantity of {name}', { name: storefrontCopy(item.name) })} disabled={metres && item.qty <= 1} onClick={() => change(-1)} style={{ width: 36, height: 36, background: 'none', border: 'none', color: 'var(--deep)', fontSize: 16, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>−</button>
            <span style={{ minWidth: 32, textAlign: 'center', fontSize: 13, whiteSpace: 'nowrap' }}>{item.qty}{item.unit ? ` ${item.unit}` : ''}</span>
            <button ref={incRef} aria-label={t('Increase quantity of {name}', { name: storefrontCopy(item.name) })} disabled={item.qty >= basketQuantityLimit(item.stockQty, item.unit)} onClick={() => change(1)} style={{ width: 36, height: 36, background: 'none', border: 'none', color: 'var(--deep)', fontSize: 16, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>+</button>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <p style={{ fontFamily: 'var(--font-display)', fontSize: 16, color: 'var(--ink)' }}>{formattedLine}</p>
            <button ref={removeRef} aria-label={t('Remove {name} from basket', { name: storefrontCopy(item.name) })} onClick={onRemove} style={{ background: 'none', border: 'none', color: 'var(--taupe)', fontSize: 14, padding: 4, minWidth: 44, minHeight: 44, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>✕</button>
          </div>
        </div>
      </div>
    </div>
  )
}

function Row({ label, value, bold }) {
  return (
    <div style={{
      display: 'flex', justifyContent: 'space-between',
      fontSize: bold ? 14 : 12, fontWeight: bold ? 400 : 300,
      color: bold ? 'var(--ink)' : 'var(--taupe)', letterSpacing: '0.04em',
    }}>
      <span><T>{label}</T></span>
      <span style={{ fontFamily: bold ? 'var(--font-display)' : 'inherit', fontSize: bold ? 18 : 12 }}>{value}</span>
    </div>
  )
}
