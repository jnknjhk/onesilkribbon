'use client'
import { useState } from 'react'
import Link from 'next/link'
import AccountLayout from '@osr/core/components/AccountLayout'
import { useAuth } from '@osr/core/lib/auth'
import AccountOrdersError from '@/components/AccountOrdersError'
import { formatMajorCurrency } from '@/lib/markets'
import OrderStatusBadge from '@/components/OrderStatusBadge'
import { useAccountOrders } from '@/lib/use-account-orders'

const BASE_FILTERS = ['all', 'paid', 'shipped', 'delivered', 'refunded', 'cancelled']
const FILTER_LABEL = {
  all: 'All',
  pending: 'Pending',
  paid: 'Paid',
  shipped: 'Shipped',
  delivered: 'Delivered',
  refunded: 'Refunded',
  cancelled: 'Cancelled',
}

export default function OrdersPage() {
  const { user, refreshSession } = useAuth()
  const { orders, loading, error, retry } = useAccountOrders(user, refreshSession)
  const [filter, setFilter] = useState('all')
  const hasPending = orders.some(o => o.status === 'pending')
  const filters = hasPending ? ['all', 'pending', ...BASE_FILTERS.slice(1)] : BASE_FILTERS

  const filtered = filter === 'all' ? orders : orders.filter(o => o.status === filter)
  const fmtDate = s => new Date(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
  const fmtGBP = n => `£${Number(n).toFixed(2)}`

  return (
    <AccountLayout>
      <div style={{ marginBottom: 28 }}>
        <p style={{ fontSize: 10, letterSpacing: '.32em', textTransform: 'uppercase', color: 'var(--gold)', marginBottom: 8 }}>Account</p>
        <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 28, fontWeight: 300, color: 'var(--ink)' }}>My Orders</h1>
      </div>

      {/* 过滤标签 */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 20, flexWrap: 'wrap' }}>
        {filters.map(f => (
          <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)} className={`account-filter${filter === f ? ' is-active' : ''}`} style={{
            padding: '10px 16px', minHeight: 44,
            fontSize: 10, letterSpacing: '.14em', textTransform: 'uppercase',
            cursor: 'pointer', fontFamily: 'var(--font-body)',
          }}>
            {FILTER_LABEL[f]}
          </button>
        ))}
      </div>

      {/* 订单列表 */}
      <div style={{ background: '#fff', border: '1px solid var(--sand)' }}>
        {loading ? (
          <div style={{ padding: '60px 24px', textAlign: 'center' }}>
            <div className="account-spinner" style={{ width: 22, height: 22, margin: '0 auto' }} />
          </div>
        ) : error ? (
          <AccountOrdersError error={error} retry={retry} />
        ) : filtered.length === 0 ? (
          <div style={{ padding: '60px 24px', textAlign: 'center' }}>
            <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="var(--warm)" strokeWidth="1" style={{ margin: '0 auto 16px' }}>
              <path d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2"/>
              <rect x="9" y="3" width="6" height="4" rx="1"/>
            </svg>
            <p style={{ fontSize: 13, color: 'var(--taupe)', marginBottom: 20 }}>
              {filter === 'all' ? 'No orders yet.' : `No ${FILTER_LABEL[filter].toLowerCase()} orders.`}
            </p>
            {filter === 'all' && (
              <Link href="/collections" style={{ display: 'inline-block', padding: '10px 24px', background: 'var(--gold)', color: '#fff', fontSize: 10, letterSpacing: '.22em', textTransform: 'uppercase', textDecoration: 'none' }}>
                Start Shopping
              </Link>
            )}
          </div>
        ) : (
          <>
            {/* 表头 — 仅桌面端 */}
            <div className="orders-header" style={{ display: 'grid', padding: '12px 24px', borderBottom: '1px solid var(--mist)' }}>
              {['Order', 'Date', 'Status', 'Total', ''].map(h => (
                <p key={h} style={{ fontSize: 9, letterSpacing: '.18em', textTransform: 'uppercase', color: 'var(--taupe)' }}>{h}</p>
              ))}
            </div>

            {filtered.map((order, i) => (
              <Link key={order.id} href={`/account/orders/${order.id}`} style={{
                display: 'grid', alignItems: 'center',
                padding: '16px 24px',
                borderBottom: i < filtered.length - 1 ? '1px solid var(--mist)' : 'none',
                textDecoration: 'none',
                transition: 'background 0.15s',
              }}
                className="order-row"
              >
                <div style={{ minWidth: 0 }}>
                  <p style={{ fontSize: 13, color: 'var(--ink)', fontWeight: 400, marginBottom: 3, overflowWrap: 'anywhere' }}>{order.order_number}</p>
                  <p style={{ fontSize: 11, color: 'var(--taupe)', overflowWrap: 'anywhere' }}>{order.shipping_name}</p>
                </div>
                <p style={{ fontSize: 12, color: 'var(--deep)' }}>{fmtDate(order.created_at)}</p>
                <div><OrderStatusBadge status={order.status} /></div>
                <p style={{ fontSize: 13, color: 'var(--ink)', fontWeight: 400 }}>
                  {order.settlement_currency && order.settlement_currency !== 'GBP' && order.settlement_total != null
                    ? formatMajorCurrency(order.settlement_total, order.settlement_currency, 'en-GB', order.payment_method === 'paypal' ? 'paypal' : 'stripe')
                    : fmtGBP(order.total_gbp)}
                </p>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--warm)" strokeWidth="1.5">
                  <polyline points="9 18 15 12 9 6"/>
                </svg>
              </Link>
            ))}
          </>
        )}
      </div>


    </AccountLayout>
  )
}
