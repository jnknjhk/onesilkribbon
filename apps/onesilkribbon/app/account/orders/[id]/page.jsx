'use client'
import { storefrontCopy } from '@/lib/storefront-copy'
import { useState, useEffect } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import AccountLayout from '@osr/core/components/AccountLayout'
import { useAuth } from '@osr/core/lib/auth'
import AccountOrdersError from '@/components/AccountOrdersError'
import OrderStatusBadge from '@/components/OrderStatusBadge'
import { TRACKABLE_ORDER_STATUSES } from '@/lib/order-status'
import { formatMajorCurrency } from '@/lib/markets'

// 订单状态进度条步骤（覆盖系统全部可追踪状态：pending/paid/shipped/delivered）
const STEPS = ['pending', 'paid', 'shipped', 'delivered']
const STEP_LABEL = { pending: 'Order Placed', paid: 'Payment Confirmed', shipped: 'Shipped', delivered: 'Delivered' }

function OrderProgress({ status }) {
  const currentIdx = STEPS.indexOf(status)
  if (currentIdx === -1) return null
  const inset = 50 / STEPS.length
  const span = 100 - inset * 2
  return (
    <div style={{ padding: '24px 0 8px' }}>
      <div role="list" style={{ display: 'flex', alignItems: 'flex-start', position: 'relative' }}>
        {/* 连接线 */}
        <div className="account-progress-line" aria-hidden="true" style={{ position: 'absolute', top: 10, left: `${inset}%`, right: `${inset}%`, height: 1, background: 'var(--sand)' }} />
        <div className="account-progress-line" aria-hidden="true" style={{ position: 'absolute', top: 10, left: `${inset}%`, width: `${(currentIdx / (STEPS.length - 1)) * span}%`, height: 1, background: 'var(--gold)', transition: 'width 0.6s ease' }} />

        {STEPS.map((step, i) => {
          const done = i < currentIdx
          const current = i === currentIdx
          return (
            <div key={step} role="listitem" aria-current={current ? 'step' : undefined} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, position: 'relative', zIndex: 1 }}>
              <div className="account-progress-dot" style={{
                width: 20, height: 20, borderRadius: '50%',
                background: done ? 'var(--gold)' : '#fff',
                border: `1.5px solid ${done || current ? 'var(--gold)' : 'var(--sand)'}`,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                transition: 'all 0.4s ease',
              }}>
                {done ? (
                  <svg width="10" height="10" viewBox="0 0 12 12" fill="none">
                    <polyline points="2,6 5,9 10,3" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
                  </svg>
                ) : current ? (
                  <span aria-hidden="true" style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--gold)' }} />
                ) : null}
              </div>
              <p style={{ fontSize: 9, letterSpacing: '.08em', textTransform: 'uppercase', color: done || current ? 'var(--gold)' : 'var(--taupe)', textAlign: 'center', lineHeight: 1.4 }}>
                {STEP_LABEL[step]}
              </p>
            </div>
          )
        })}
      </div>
    </div>
  )
}

