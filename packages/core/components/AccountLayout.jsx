'use client'
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useAuth, userInitial } from '../lib/auth'

const NAV = [
  {
    href: '/account',
    label: 'Overview',
    icon: (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4">
        <rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/>
        <rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/>
      </svg>
    ),
  },
  {
    href: '/account/orders',
    label: 'My Orders',
    icon: (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4">
        <path d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2"/>
        <rect x="9" y="3" width="6" height="4" rx="1"/>
        <line x1="9" y1="12" x2="15" y2="12"/><line x1="9" y1="16" x2="13" y2="16"/>
      </svg>
    ),
  },
  {
    href: '/account/addresses',
    label: 'Addresses',
    icon: (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4">
        <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0118 0z"/>
        <circle cx="12" cy="10" r="3"/>
      </svg>
    ),
  },
  {
    href: '/account/profile',
    label: 'Profile',
    icon: (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4">
        <path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2"/>
        <circle cx="12" cy="7" r="4"/>
      </svg>
    ),
  },
]

export default function AccountLayout({ children }) {
  const pathname = usePathname()
  const router = useRouter()
  const { user, loading, signOut } = useAuth()
  const [signingOut, setSigningOut] = useState(false)
  const [avatarFailed, setAvatarFailed] = useState(false)
  const explicitSignOut = useRef(false)

  // 未登录跳转
  useEffect(() => {
    if (!loading && !user && !explicitSignOut.current) {
      const next = pathname && pathname.startsWith('/') ? pathname : '/account'
      router.replace(`/login?next=${encodeURIComponent(next)}`)
    }
  }, [user, loading, pathname, router])

  const handleSignOut = async () => {
    if (signingOut) return
    explicitSignOut.current = true
    setSigningOut(true)
    try {
      await signOut()
      router.replace('/login')
    } catch {
      explicitSignOut.current = false
      setSigningOut(false)
    }
  }

  if (loading || !user) {
    return (
      <div style={{
        minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: 'var(--cream)',
      }} role="status" aria-busy="true" aria-label="Loading account">
        <div className="account-spinner" style={{ width: 24, height: 24 }} aria-hidden="true" />
      </div>
    )
  }

  return (
    <div style={{
      minHeight: '100vh',
      background: 'var(--cream)',
      fontFamily: 'var(--font-body)',
      paddingTop: 72,
    }}>
      <div style={{
        maxWidth: 1100,
        margin: '0 auto',
        padding: '40px clamp(20px, 5vw, 48px)',
        display: 'grid',
        gridTemplateColumns: '220px minmax(0, 1fr)',
        gap: 40,
        alignItems: 'start',
      }}
        className="account-grid"
      >
        {/* ── 侧边栏 ── */}
        <aside className="no-print" style={{ minWidth: 0 }}>
          {/* 用户卡片 */}
          <div style={{
            background: '#fff',
            border: '1px solid var(--sand)',
            padding: '24px 20px',
            marginBottom: 12,
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
              {user.avatar && !avatarFailed ? (
                <img
                  src={user.avatar}
                  alt={user.name || ''}
                  width={40}
                  height={40}
                  referrerPolicy="no-referrer"
                  onError={() => setAvatarFailed(true)}
                  style={{ width: 40, height: 40, borderRadius: '50%', objectFit: 'cover', border: '1.5px solid var(--osr-gold)' }}
                />
              ) : (
                <div style={{ width: 40, height: 40, borderRadius: '50%', background: 'var(--osr-gold)', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 16, flexShrink: 0 }}>
                  {userInitial(user)}
                </div>
              )}
              <div style={{ minWidth: 0 }}>
                <p style={{ fontSize: 13, color: 'var(--ink)', fontWeight: 400, marginBottom: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {user.name || 'My Account'}
                </p>
                <p style={{ fontSize: 11, color: 'var(--osr-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {user.email}
                </p>
              </div>
            </div>

            {/* 导航 */}
            <nav aria-label="Account navigation" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              {NAV.map(({ href, label, icon }) => {
                const active = href === '/account'
                  ? pathname === href
                  : pathname === href || pathname.startsWith(`${href}/`)
                return (
                  <Link key={href} href={href} className={`account-nav-link${active ? ' is-active' : ''}`} aria-current={active ? 'page' : undefined} style={{
                    display: 'flex', alignItems: 'center', gap: 10,
                    padding: '10px 10px', minHeight: 44, boxSizing: 'border-box',
                    borderRadius: 4,
                    fontSize: 12, letterSpacing: '.03em',
                    textDecoration: 'none',
                    transition: 'background 0.15s, color 0.15s',
                    fontWeight: active ? 400 : 300,
                  }}
                  >
                    <span aria-hidden="true" style={{ opacity: active ? 1 : 0.6 }}>{icon}</span>
                    {label}
                    {active && <span aria-hidden="true" style={{ marginLeft: 'auto', width: 4, height: 4, borderRadius: '50%', background: 'var(--osr-gold)', flexShrink: 0 }} />}
                  </Link>
                )
              })}
            </nav>
          </div>

          {/* 退出 */}
          <button
            type="button"
            onClick={handleSignOut}
            disabled={signingOut}
            aria-busy={signingOut}
            className="account-signout"
            style={{
              width: '100%', minHeight: 44,
              padding: '10px 16px', cursor: signingOut ? 'not-allowed' : 'pointer',
              fontSize: 11, letterSpacing: '.12em',
              textTransform: 'uppercase', fontFamily: 'var(--font-body)',
              transition: 'border-color 0.2s, color 0.2s',
              opacity: signingOut ? 0.6 : 1,
            }}
          >
            {signingOut ? 'Signing out…' : 'Sign out'}
          </button>
        </aside>

        {/* ── 主内容 ── */}
        <div style={{ minWidth: 0 }}>
          {children}
        </div>
      </div>

      <style dangerouslySetInnerHTML={{ __html: `
        @media (max-width: 768px) {
          .account-grid {
            grid-template-columns: 1fr !important;
            gap: 24px !important;
          }
        }
      ` }} />
    </div>
  )
}
