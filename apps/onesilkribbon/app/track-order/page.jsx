'use client'
import { storefrontCopy } from '@/lib/storefront-copy'
import { useEffect, useRef, useState, Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { useAuth } from '@osr/core/lib/auth'

const STATUS_STEPS = ['Order Placed', 'Processing', 'Dispatched', 'In Transit', 'Delivered']
const STATUS_LABELS = {
  Pending: 'Pending',
  InfoReceived: 'Label created',
  InTransit: 'In transit',
  OutForDelivery: 'Out for delivery',
  AttemptFail: 'Delivery attempt failed',
  Delivered: 'Delivered',
  Exception: 'Delivery exception',
  Expired: 'Tracking expired',
  Processing: 'Processing',
  pending: 'Order placed',
  paid: 'Processing',
  shipped: 'In transit',
  delivered: 'Delivered',
  refunded: 'Refunded',
  cancelled: 'Cancelled',
}
function statusLabel(status) {
  if (STATUS_LABELS[status]) return STATUS_LABELS[status]
  return typeof status === 'string' && status
    ? status.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, char => char.toUpperCase())
    : 'Pending'
}
function trackingErrorMessage(status, retryAfter) {
  if (status === 404) return 'Order not found. Please check your order number and email address.'
  if (status === 429) {
    const secs = Number(retryAfter)
    return Number.isFinite(secs) && secs > 0
      ? `Too many tracking requests. Please wait ${Math.ceil(secs)} seconds and try again.`
      : 'Too many tracking requests. Please wait a moment and try again.'
  }
  if (status >= 500) return 'Tracking is temporarily unavailable. Please try again.'
  return 'We could not check this order. Please check your order number and email address and try again.'
}
function trackEstimate(order) {
  if (['refunded', 'cancelled'].includes(String(order.status).toLowerCase())) return null
  const value = order.estimatedDelivery
  return Boolean(value) && value !== 'To be confirmed' ? value : 'Estimated delivery to be confirmed'
}