export default function OrderDetailPage() {
  const { id } = useParams()
  const { user, refreshSession } = useAuth()
  const [order, setOrder] = useState(null)
  const [items, setItems] = useState([])
  const [tracking, setTracking] = useState([])
  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const userId = user?.id ?? null

  useEffect(() => {
    if (!user || !userId || !id) return
    const controller = new AbortController()
    setLoading(true); setNotFound(false); setError(''); setOrder(null)
    const run = async (token) => fetch(`/api/user/orders?id=${encodeURIComponent(id)}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      signal: controller.signal, credentials: 'same-origin', cache: 'no-store',
    })
    ;(async () => {
      let r = await run(user.accessToken)
      if (r.status === 401 && typeof refreshSession === 'function' && !controller.signal.aborted) {
        const refreshed = await refreshSession().catch(() => null)
        if (refreshed?.accessToken && refreshed.accessToken !== user.accessToken && !controller.signal.aborted) {
          r = await run(refreshed.accessToken)
        }
      }
      if (controller.signal.aborted) return null
      if (r.status === 404) { setNotFound(true); return null }
      if (!r.ok) {
        const err = new Error(r.status === 401 ? 'session-expired' : 'unavailable')
        err.status = r.status
        throw err
      }
      return r.json()
    })()
      .then(data => {
        if (!data || controller.signal.aborted) return
        if (!data.order || !Array.isArray(data.items) || !Array.isArray(data.tracking)) throw new Error('unavailable')
        setOrder(data.order)
        setItems(data.items || [])
        setTracking(data.tracking || [])
      })
      .catch(err => {
        if (!controller.signal.aborted) {
          setError(
            err?.status === 401 || err?.message === 'session-expired'
              ? 'session-expired'
              : 'We could not load this order right now. Please try again.'
          )
        }
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, id, retry])

  const fmtDate = s => new Date(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
  const fmtTime = s => new Date(s).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  const fmtGBP = n => `£${Number(n).toFixed(2)}`
  const orderCurrency = String(order?.settlement_currency || 'GBP').toUpperCase()
  const useSettled = orderCurrency !== 'GBP' && order?.settlement_total != null
  const fmtOrder = (settledVal, gbpVal) => useSettled && settledVal != null ? formatMajorCurrency(settledVal, orderCurrency) : fmtGBP(gbpVal)

  return (
    <AccountLayout>
      {/* 面包屑 */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 24, flexWrap: 'wrap', minWidth: 0 }}>
        <Link href="/account/orders" style={{ fontSize: 11, color: 'var(--taupe)', textDecoration: 'none', letterSpacing: '.06em' }}>My Orders</Link>
        <span style={{ color: 'var(--warm)', fontSize: 11 }}>›</span>
        <span style={{ fontSize: 11, color: 'var(--ink)', minWidth: 0, overflowWrap: 'anywhere' }}>{order?.order_number || '…'}</span>
      </div>

      {loading ? (
        <div style={{ padding: '80px 0', textAlign: 'center' }}>
          <div className="account-spinner" style={{ width: 22, height: 22, margin: '0 auto' }} />
        </div>
      ) : error ? (
        <div style={{ background: '#fff', border: '1px solid var(--sand)' }}>
          <AccountOrdersError error={error} retry={() => setRetry(value => value + 1)} />
        </div>
      ) : notFound ? (
        <div style={{ padding: '60px 0', textAlign: 'center' }}>
          <p style={{ fontSize: 14, color: 'var(--taupe)', marginBottom: 20 }}>Order not found.</p>
          <Link href="/account/orders" style={{ fontSize: 11, color: 'var(--gold)', letterSpacing: '.12em', textTransform: 'uppercase' }}>← Back to Orders</Link>
        </div>
      ) : order && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>

          {/* 标题 + 状态 */}
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
            <div style={{ minWidth: 0 }}>
              <p style={{ fontSize: 10, letterSpacing: '.32em', textTransform: 'uppercase', color: 'var(--gold)', marginBottom: 6 }}>Order</p>
              <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 24, fontWeight: 300, color: 'var(--ink)', minWidth: 0, overflowWrap: 'anywhere' }}>{order.order_number}</h1>
              <p style={{ fontSize: 12, color: 'var(--taupe)', marginTop: 4 }}>Placed {fmtDate(order.created_at)}</p>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <OrderStatusBadge status={order.status} large />
              <button
                type="button"
                className="no-print"
                onClick={() => window.print()}
                style={{ minHeight: 36, padding: '6px 14px', border: '1px solid var(--warm)', background: 'transparent', color: 'var(--deep)', fontSize: 10, letterSpacing: '.14em', textTransform: 'uppercase', cursor: 'pointer', fontFamily: 'var(--font-body)' }}
              >
                Print Receipt
              </button>
            </div>
          </div>

          {/* 状态进度 */}
          {TRACKABLE_ORDER_STATUSES.includes(order.status) && (
            <div style={{ background: '#fff', border: '1px solid var(--sand)', padding: '20px 24px 24px' }}>
              <p style={{ fontSize: 9, letterSpacing: '.22em', textTransform: 'uppercase', color: 'var(--taupe)', marginBottom: 4 }}>Order Progress</p>
              <OrderProgress status={order.status} />
            </div>
          )}

          {/* 物流追踪 */}
          {order.tracking_number && (
            <div style={{ background: '#fff', border: '1px solid var(--sand)', padding: '20px 24px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16, gap: 12, flexWrap: 'wrap' }}>
                <p style={{ fontSize: 9, letterSpacing: '.22em', textTransform: 'uppercase', color: 'var(--osr-muted)' }}>Tracking</p>
                <div style={{ textAlign: 'right' }}>
                  <p style={{ fontSize: 12, color: 'var(--ink)', fontWeight: 400 }}>{order.tracking_number}</p>
                  {order.tracking_carrier && <p style={{ fontSize: 10, color: 'var(--osr-muted)', marginTop: 2 }}>{order.tracking_carrier}</p>}
                  <div className="no-print" style={{ display: 'flex', gap: 12, justifyContent: 'flex-end', marginTop: 6, flexWrap: 'wrap' }}>
                    {order.tracking_url && (
                      <a href={order.tracking_url} target="_blank" rel="noopener noreferrer" style={{ fontSize: 11, color: 'var(--osr-gold)', textDecoration: 'underline', textUnderlineOffset: 3 }}>
                        Track with carrier ↗
                      </a>
                    )}
                    <Link href={`/track-order?order=${encodeURIComponent(order.order_number)}`} style={{ fontSize: 11, color: 'var(--deep)', textDecoration: 'underline', textUnderlineOffset: 3 }}>
                      Live tracking page →
                    </Link>
                  </div>
                </div>
              </div>

              {tracking.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
                  {tracking.map((ev, i) => (
                    <div key={ev.id} style={{ display: 'flex', gap: 16, paddingBottom: i < tracking.length - 1 ? 16 : 0 }}>
                      {/* 时间线 */}
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', flexShrink: 0 }}>
                        <div style={{ width: 8, height: 8, borderRadius: '50%', background: i === 0 ? 'var(--gold)' : 'var(--sand)', marginTop: 4, flexShrink: 0 }} />
                        {i < tracking.length - 1 && <div style={{ width: 1, flex: 1, background: 'var(--sand)', marginTop: 4 }} />}
                      </div>
                      <div style={{ paddingBottom: i < tracking.length - 1 ? 4 : 0 }}>
                        <p style={{ fontSize: 12, color: i === 0 ? 'var(--ink)' : 'var(--deep)', fontWeight: i === 0 ? 400 : 300, marginBottom: 2 }}>{ev.message || ev.status}</p>
                        {ev.location && <p style={{ fontSize: 11, color: 'var(--taupe)', marginBottom: 2 }}>{ev.location}</p>}
                        {ev.event_time && <p style={{ fontSize: 10, color: 'var(--taupe)' }}>{fmtTime(ev.event_time)}</p>}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p style={{ fontSize: 12, color: 'var(--taupe)' }}>Tracking information will appear here once your order ships.</p>
              )}
            </div>
          )}

          {/* 订单商品 */}
          <div style={{ background: '#fff', border: '1px solid var(--sand)' }}>
            <div style={{ padding: '16px 24px', borderBottom: '1px solid var(--mist)' }}>
              <p style={{ fontSize: 9, letterSpacing: '.22em', textTransform: 'uppercase', color: 'var(--taupe)' }}>Items</p>
            </div>
            {items.length === 0 ? (
              <p style={{ padding: '20px 24px', fontSize: 12, color: 'var(--taupe)' }}>Item details not available.</p>
            ) : items.map((item, i) => (
              <div key={item.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', padding: '14px 24px', borderBottom: i < items.length - 1 ? '1px solid var(--mist)' : 'none', gap: 12 }}>
                <div style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
                  <p style={{ fontSize: 13, color: 'var(--ink)', marginBottom: 3 }}>{storefrontCopy(item.product_name)}</p>
                  {item.sku_description && <p style={{ fontSize: 11, color: 'var(--taupe)' }}>{storefrontCopy(item.sku_description)}</p>}
                  <p style={{ fontSize: 11, color: 'var(--taupe)', marginTop: 2 }}>Qty: {item.quantity}</p>
                </div>
                <p style={{ fontSize: 13, color: 'var(--ink)', flexShrink: 0 }}>{fmtGBP(item.line_total_gbp ?? (item.unit_price_gbp * item.quantity))}</p>
              </div>
            ))}

            {/* 费用合计 */}
            <div style={{ padding: '16px 24px', borderTop: '1px solid var(--sand)', display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'flex-end' }}>
              <div style={{ display: 'flex', gap: 40 }}>
                <p style={{ fontSize: 12, color: 'var(--taupe)' }}>Subtotal</p>
                <p style={{ fontSize: 12, color: 'var(--deep)', minWidth: 70, textAlign: 'right' }}>{fmtOrder(order.settlement_subtotal, order.subtotal_gbp)}</p>
              </div>
              {parseFloat(order.discount_gbp) > 0 && (
                <div style={{ display: 'flex', gap: 40 }}>
                  <p style={{ fontSize: 12, color: 'var(--taupe)' }}>Discount</p>
                  <p style={{ fontSize: 12, color: 'var(--deep)', minWidth: 70, textAlign: 'right' }}>−{fmtOrder(order.settlement_discount, order.discount_gbp)}</p>
                </div>
              )}
              <div style={{ display: 'flex', gap: 40 }}>
                <p style={{ fontSize: 12, color: 'var(--taupe)' }}>Shipping</p>
                <p style={{ fontSize: 12, color: 'var(--deep)', minWidth: 70, textAlign: 'right' }}>
                  {parseFloat(order.shipping_gbp) === 0 ? 'Free' : fmtOrder(order.settlement_shipping, order.shipping_gbp)}
                </p>
              </div>
              <div style={{ display: 'flex', gap: 40, paddingTop: 8, borderTop: '1px solid var(--mist)' }}>
                <p style={{ fontSize: 13, color: 'var(--ink)', fontWeight: 400 }}>Total</p>
                <p style={{ fontSize: 13, color: 'var(--ink)', fontWeight: 400, minWidth: 70, textAlign: 'right' }}>{fmtOrder(order.settlement_total, order.total_gbp)}</p>
              </div>
            </div>
          </div>

          {/* 收货地址 */}
          <div style={{ background: '#fff', border: '1px solid var(--sand)', padding: '20px 24px' }}>
            <p style={{ fontSize: 9, letterSpacing: '.22em', textTransform: 'uppercase', color: 'var(--taupe)', marginBottom: 14 }}>Delivery Address</p>
            <p style={{ fontSize: 13, color: 'var(--ink)', lineHeight: 1.8, minWidth: 0, overflowWrap: 'anywhere' }}>
              {order.shipping_name}<br />
              {order.shipping_line1}<br />
              {order.shipping_line2 && <>{order.shipping_line2}<br /></>}
              {order.shipping_city}{order.shipping_state ? `, ${order.shipping_state}` : ''}{order.shipping_postcode ? `, ${order.shipping_postcode}` : ''}<br />
              {order.shipping_country}
            </p>
          </div>

          {/* 支付方式 */}
          <div style={{ background: '#fff', border: '1px solid var(--sand)', padding: '16px 24px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <p style={{ fontSize: 9, letterSpacing: '.22em', textTransform: 'uppercase', color: 'var(--taupe)' }}>Payment</p>
            <p style={{ fontSize: 12, color: 'var(--deep)', textTransform: 'capitalize' }}>{order.payment_method || '—'}</p>
          </div>

        </div>
      )}
    </AccountLayout>
  )
}
