'use client'
import Link from 'next/link'
import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { createSupabaseBrowserClient } from '@osr/core/lib/supabase-browser'

export default function ResetPasswordPage() {
  const router = useRouter()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState(false)
  const [ready, setReady] = useState(false)
  const submittingRef = useRef(false)
  const redirectTimer = useRef(null)

  useEffect(() => () => clearTimeout(redirectTimer.current), [])

  useEffect(() => {
    const supabase = createSupabaseBrowserClient()
    let active = true
    const currentUrl = new URL(window.location.href)
    const currentHash = new URLSearchParams(currentUrl.hash.slice(1))
    const hasRecoveryParams = Boolean(
      currentUrl.searchParams.get('token_hash') ||
      currentUrl.searchParams.get('code') ||
      currentUrl.searchParams.has('error') ||
      currentHash.has('access_token') ||
      currentHash.get('type') === 'recovery' ||
      currentHash.has('error')
    )
    const timer = setTimeout(() => {
      if (active) setError('This reset link could not be verified. Please request a new link from the login page.')
    }, hasRecoveryParams ? 15000 : 3000)
    const accept = () => {
      if (!active) return
      clearTimeout(timer)
      setError('')
      setReady(true)
      window.history.replaceState(null, '', window.location.pathname)
    }
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY' && session) accept()
    })
    // The shared auth client may already have consumed the recovery event.
    const verify = async () => {
      const url = new URL(window.location.href)
      const hash = new URLSearchParams(url.hash.slice(1))
      if (url.searchParams.has('error') || hash.has('error')) {
        const err = new Error('This reset link has expired or has already been used. Please request a new link.')
        err.userMessage = true
        throw err
      }
      const tokenHash = url.searchParams.get('token_hash') || url.searchParams.get('token')
      if (tokenHash) {
        // Verify on the server so the link also works in another browser or on
        // a phone. The PKCE ?code= exchange below only works in the browser
        // that requested the reset email.
        const type = url.searchParams.get('type') || 'recovery'
        window.location.replace(`/api/auth/recovery?token_hash=${encodeURIComponent(tokenHash)}&type=${encodeURIComponent(type)}`)
        return
      }
      const code = url.searchParams.get('code')
      if (code) {
        const { data: exchanged, error } = await supabase.auth.exchangeCodeForSession(code)
        if (error) throw error
        if (exchanged.session) { accept(); return }
      }
      const { data } = await supabase.auth.getSession()
      if (data.session) { accept(); return }
    }
    verify().catch(err => {
      if (active) {
        clearTimeout(timer)
        setError(err?.userMessage
          ? err.message
          : 'This reset link could not be verified. It may have expired or been opened in a different browser. Please request a new link from the login page.')
      }
    })
    return () => { active = false; clearTimeout(timer); subscription.unsubscribe() }
  }, [])

  const handleReset = async (e) => {
    e?.preventDefault()
    if (submittingRef.current || loading) return
    if (!password) { setError('Please enter a new password'); return }
    if (password.length < 8) { setError('Password must be at least 8 characters'); return }
    if (password !== confirm) { setError('Passwords do not match'); return }
    submittingRef.current = true
    setLoading(true); setError('')
    const supabase = createSupabaseBrowserClient()
    let result
    try { result = await supabase.auth.updateUser({ password }) }
    catch { setError('Connection failed. Please try again.'); setLoading(false); submittingRef.current = false; return }
    const { error } = result
    if (error) { setError(error.message); setLoading(false); submittingRef.current = false; return }
    setSuccess(true)
    redirectTimer.current = setTimeout(() => router.replace('/account'), 2000)
  }

  const C = { gold: 'var(--osr-gold)', ink: 'var(--ink)', taupe: 'var(--osr-muted)', border: 'var(--sand)', cream: 'var(--cream)' }

  return (
    <div style={{ minHeight: '100vh', background: C.cream, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '80px 24px' }}>
      <div style={{ width: '100%', maxWidth: 380 }}>
        <div style={{ textAlign: 'center', marginBottom: 40 }}>
          <p style={{ fontSize: 9, letterSpacing: '.42em', textTransform: 'uppercase', color: C.gold, marginBottom: 8 }}>One Silk Ribbon</p>
          <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 28, fontWeight: 300, color: C.ink }}>Set New Password</h1>
        </div>

        <div style={{ background: '#fff', border: `1px solid ${C.border}`, padding: '32px 28px' }}>
          {success ? (
            <div role="status" style={{ fontSize: 13, color: '#166534', textAlign: 'center', lineHeight: 1.7 }}>
              <p>✓ Password updated successfully. Redirecting…</p>
              <Link href="/account" className="account-text-link" style={{ display: 'inline-block', marginTop: 14, fontSize: 12 }}>Go to My Account now</Link>
            </div>
          ) : !ready ? (
            <div role={error ? 'alert' : 'status'} style={{ fontSize: 13, color: C.taupe, textAlign: 'center', lineHeight: 1.7 }}>
              {!error && <div className="account-spinner" style={{ width: 20, height: 20, margin: '0 auto 14px' }} aria-hidden="true" />}
              <p>{error || 'Verifying your reset link…'}</p>
              {error && (
                <Link href="/login" style={{ display: 'inline-flex', alignItems: 'center', minHeight: 44, marginTop: 12, color: C.gold, textDecoration: 'underline' }}>
                  Request a new reset link
                </Link>
              )}
            </div>
          ) : (
            <form onSubmit={handleReset} noValidate>
              {error && <p role="alert" style={{ fontSize: 12, color: '#991b1b', marginBottom: 16 }}>{error}</p>}
              <div style={{ marginBottom: 14 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <label htmlFor="reset-password" style={{ fontSize: 10, letterSpacing: '.1em', textTransform: 'uppercase', color: C.taupe }}>New Password</label>
                  <button type="button" onClick={() => setShowPassword(v => !v)} aria-pressed={showPassword}
                    style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 11, color: C.taupe, padding: '2px 4px' }}>
                    {showPassword ? 'Hide' : 'Show'}
                  </button>
                </div>
                <input id="reset-password" name="password" autoComplete="new-password" type={showPassword ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)}
                  placeholder="Minimum 8 characters" className="input" style={{ width: '100%', boxSizing: 'border-box' }} />
              </div>
              <div style={{ marginBottom: 24 }}>
                <label htmlFor="reset-password-confirm" style={{ fontSize: 10, letterSpacing: '.1em', textTransform: 'uppercase', color: C.taupe, display: 'block', marginBottom: 6 }}>Confirm Password</label>
                <input id="reset-password-confirm" name="confirmPassword" autoComplete="new-password" type={showPassword ? 'text' : 'password'} value={confirm} onChange={e => setConfirm(e.target.value)}
                  placeholder="Repeat new password" className="input" style={{ width: '100%', boxSizing: 'border-box' }} />
              </div>
              <button type="submit" disabled={loading} aria-busy={loading} className="btn-primary" style={{ width: '100%' }}>
                {loading ? 'Updating…' : 'Update Password'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  )
}
