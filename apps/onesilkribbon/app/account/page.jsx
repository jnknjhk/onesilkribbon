'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import AccountLayout from '@osr/core/components/AccountLayout'
import { useAuth } from '@osr/core/lib/auth'
import AccountOrdersError from '@/components/AccountOrdersError'
import OrderStatusBadge from '@/components/OrderStatusBadge'
import { ACTIVE_ORDER_STATUSES } from '@/lib/order-status'
import { useAccountOrders } from '@/lib/use-account-orders'
import { accountRequest } from '@/lib/account-request'
import { formatMajorCurrency } from '@/lib/markets'

export default function AccountPage() {
  const { user, refreshSession } = useAuth()
  const { orders, loading, error, retry } = useAccountOrders(user, refreshSession)
  const [addressCount, setAddressCount] = useState(null)
  const userId = user?.id ?? null

  useEffect(() => {
    if (!user || !userId) return
    const controller = new AbortController()
    accountRequest('/api/user/addresses', user, { signal: controller.signal, refreshSession })
      .then(data => {
        if (!controller.signal.aborted && Array.isArray(data.addresses)) {
          setAddressCount(data.addresses.length)
        }
      })
      .catch(() => { if (!controller.signal.aborted) setAddressCount(null) })
    return () => { controller.abort(); setAddressCount(null) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId])

  const showOrderCounts = !loading && !error
  const recentOrders = orders.slice(0, 3)
  const fmtDate = s => new Date(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
  const fmtOrderTotal = order => {
    const curr = String(order.settlement_currency || 'GBP').toUpperCase()
    const provider = order.payment_method === 'paypal' ? 'paypal' : 'stripe'
    if (curr !== 'GBP' && order.settlement_total != null) {
      return formatMajorCurrency(order.settlement_total, curr, 'en-GB', provider)
    }
    return `£${Number(order.total_gbp).toFixed(2)}`
  }

  return (
    <AccountLayout>
      {/* 欢迎语 */}
      <div style={{ marginBottom: 32 }}>
        <p style={{ fontSize: 10, letterSpacing: '.32em', textTransform: 'uppercase', color: 'var(--osr-gold)', marginBottom: 8 }}>
          My Account
        </p>
        <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 28, fontWeight: 300, color: 'var(--ink)' }}>
          Welcome back{user?.name ? `, ${user.name.split(' ')[0]}` : ''}
        </h1>
      </div>

      {/* 快捷卡片 */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 16, marginBottom: 40 }} className="account-quick-grid">
        {[
          { href: '/account/orders',    label: 'Total Orders',   value: showOrderCounts ? orders.length : '—', sub: 'all time' },
          { href: '/account/orders',    label: 'Active Orders',  value: showOrderCounts ? orders.filter(o => ACTIVE_ORDER_STATUSES.includes(o.status)).length : '—', sub: 'in progress' },
          { href: '/account/addresses', label: 'Saved Addresses', value: addressCount ?? '—', sub: addressCount === 1 ? '1 saved' : 'manage' },
        ].map(card => (
          <Link key={card.label} href={card.href} className="account-card-link" style={{
            display: 'block', padding: '20px 20px 18px',
            textDecoration: 'none',
          }}
          >
            <p style={{ fontSize: 9, letterSpacing: '.28em', textTransform: 'uppercase', color: 'var(--osr-muted)', marginBottom: 10 }}>{card.label}</p>
            <p style={{ fontFamily: 'var(--font-display)', fontSize: 32, fontWeight: 300, color: 'var(--ink)', lineHeight: 1, marginBottom: 6 }}>{card.value}</p>
            <p style={{ fontSize: 10, color: 'var(--osr-muted)', letterSpacing: '.06em' }}>{card.sub}</p>
          </Link>
        ))}
      </div>

      {/* 最近订单 */}
      <div style={{ background: '#fff', border: '1px solid var(--sand)' }}>
        <div style={{ padding: '20px 24px 16px', borderBottom: '1px solid var(--mist)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <p style={{ fontSize: 10, letterSpacing: '.22em', textTransform: 'uppercase', color: 'var(--ink)' }}>Recent Orders</p>
          {orders.length > 3 && (
            <Link href="/account/orders" style={{ fontSize: 11, color: 'var(--gold)', letterSpacing: '.06em', textDecoration: 'none' }}>
              View all →
            </Link>
          )}
        </div>

        {loading ? (
          <div style={{ padding: '40px 24px', textAlign: 'center' }}>
            <div className="account-spinner" style={{ width: 20, height: 20, margin: '0 auto' }} />
          </div>
        ) : error ? (
          <AccountOrdersError error={error} retry={retry} />
        ) : recentOrders.length === 0 ? (
          <div style={{ padding: '48px 24px', textAlign: 'center' }}>
            <p style={{ fontSize: 13, color: 'var(--taupe)', marginBottom: 16 }}>No orders yet.</p>
            <Link href="/collections" style={{
              display: 'inline-block', padding: '10px 24px',
              background: 'var(--gold)', color: '#fff',
              fontSize: 10, letterSpacing: '.22em', textTransform: 'uppercase',
              textDecoration: 'none', transition: 'background 0.2s',
            }}>
              Start Shopping
            </Link>
          </div>
        ) : (
          <div>
            {recentOrders.map((order, i) => (
              <Link key={order.id} href={`/account/orders/${order.id}`} style={{
                display: 'flex', alignItems: 'center', gap: 16,
                padding: '16px 24px',
                borderBottom: i < recentOrders.length - 1 ? '1px solid var(--mist)' : 'none',
                textDecoration: 'none',
                transition: 'background 0.15s',
                minWidth: 0,
              }}
                className="account-order-link"
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <p style={{ fontSize: 13, color: 'var(--ink)', marginBottom: 3, fontWeight: 400, overflowWrap: 'anywhere' }}>{order.order_number}</p>
                  <p style={{ fontSize: 11, color: 'var(--taupe)' }}>{fmtDate(order.created_at)}</p>
                </div>
                <OrderStatusBadge status={order.status} />
                <p style={{ fontSize: 13, color: 'var(--ink)', fontWeight: 400, minWidth: 60, textAlign: 'right' }}>
                  {fmtOrderTotal(order)}
                </p>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--warm)" strokeWidth="1.5">
                  <polyline points="9 18 15 12 9 6"/>
                </svg>
              </Link>
            ))}
          </div>
        )}
      </div>


    </AccountLayout>
  )
}