function TrackOrderContent() {
  const params = useSearchParams()
  const { user } = useAuth()
  const [orderNum, setOrderNum] = useState(params.get('order') || '')
  const [email, setEmail] = useState('')
  const [result, setResult] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const emailPrefilled = useRef(false)
  const resultRef = useRef(null)

  useEffect(() => {
    if (user?.email && !emailPrefilled.current) {
      emailPrefilled.current = true
      setEmail(prev => prev || user.email)
    }
  }, [user?.email])

  useEffect(() => {
    if (!result) return
    resultRef.current?.focus({ preventScroll: true })
    resultRef.current?.scrollIntoView({ block: 'start', behavior: 'instant' })
  }, [result])

  const handleTrack = async (e) => {
    e.preventDefault()
    if (!orderNum.trim() || !email.trim()) {
      setError('Please enter both your order number and email address.')
      return
    }
    setLoading(true); setError(''); setResult(null)
    try {
      // 订单号是可猜的，所以查询必须带上下单邮箱——接口那边会两个一起校验
      const headers = { 'Content-Type': 'application/json' }
      if (typeof user !== 'undefined' && user?.accessToken) headers.Authorization = `Bearer ${user.accessToken}`
      const res = await fetch(
        '/api/tracking', {
          method:'POST', headers, credentials: 'same-origin',
          body: JSON.stringify({ order: orderNum.trim(), email: email.trim() }), cache: 'no-store',
        }
      )
      if (!res.ok) { setError(trackingErrorMessage(res.status, res.headers?.get?.('retry-after'))); setLoading(false); return }
      const data = await res.json()
      setResult(data)
    } catch {
      setError('Unable to fetch tracking information. Please try again.')
    }
    setLoading(false)
  }

  const copyTrackingNumber = async (trackingNumber) => {
    if (!trackingNumber) return
    try {
      await navigator.clipboard.writeText(trackingNumber)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {}
  }


  return (
    <div className="tracking-page" style={{ paddingTop: 120, minHeight: '80vh', background: 'var(--cream)' }}>
      <div className="tracking-content" style={{ maxWidth: 640, margin: '0 auto', padding: '40px 40px 100px' }}>

        {/* Header */}
        <div className="tracking-header" style={{ textAlign: 'center', marginBottom: 60 }}>
          <span className="eyebrow" style={{ marginBottom: 20 }}>One Silk Ribbon</span>
          <h1 className="display-title" style={{ marginBottom: 16 }}>Track Your <em>Order</em></h1>
          <p style={{ fontSize: 15, fontWeight: 400, color: 'var(--osr-muted)', lineHeight: 1.9 }}>
            Enter your order number and the email address you used at checkout
            to see the latest shipping status. Both can be found in your confirmation email.
          </p>
          {user && (
            <p style={{ fontSize: 13, color: 'var(--osr-muted)', marginTop: 12 }}>
              Signed in? <Link href="/account/orders" className="checkout-text-link">View all orders in My Orders →</Link>
            </p>
          )}
        </div>

        {/* Search form */}
        <form onSubmit={handleTrack} aria-label="Track your order" aria-busy={loading} style={{ marginBottom: 48 }}>
          <label htmlFor="tracking-order" className="input-label">Order number</label>
          <input
            id="tracking-order" name="order" className="input" value={orderNum} required maxLength={100} autoCapitalize="characters" spellCheck={false}
            onChange={e => setOrderNum(e.target.value)}
            placeholder="e.g. OSR-20270102-K7M3Q9"
            style={{ width: '100%', marginBottom: 12 }}
          />
          <label htmlFor="tracking-email" className="input-label">Email address used at checkout</label>
          <div className="tracking-search" style={{ display: 'flex', gap: 0 }}>
            <input
              id="tracking-email" name="email" className="input" type="email" value={email} autoComplete="email" required maxLength={254}
              onChange={e => setEmail(e.target.value)}
              placeholder="you@example.com"
              style={{ flex: 1, borderRight: 'none', minWidth: 0 }}
            />
            <button type="submit" className="btn-primary" style={{ width: 'auto', minWidth: 120, padding: '0 32px', whiteSpace: 'nowrap' }} disabled={loading}>
              {loading ? '…' : 'Track'}
            </button>
          </div>
        </form>

        {error && (
          <div role="alert" style={{ background: '#FEF2F2', border: '1px solid #FCA5A5', padding: '14px 16px', marginBottom: 32, fontSize: 13, color: '#B91C1C', lineHeight: 1.6 }}>
            {error}
          </div>
        )}

        {result && (() => {
          const d = result
          const label = statusLabel(d.status)
          const closed = ['refunded', 'cancelled'].includes(String(d.status).toLowerCase())
          const deliveryIssue = ['AttemptFail', 'Exception', 'Expired'].includes(String(d.status))
          const trackingLine = [d.carrier, d.trackingNumber].filter(Boolean).join(' · ')
          const destinationLine = [d.shippingName, d.shippingCity, d.shippingCountry].filter(Boolean).join(' · ')
          const estimate = trackEstimate(d)
          return (
            <div ref={resultRef} className="tracking-result" role="region" aria-label="Order tracking result" tabIndex={-1}>
              {/* Order header */}
              <div style={{ background: 'var(--sand)', padding: '24px 28px', marginBottom: 2 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
                  <div>
                    <p className="eyebrow" style={{ marginBottom: 6 }}>Order {d.orderNumber}</p>
                    <p style={{ fontFamily: 'var(--font-display)', fontSize: 20, color: 'var(--ink)' }}>{label}</p>
                    {destinationLine && (
                      <p style={{ fontSize: 12, color: 'var(--deep)', marginTop: 6 }}>{destinationLine}</p>
                    )}
                  </div>
                  <div className="tracking-carrier" style={{ textAlign: 'right' }}>
                    {d.trackingNumber && (
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, marginBottom: 4, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                        <p style={{ fontSize: 11, color: 'var(--deep)' }}>{trackingLine}</p>
                        <button
                          type="button"
                          onClick={() => copyTrackingNumber(d.trackingNumber)}
                          style={{ background: 'none', border: '1px solid var(--warm)', padding: '2px 8px', fontSize: 10, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--deep)', cursor: 'pointer' }}
                        >
                          {copied ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                    )}
                    {d.trackingUrl && (
                      <p style={{ marginBottom: 4 }}>
                        <a href={d.trackingUrl} target="_blank" rel="noopener noreferrer" style={{ fontSize: 11, color: 'var(--osr-gold)', textDecoration: 'underline', textUnderlineOffset: 3 }}>
                          Track with carrier ↗
                        </a>
                      </p>
                    )}
                    {estimate && (
                      <p style={{ fontSize: 11, color: 'var(--osr-muted)' }}>
                        {estimate === 'Estimated delivery to be confirmed'
                          ? estimate
                          : <>Est. delivery: <strong style={{ color: 'var(--deep)', fontWeight: 400 }}>{estimate}</strong></>}
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {(d.stale || d.degraded) && (
                <div role="status" style={{ background: '#FFFBEB', border: '1px solid #F59E0B', padding: '12px 16px', marginBottom: 2, fontSize: 12, color: '#92400E', lineHeight: 1.6 }}>
                  Live carrier updates are temporarily unavailable. Showing the latest saved tracking information.
                </div>
              )}

              {deliveryIssue && (
                <div role="alert" style={{ background: '#FEF2F2', border: '1px solid #FCA5A5', padding: '14px 18px', marginBottom: 2, fontSize: 13, color: '#B91C1C', lineHeight: 1.6 }}>
                  There is a delivery alert on this parcel ({label}). Please check the carrier updates below or{' '}
                  <a href={`mailto:song@onesilkribbon.com?subject=${encodeURIComponent(`Delivery help for order ${d.orderNumber}`)}`} className="checkout-text-link" style={{ color: '#B91C1C' }}>
                    contact us with order {d.orderNumber}
                  </a>.
                </div>
              )}

              {/* Progress bar */}
              {closed ? (
                <div style={{ background: 'var(--mist)', padding: '28px', marginBottom: 2 }}>
                  <p style={{ fontSize: 13, color: 'var(--deep)', lineHeight: 1.8 }}>
                    This order is {label.toLowerCase()} and is no longer in delivery.
                  </p>
                </div>
              ) : (
                <div style={{ background: 'var(--mist)', padding: '28px', marginBottom: 2 }}>
                  <ol className="tracking-steps" aria-label="Delivery progress">
                    {STATUS_STEPS.map((s, i) => (
                      <li key={s} aria-current={i === d.statusStep ? 'step' : undefined} style={{ color: i <= d.statusStep ? 'var(--deep)' : 'var(--osr-muted)' }}>
                        <span className="tracking-dot" aria-hidden="true" style={{
                          width: 12, height: 12, borderRadius: '50%',
                          background: i <= d.statusStep ? 'var(--osr-gold)' : 'var(--warm)',
                          border: i === d.statusStep ? '3px solid var(--cream)' : 'none',
                          boxShadow: i === d.statusStep ? '0 0 0 2px var(--osr-gold)' : 'none',
                          transition: 'background 0.5s',
                        }} />
                        <span>{s}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              )}

              {/* Events timeline */}
              <div style={{ background: 'var(--sand)', padding: '24px 28px' }}>
                <p className="eyebrow" style={{ marginBottom: 24 }}>Shipping History</p>
                <ol style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 0 }}>
                  {d.events.map((ev, i) => {
                    const meta = [ev.location, ev.date].filter(Boolean).join(' · ')
                    return (
                      <li key={i} style={{ display: 'flex', gap: 20, paddingBottom: i < d.events.length - 1 ? 24 : 0, position: 'relative' }}>
                        {/* Timeline line */}
                        {i < d.events.length - 1 && (
                          <div aria-hidden="true" style={{ position: 'absolute', left: 5, top: 12, bottom: 0, width: 1, background: 'var(--warm)' }} />
                        )}
                        <div aria-hidden="true" style={{ width: 11, height: 11, borderRadius: '50%', background: i === 0 ? 'var(--osr-gold)' : 'var(--warm)', flexShrink: 0, marginTop: 3, zIndex: 1 }} />
                        <div>
                          <p style={{ fontSize: 13, color: 'var(--ink)', marginBottom: 4, fontWeight: 400 }}>{storefrontCopy(ev.message)}</p>
                          {meta && <p style={{ fontSize: 11, color: 'var(--osr-muted)' }}>{meta}</p>}
                        </div>
                      </li>
                    )
                  })}
                </ol>
              </div>
            </div>
          )
        })()}

        {/* Help */}
        <div style={{ marginTop: 48, textAlign: 'center', padding: '28px', background: 'var(--mist)', borderTop: '1px solid var(--sand)' }}>
          <p style={{ fontSize: 14, fontWeight: 400, color: 'var(--taupe)', lineHeight: 1.9 }}>
            Can&apos;t find your order? <a href="mailto:song@onesilkribbon.com" className="checkout-text-link">Contact us</a> and we&apos;ll help you track it down.
          </p>
        </div>
      </div>

    </div>
  )
}

export default function TrackOrderPage() {
  return (
    <Suspense fallback={<div style={{ paddingTop: 200, textAlign: 'center' }}>Loading…</div>}>
      <TrackOrderContent />
    </Suspense>
  )
}
