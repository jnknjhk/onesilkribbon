'use client'
import { useEffect, useState, Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { useCart } from '@/lib/cart'
import { CHECKOUT_DRAFT_KEY } from '@/lib/checkout-browser'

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
        if (data.status === 'pending' && ++attempts < 15) timer = setTimeout(check, 2000)
      } catch { if (active) setStatus('unavailable') }
    }
    check()
    return () => { active = false; clearTimeout(timer); controller.abort() }
  }, [query])

  // Clean up only the unchanged basket associated with this checkout, and only
  // after server confirmation. Never clear items added while payment was processing.
  useEffect(() => {
    if (status !== 'confirmed') return
    let active = true
    const cleanBasket = async () => { try {
      const snapshot = sessionStorage.getItem('osr-checkout-basket')
      const saved = JSON.parse(snapshot || 'null')
      const providerReference = saved?.sessionId || saved?.token
      if (!providerReference || !checkoutRef) return
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(providerReference))
      const reference = [...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,'0')).join('')
      if (!active || reference !== checkoutRef || sessionStorage.getItem('osr-checkout-basket') !== snapshot) return
      if (JSON.stringify(useCart.getState().items) === JSON.stringify(saved.items)) useCart.getState().clearCart()
      if (saved.couponCode && sessionStorage.getItem('osr-welcome-code') === saved.couponCode) sessionStorage.removeItem('osr-welcome-code')
      sessionStorage.removeItem('osr-checkout-basket')
      sessionStorage.removeItem(CHECKOUT_DRAFT_KEY)
      if (saved.attempt?.storageKey && localStorage.getItem(saved.attempt.storageKey) === saved.attempt.requestKey) {
        localStorage.removeItem(saved.attempt.storageKey)
      }
    } catch {} }
    cleanBasket()
    return () => { active = false }
  }, [status, checkoutRef])

  const terminal = status === 'refunded'
    ? TERMINAL_STATUS_COPY.refunded
    : status === 'cancelled' ? TERMINAL_STATUS_COPY.cancelled : null
  if (status !== 'confirmed') return (
    <div style={{ padding: '160px 24px 100px', textAlign: 'center', minHeight: '70vh' }}>
      <StatusLive status={status} />
      <h1>{terminal ? terminal.title : status === 'checking' ? 'Checking your payment…' : status === 'pending' || status === 'unavailable' ? 'Payment confirmation pending' : 'Order not confirmed'}</h1>
      <p style={{ margin: '24px auto', maxWidth: 520 }}>
        {terminal
          ? terminal.message
          : status === 'invalid' || status === 'not-confirmed'
            ? 'Please use the confirmation link from checkout or check your order in your account.'
            : 'Please do not pay again. Your basket has been kept. Refresh this page shortly or contact us if you need help.'}
      </p>
      <Link href="/account">View my account</Link>
      <p><a href="mailto:song@onesilkribbon.com">Contact support</a></p>
    </div>
  )

  return (
    <div className="order-confirmed-wrap" style={{ minHeight: '80vh', textAlign: 'center' }}>
      <StatusLive status={status} />
      {/* Animated ribbon SVG */}
      <div style={{ width: 80, height: 80, margin: '0 auto 36px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <svg width="60" height="60" viewBox="0 0 60 60" fill="none">
          <circle cx="30" cy="30" r="28" stroke="var(--gold)" strokeWidth="1"/>
          <path d="M 10 30 Q 20 15 30 30 Q 40 45 50 30" stroke="var(--gold)" strokeWidth="1.5" fill="none" className="order-confirmed-ribbon"/>
        </svg>
      </div>

      <span className="eyebrow" style={{ marginBottom: 20 }}>Order Confirmed</span>
      <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 'clamp(36px,4vw,56px)', fontWeight: 300, color: 'var(--ink)', marginBottom: 16 }}>
        Thank you for your order
      </h1>
      <p style={{ fontFamily: 'var(--font-display)', fontSize: 20, fontStyle: 'italic', color: 'var(--taupe)', marginBottom: 48 }}>
        Your payment has been confirmed
      </p>

      {/* Order details card */}
      <div className="order-confirmed-card" style={{ maxWidth: 480, margin: '0 auto 48px', background: 'var(--sand)', textAlign: 'left' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Row label="Order number" value={orderNumber} />
          <Row label="Estimated dispatch" value="Within 2 business days" />
          <Row label="Delivery" value="5–14 days after dispatch" />
          <div style={{ height: 1, background: 'var(--warm)' }} />
          <p style={{ fontSize: 12, color: 'var(--taupe)', lineHeight: 1.8 }}>
            Please check your inbox for your confirmation email. You&apos;ll receive a shipping notification with your tracking number once your order is dispatched.
          </p>
          <p style={{ fontSize: 11, color: 'var(--taupe)', marginTop: 8 }}>
            Need help? <a href="mailto:song@onesilkribbon.com" className="checkout-text-link">song@onesilkribbon.com</a>
          </p>
        </div>
      </div>

      {/* Actions */}
      <div style={{ display: 'flex', gap: 16, justifyContent: 'center', flexWrap: 'wrap' }}>
        {/* Each action is one link styled as a button: one element, one tab stop. */}
        <Link href={`/track-order?order=${orderNumber}`} className="btn-primary"
          style={{ width: 'auto', padding: '16px 40px' }}>
          Track My Order
        </Link>
        <Link href="/collections" className="btn-secondary"
          style={{ width: 'auto', padding: '16px 40px' }}>
          Continue Shopping
        </Link>
      </div>

      <style dangerouslySetInnerHTML={{ __html: `
        .order-confirmed-wrap { padding: 140px 40px 100px; }
        .order-confirmed-card { padding: 28px; border-radius: 0; box-shadow: none; }
        .checkout-text-link { color: var(--deep); text-decoration: underline; text-underline-offset: 3px; }
        .order-confirmed-ribbon { animation: drawCheck 1s 0.3s ease forwards; stroke-dasharray: 60; stroke-dashoffset: 60; }
        @keyframes drawCheck{to{stroke-dashoffset:0}}
        @media (max-width: 600px) { .order-confirmed-card { padding: 20px; } }
        @media (max-width: 400px) {
          .order-confirmed-wrap { padding: 140px 20px 100px; }
          .order-confirmed-card { padding: 24px 20px; }
        }
        @media (prefers-reduced-motion: reduce) {
          .order-confirmed-ribbon { animation: none; stroke-dashoffset: 0; }
        }
      ` }} />
    </div>
  )
}

function Row({ label, value }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 20, flexWrap: 'wrap' }}>
      <span style={{ fontSize: 10, letterSpacing: '0.18em', textTransform: 'uppercase', color: 'var(--taupe)' }}>{label}</span>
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
