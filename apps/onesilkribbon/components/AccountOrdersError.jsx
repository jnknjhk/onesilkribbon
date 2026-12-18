'use client'
import { useState } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { useAuth } from '@osr/core/lib/auth'

export default function AccountOrdersError({ error, retry }) {
  const expired = error === 'session-expired'
  const pathname = usePathname()
  const router = useRouter()
  const auth = useAuth()
  const [signingOut, setSigningOut] = useState(false)

  const handleSignInAgain = async () => {
    if (signingOut) return
    setSigningOut(true)
    try {
      await auth?.signOut?.()
    } catch {}
    const next = pathname && pathname.startsWith('/') ? pathname : '/account'
    router.replace(`/login?next=${encodeURIComponent(next)}`)
  }

  return (
    <div style={{ padding: '48px 24px', textAlign: 'center' }}>
      <p role="alert" style={{ fontSize: 13, color: 'var(--deep)' }}>
        {expired
          ? 'Your session has expired. Please sign in again.'
          : 'We could not load your orders.'}
      </p>
      {expired ? (
        <button
          type="button"
          className="btn-text"
          style={{ marginTop: 16 }}
          disabled={signingOut}
          onClick={handleSignInAgain}
        >
          {signingOut ? 'Redirecting…' : 'Sign in again'}
        </button>
      ) : (
        <button type="button" className="btn-text" style={{ marginTop: 16 }} onClick={retry}>
          Try again
        </button>
      )}
    </div>
  )
}
