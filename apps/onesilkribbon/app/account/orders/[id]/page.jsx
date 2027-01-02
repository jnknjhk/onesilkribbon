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
import { convertGbpMinorToCurrencyMinor, formatMajorCurrency, formatMinorCurrency } from '@/lib/markets'
import { accountRequest } from '@/lib/account-request'

function safeHttpsUrl(value) {
  if (typeof value !== 'string' || !/^https:\/\//i.test(value) || /[\s\\]/.test(value)) return ''
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : ''
  } catch {
    return ''
  }
}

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
  const [confirmingReceipt, setConfirmingReceipt] = useState(false)
  const [receiptMessage, setReceiptMessage] = useState('')
  const [receiptError, setReceiptError] = useState('')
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
  const orderProvider = order?.payment_method === 'paypal' ? 'paypal' : 'stripe'
  const fxRate = Number(order?.fx_rate_snapshot)
  const useSettled = orderCurrency !== 'GBP' && order?.settlement_total != null
  const fmtOrder = (settledVal, gbpVal) => useSettled && settledVal != null ? formatMajorCurrency(settledVal, orderCurrency, 'en-GB', orderProvider) : fmtGBP(gbpVal)
  const fmtItemLine = gbpVal => {
    const num = Number(gbpVal)
    if (!Number.isFinite(num)) return '—'
    if (useSettled && Number.isFinite(fxRate) && fxRate > 0) {
      const minor = convertGbpMinorToCurrencyMinor(Math.round(num * 100), orderCurrency, fxRate, orderProvider)
      return formatMinorCurrency(minor, orderCurrency, 'en-GB', orderProvider)
    }
    return fmtGBP(num)
  }
  const isMetreItem = item => {
    if (item?.unit === 'm') return true
    if (/\bcontinuous cut\b/i.test(String(item?.sku_description || ''))) return true
    const q = Number(item?.quantity)
    return Number.isFinite(q) && !Number.isInteger(q)
  }
  const fmtQty = value => {
    const n = Number(value)
    if (!Number.isFinite(n)) return '0'
    return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100)
  }
  const isUkOrder = String(order?.shipping_country || '').trim().toUpperCase() === 'GB'
  const isUkVatIncluded = isUkOrder && Number(order?.subtotal_gbp || 0) <= 135
  const trackingHref = safeHttpsUrl(order?.tracking_url)

  const handleConfirmReceipt = async () => {
    if (!order || confirmingReceipt || order.status !== 'shipped') return
    setConfirmingReceipt(true)
    setReceiptError('')
    setReceiptMessage('')
    try {
      const data = await accountRequest('/api/user/orders', user, {
        method: 'POST',
        body: { orderId: order.id, action: 'confirm_delivery' },
        refreshSession,
      })
      if (data?.order) setOrder(data.order)
      setReceiptMessage('Thank you for confirming delivery. You can now leave a review for your pieces below.')
      setRetry(value => value + 1)
    } catch (err) {
      setReceiptError(err?.message || 'Could not confirm delivery right now. Please try again.')
    } finally {
      setConfirmingReceipt(false)
    }
  }

  return (
    <AccountLayout>
      {/* 面包屑 */}
      <div className="no-print" style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 24, flexWrap: 'wrap', minWidth: 0 }}>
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

          {/* 打印收据抬头：仅打印时显示；UK VAT 税号仅对英国订单显示，避免误导非英国国际买家 */}
          <div className="print-only" style={{ borderBottom: '1px solid var(--sand)', paddingBottom: 14, marginBottom: 4 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16 }}>
              <div>
                <p style={{ fontFamily: 'var(--font-display)', fontSize: 22, fontWeight: 400, color: 'var(--ink)', margin: 0 }}>One Silk Ribbon</p>
                <p style={{ fontSize: 11, color: 'var(--deep)', marginTop: 4 }}>
                  One Silk Ribbon is a trading name of Jinan Yuanmi Trading Co., Ltd.
                </p>
                {isUkOrder && (
                  <p style={{ fontSize: 11, color: 'var(--deep)', marginTop: 2 }}>
                    UK VAT No. GB511227635{isUkVatIncluded ? ' · UK VAT included' : ''}
                  </p>
                )}
              </div>
              <div style={{ textAlign: 'right', fontSize: 11, color: 'var(--deep)' }}>
                <p style={{ margin: 0 }}>onesilkribbon.com</p>
                <p style={{ margin: '2px 0 0' }}>song@onesilkribbon.com</p>
              </div>
            </div>
          </div>

          {/* 标题 + 状态 */}
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
            <div style={{ minWidth: 0 }}>
              <p style={{ fontSize: 10, letterSpacing: '.32em', textTransform: 'uppercase', color: 'var(--gold)', marginBottom: 6 }}>Order</p>
              <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 24, fontWeight: 300, color: 'var(--ink)', minWidth: 0, overflowWrap: 'anywhere' }}>{order.order_number}</h1>
              <p style={{ fontSize: 12, color: 'var(--taupe)', marginTop: 4 }}>Placed {fmtDate(order.created_at)}</p>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <OrderStatusBadge status={order.status} large />
              {order.status === 'shipped' && (
                <button
                  type="button"
                  className="no-print"
                  disabled={confirmingReceipt}
                  onClick={handleConfirmReceipt}
                  style={{ minHeight: 36, padding: '6px 14px', border: 'none', background: 'var(--ink)', color: 'var(--cream)', fontSize: 10, letterSpacing: '.14em', textTransform: 'uppercase', cursor: confirmingReceipt ? 'not-allowed' : 'pointer', opacity: confirmingReceipt ? 0.65 : 1, fontFamily: 'var(--font-body)' }}
                >
                  {confirmingReceipt ? 'Confirming…' : 'Confirm Receipt'}
                </button>
              )}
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

          {receiptMessage && (
            <div role="status" className="no-print" style={{ background: '#F0FDF4', border: '1px solid #86EFAC', padding: '12px 16px', fontSize: 12, color: '#166534', lineHeight: 1.6 }}>
              {receiptMessage}
            </div>
          )}
          {receiptError && (
            <div role="alert" className="no-print" style={{ background: '#FEF2F2', border: '1px solid #FCA5A5', padding: '12px 16px', fontSize: 12, color: '#B91C1C', lineHeight: 1.6 }}>
              {receiptError}
            </div>
          )}
          {['refunded', 'cancelled'].includes(order.status) && (
            <div style={{ background: '#fff', border: '1px solid var(--sand)', padding: '16px 24px', fontSize: 12, color: 'var(--deep)', lineHeight: 1.7 }}>
              {order.status === 'refunded'
                ? 'This order has been refunded to your original payment method. Please allow 5–10 business days for your bank to reflect the refund.'
                : 'This order was cancelled and no further action is needed.'}
            </div>
          )}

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
                    {trackingHref && (
                      <a href={trackingHref} target="_blank" rel="noopener noreferrer" style={{ fontSize: 11, color: 'var(--osr-gold)', textDecoration: 'underline', textUnderlineOffset: 3 }}>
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
                        <p style={{ fontSize: 12, color: i === 0 ? 'var(--ink)' : 'var(--deep)', fontWeight: i === 0 ? 400 : 300, marginBottom: 2 }}>{storefrontCopy(ev.message || ev.status)}</p>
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
                  <p style={{ fontSize: 13, color: 'var(--ink)', marginBottom: 3 }}>
                    {item.product_href ? (
                      <Link href={item.product_href} style={{ color: 'inherit', textDecoration: 'underline', textUnderlineOffset: 3 }}>
                        {storefrontCopy(item.product_name)}
                      </Link>
                    ) : storefrontCopy(item.product_name)}
                  </p>
                  {item.sku_description && <p style={{ fontSize: 11, color: 'var(--taupe)' }}>{storefrontCopy(item.sku_description)}</p>}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', marginTop: 2 }}>
                    <p style={{ fontSize: 11, color: 'var(--taupe)' }}>
                      {isMetreItem(item) ? `Length: ${fmtQty(item.quantity)} m` : `Qty: ${fmtQty(item.quantity)}`}
                    </p>
                    {item.product_href && ['shipped', 'delivered'].includes(order.status) && (
                      <Link
                        href={`${item.product_href}?review=1&order=${encodeURIComponent(order.order_number)}#product-reviews-heading`}
                        className="no-print"
                        style={{ fontSize: 11, color: 'var(--osr-gold)', textDecoration: 'underline', textUnderlineOffset: 3 }}
                      >
                        Write a Review →
                      </Link>
                    )}
                  </div>
                </div>
                <p style={{ fontSize: 13, color: 'var(--ink)', flexShrink: 0 }}>{fmtItemLine(item.line_total_gbp ?? (item.unit_price_gbp * item.quantity))}</p>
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

          {/* 售后与客服支持 */}
          <div className="no-print" style={{ background: '#fff', border: '1px solid var(--sand)', padding: '18px 24px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
            <div>
              <p style={{ fontSize: 9, letterSpacing: '.22em', textTransform: 'uppercase', color: 'var(--taupe)', marginBottom: 4 }}>Need help with this order?</p>
              <p style={{ fontSize: 12, color: 'var(--deep)' }}>Questions about delivery, returns, or your pieces? Our studio replies within 2 business days.</p>
            </div>
            <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
              <a
                href={`mailto:song@onesilkribbon.com?subject=${encodeURIComponent(`Help with order ${order.order_number}`)}`}
                style={{ fontSize: 11, color: 'var(--osr-gold)', textDecoration: 'underline', textUnderlineOffset: 3 }}
              >
                Email Support →
              </a>
              <Link href="/shipping-returns" style={{ fontSize: 11, color: 'var(--deep)', textDecoration: 'underline', textUnderlineOffset: 3 }}>
                Returns Policy
              </Link>
            </div>
          </div>

        </div>
      )}
    </AccountLayout>
  )
}
