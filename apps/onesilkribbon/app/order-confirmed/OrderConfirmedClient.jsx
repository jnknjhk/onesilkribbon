'use client'
import { useEffect, useState, Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { useAuth } from '@osr/core/lib/auth'
import { T, useLanguage } from '@/components/Language'
import { useCart } from '@/lib/cart'
import { CHECKOUT_DRAFT_KEY, clearCheckoutRequestKey } from '@/lib/checkout-browser'
import { formatMajorCurrency } from '@/lib/markets'
import { languageTag } from '@/lib/locale-paths'
import { trackConfirmedPurchase } from '@/lib/storefront-analytics'

const STATUS_ANNOUNCEMENTS = {
  checking: 'Checking your payment…',
  pending: 'Payment confirmation pending',
  unavailable: 'Payment confirmation pending',
  invalid: 'Order not confirmed',
  'not-confirmed': 'Order not confirmed',
  refunded: 'Your payment was refunded',
  cancelled: 'This order was cancelled',
  confirmed: 'Thank you for your order',
}

const TERMINAL_STATUS_COPY = {
  refunded: {
    title: 'Your payment was refunded',
    message: 'Your payment was refunded — no further action is required. Please do not pay again for this order.',
  },
  cancelled: {
    title: 'This order was cancelled',
    message: 'This order was cancelled. No payment was taken, and you do not need to pay again.',
  },
}

function StatusLive({ status }) {
  return <span className="osr-sr-only" role="status" aria-live="polite" aria-atomic="true">{STATUS_ANNOUNCEMENTS[status] || ''}</span>
}

function OrderConfirmedContent() {
  const params = useSearchParams()
  const orderNumber = params.get('order') || ''
  const [status, setStatus] = useState('checking')
  const [checkoutRef, setCheckoutRef] = useState('')
  const [conversion, setConversion] = useState(null)
  const [pollExhausted, setPollExhausted] = useState(false)
  const [retryCount, setRetryCount] = useState(0)
  const [copied, setCopied] = useState(false)
  const { user } = useAuth()
  const { lang } = useLanguage()
  const query = new URLSearchParams({order:orderNumber}).toString()

  useEffect(() => {
    let active = true
    let timer
    let attempts = 0
    const controller = new AbortController()
    const check = async () => {
      try {
        const response = await fetch('/api/order-status?' + query, { cache: 'no-store', signal: controller.signal })
        const data = await response.json()
        if (!active) return
        if (!response.ok) { setStatus(response.status === 503 ? 'unavailable' : 'invalid'); return }
        setStatus(data.status)
        setCheckoutRef(data.checkoutReference || '')
        if (data.conversion) setConversion(data.conversion)
        if (data.status === 'pending') {
          if (++attempts < 15) timer = setTimeout(check, 2000)
          else setPollExhausted(true)
        }
      } catch { if (active) setStatus('unavailable') }
    }
    check()
    return () => { active = false; clearTimeout(timer); controller.abort() }
  }, [query, retryCount])

  // Clean up only the unchanged basket associated with this checkout, and only
  // after server confirmation. Never clear items added while payment was processing.
  useEffect(() => {
    if (status !== 'confirmed') return
    try {
      localStorage.setItem('osr_popup', JSON.stringify({ purchased: true }))
    } catch {}
    let active = true
    const cleanBasket = async () => { try {
      const snapshot = sessionStorage.getItem('osr-checkout-basket')
      const saved = JSON.parse(snapshot || 'null')
      let matchedItems = []
      const providerReference = saved?.sessionId || saved?.token
      const clearMatchedBasket = async () => {
        if (!providerReference || !checkoutRef) return
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(providerReference))
        const reference = [...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,'0')).join('')
        if (!active || reference !== checkoutRef || sessionStorage.getItem('osr-checkout-basket') !== snapshot) return
        matchedItems = Array.isArray(saved.items) ? saved.items : []
        if (JSON.stringify(useCart.getState().items) === JSON.stringify(saved.items)) useCart.getState().clearCart()
        if (saved.couponCode && sessionStorage.getItem('osr-welcome-code') === saved.couponCode) sessionStorage.removeItem('osr-welcome-code')
        sessionStorage.removeItem('osr-checkout-basket')
        sessionStorage.removeItem(CHECKOUT_DRAFT_KEY)
        if (saved.attempt?.storageKey && saved.attempt?.requestKey) {
          clearCheckoutRequestKey(saved.attempt.storageKey, saved.attempt.requestKey)
        }
      }
      await clearMatchedBasket()
      if (active && orderNumber && conversion?.value > 0) {
        trackConfirmedPurchase({
          orderNumber,
          value: conversion.value,
          currency: conversion.currency,
          fxRate: conversion.fxRate || 1,
          items: matchedItems,
        })
      }
    } catch {} }
    cleanBasket()
    return () => { active = false }
  }, [status, checkoutRef, orderNumber, conversion])

  const copyOrderNumber = async () => {
    if (!orderNumber) return
    try {
      await navigator.clipboard.writeText(orderNumber)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {}
  }

  const terminal = status === 'refunded'
    ? TERMINAL_STATUS_COPY.refunded
    : status === 'cancelled' ? TERMINAL_STATUS_COPY.cancelled : null
  const isWaiting = status === 'checking' || (status === 'pending' && !pollExhausted)
  const canRetryStatus = status === 'unavailable' || (status === 'pending' && pollExhausted)

  if (status !== 'confirmed') return (
    <div style={{ padding: '140px 24px 100px', textAlign: 'center', minHeight: '70vh', background: 'var(--cream)' }}>
      <StatusLive status={status} />
      <div style={{ maxWidth: 500, margin: '0 auto', background: 'var(--sand)', padding: '40px 28px', textAlign: 'center' }}>
        {isWaiting && <div className="account-spinner" style={{ width: 24, height: 24, margin: '0 auto 20px' }} aria-hidden="true" />}
        <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 'clamp(26px,3.2vw,34px)', fontWeight: 300, color: 'var(--ink)', marginBottom: 16 }}>
          {terminal ? terminal.title : status === 'checking' ? 'Checking your payment…' : status === 'pending' || status === 'unavailable' ? 'Payment confirmation pending' : 'Order not confirmed'}
        </h1>
        {orderNumber && (
          <p style={{ fontSize: 12, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--deep)', marginBottom: 16 }}>
            Order reference: <strong>{orderNumber}</strong>
          </p>
        )}
        <p style={{ margin: '0 auto 28px', maxWidth: 420, fontSize: 13, color: 'var(--deep)', lineHeight: 1.8 }}>
          {terminal
            ? <T>{terminal.message}</T>
            : status === 'invalid' || status === 'not-confirmed'
              ? <T>This confirmation link has expired or could not be verified. If you already paid, check your confirmation email, track your order below, or sign in to your account.</T>
              : <T>Please do not pay again. Your basket has been kept. Refresh this page shortly or contact us if you need help.</T>}
        </p>
        <div style={{ display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap', marginBottom: 20 }}>
          {canRetryStatus && (
            <button type="button" className="btn-primary" style={{ width: 'auto', padding: '14px 28px' }} onClick={() => { setPollExhausted(false); setStatus('checking'); setRetryCount(c => c + 1) }}>
              <T>Check status again</T>
            </button>
          )}
          {orderNumber && (status === 'invalid' || status === 'not-confirmed') && (
            <Link href={`/track-order?order=${encodeURIComponent(orderNumber)}`} className="btn-primary" style={{ width: 'auto', padding: '14px 28px' }}>
              <T>Track My Order</T>
            </Link>
          )}
          <Link href="/account" className={canRetryStatus || (orderNumber && (status === 'invalid' || status === 'not-confirmed')) ? 'btn-secondary' : 'btn-primary'} style={{ width: 'auto', padding: '14px 28px' }}>
            <T>View my account</T>
          </Link>
        </div>
        <p style={{ fontSize: 12, color: 'var(--osr-muted)' }}>
          Need help? <a href={`mailto:song@onesilkribbon.com${orderNumber ? `?subject=${encodeURIComponent(`Order ${orderNumber}`)}` : ''}`} className="checkout-text-link">Contact support</a>
        </p>
      </div>
    </div>
  )

  return (
    <div className="order-confirmed-wrap" style={{ minHeight: '80vh', textAlign: 'center' }}>
      <StatusLive status={status} />
      {/* Animated ribbon SVG */}
      <div style={{ width: 80, height: 80, margin: '0 auto 36px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <svg width="60" height="60" viewBox="0 0 60 60" fill="none" aria-hidden="true">
          <circle cx="30" cy="30" r="28" stroke="var(--osr-gold)" strokeWidth="1"/>
          <path d="M 10 30 Q 20 15 30 30 Q 40 45 50 30" stroke="var(--osr-gold)" strokeWidth="1.5" fill="none" className="order-confirmed-ribbon"/>
        </svg>
      </div>

      <span className="eyebrow" style={{ marginBottom: 20 }}><T>Order Confirmed</T></span>
      <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 'clamp(36px,4vw,56px)', fontWeight: 300, color: 'var(--ink)', marginBottom: 16 }}>
        <T>Thank you for your order</T>
      </h1>
      <p style={{ fontFamily: 'var(--font-display)', fontSize: 20, fontStyle: 'italic', color: 'var(--osr-muted)', marginBottom: 48 }}>
        <T>Your payment has been confirmed</T>
      </p>

      {/* Order details card */}
      <div className="order-confirmed-card" style={{ maxWidth: 480, margin: '0 auto 48px', background: 'var(--sand)', textAlign: 'left' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Row
            label={<T>Order number</T>}
            value={(
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
                <span>{orderNumber}</span>
                {orderNumber && (
                  <button
                    type="button"
                    onClick={copyOrderNumber}
                    style={{ background: 'none', border: '1px solid var(--warm)', padding: '2px 8px', fontSize: 10, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--deep)', cursor: 'pointer' }}
                  >
                    <T>{copied ? 'Copied' : 'Copy'}</T>
                  </button>
                )}
              </span>
            )}
          />
          {conversion?.value > 0 && (
            <Row label={<T>Total paid</T>} value={formatMajorCurrency(conversion.value, conversion.currency || 'GBP', languageTag(lang), conversion.provider || 'stripe')} />
          )}
          <Row label={<T>Estimated dispatch</T>} value={<T>Within 2 business days</T>} />
          <Row label={<T>Delivery</T>} value={<T>7–15 business days after dispatch</T>} />
          <div style={{ height: 1, background: 'var(--warm)' }} />
          <p style={{ fontSize: 12, color: 'var(--deep)', lineHeight: 1.8 }}>
            <T>Please check your inbox for your confirmation email. You&apos;ll receive a shipping notification with your tracking number once your order is dispatched.</T>
          </p>
          <p style={{ fontSize: 11, color: 'var(--deep)', marginTop: 8 }}>
            <T>Need help?</T>{' '}<a href="mailto:song@onesilkribbon.com" className="checkout-text-link">song@onesilkribbon.com</a>
          </p>
        </div>
      </div>

      {!user && (
        <div style={{ maxWidth: 480, margin: '0 auto 36px', padding: '20px 24px', border: '1px solid var(--sand)', background: '#fff', textAlign: 'left' }}>
          <p style={{ fontSize: 10, letterSpacing: '.2em', textTransform: 'uppercase', color: 'var(--osr-gold)', marginBottom: 8 }}><T>Save for next time</T></p>
          <p style={{ fontSize: 13, color: 'var(--osr-muted)', lineHeight: 1.75, marginBottom: 14 }}>
            <T>Create an account with the email you used at checkout to view all orders, track deliveries in one place, and speed up future orders.</T>
          </p>
          <Link href="/login?next=/account/orders" className="checkout-text-link" style={{ fontSize: 12 }}>
            <T>Create an account or sign in →</T>
          </Link>
        </div>
      )}

      {/* Actions */}
      <div style={{ display: 'flex', gap: 16, justifyContent: 'center', flexWrap: 'wrap' }}>
        {/* Each action is one link styled as a button: one element, one tab stop. */}
        <Link href={`/track-order?order=${encodeURIComponent(orderNumber)}`} className="btn-primary"
          style={{ width: 'auto', padding: '16px 40px' }}>
          <T>Track My Order</T>
        </Link>
        <Link href="/collections" className="btn-secondary"
          style={{ width: 'auto', padding: '16px 40px' }}>
          <T>Continue Shopping</T>
        </Link>
      </div>


    </div>
  )
}

function Row({ label, value }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 20, flexWrap: 'wrap', alignItems: 'center' }}>
      <span style={{ fontSize: 10, letterSpacing: '0.18em', textTransform: 'uppercase', color: 'var(--osr-muted)' }}>{label}</span>
      <span style={{ fontSize: 13, color: 'var(--ink)', textAlign: 'right', overflowWrap: 'anywhere' }}>{value}</span>
    </div>
  )
}

export default function OrderConfirmedPage() {
  return (
    <Suspense fallback={<div style={{ paddingTop: 200, textAlign: 'center' }}>Loading…</div>}>
      <OrderConfirmedContent />
    </Suspense>
  )
}
