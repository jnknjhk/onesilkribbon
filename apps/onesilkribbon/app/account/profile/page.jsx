'use client'
import { useState, useEffect, useRef } from 'react'
import Link from 'next/link'
import AccountLayout from '@osr/core/components/AccountLayout'
import { useAuth } from '@osr/core/lib/auth'
import { accountRequest } from '@/lib/account-request'

export default function ProfilePage() {
  const { user, refreshSession, sendPasswordReset } = useAuth()
  const [form, setForm] = useState({ first_name: '', last_name: '', phone: '' })
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [success, setSuccess] = useState(false)
  const [error, setError] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [retry, setRetry] = useState(0)
  const [resetState, setResetState] = useState('idle') // idle | sending | sent | error
  const [failedAvatarSrc, setFailedAvatarSrc] = useState('')
  const loadedUser = useRef(null)
  const savingRef = useRef(false)
  const successTimer = useRef(null)
  useEffect(() => () => clearTimeout(successTimer.current), [])

  useEffect(() => {
    if (!user) return
    if (loadedUser.current === user.id) return
    const controller = new AbortController()
    setLoading(true); setError(''); setLoaded(false)
    accountRequest('/api/user/profile', user, { signal: controller.signal, refreshSession })
      .then(data => {
        if (!data.profile) throw new Error('Unable to load profile. Please try again.')
        if (controller.signal.aborted) return
        setForm({ first_name: data.profile.first_name || '', last_name: data.profile.last_name || '', phone: data.profile.phone || '' })
        loadedUser.current = user.id
        setLoaded(true)
      })
      .catch(err => { if (!controller.signal.aborted) setError(err.message || 'Unable to load profile. Please try again.') })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [user, retry])

  const save = async (e) => {
    e?.preventDefault()
    if (!user || !loaded || savingRef.current) return
    savingRef.current = true
    setSaving(true); setError(''); setSuccess(false)
    try {
      await accountRequest('/api/user/profile', user, { method: 'PATCH', body: form, refreshSession })
      try { await refreshSession?.() } catch {}
      setSuccess(true)
      clearTimeout(successTimer.current)
      successTimer.current = setTimeout(() => setSuccess(false), 3000)
    } catch (err) { setError(err.message || 'Failed to save. Please try again.') }
    finally { savingRef.current = false; setSaving(false) }
  }

  const inp = (field, label, type = 'text', opts = {}) => (
    <div>
      <label htmlFor={`profile-${field}`} style={{ fontSize: 10, letterSpacing: '.22em', textTransform: 'uppercase', color: 'var(--deep)', display: 'block', marginBottom: 8 }}>{label}</label>
      <input
        id={`profile-${field}`} name={field} type={type} value={form[field]} disabled={!loaded}
        onChange={e => setForm(f => ({ ...f, [field]: e.target.value }))}
        className="account-input"
        style={{ width: '100%', padding: '12px 14px', fontSize: 13, fontFamily: 'var(--font-body)', boxSizing: 'border-box' }}
        {...opts}
      />
    </div>
  )

  return (
    <AccountLayout>
      <p style={{ fontSize: 10, letterSpacing: '.32em', textTransform: 'uppercase', color: 'var(--gold)', marginBottom: 8 }}>Account</p>
      <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 28, fontWeight: 300, color: 'var(--ink)', marginBottom: 28 }}>Edit Profile</h1>

      <div style={{ background: '#fff', border: '1px solid var(--sand)', padding: '28px 24px', maxWidth: 520 }}>
        {/* Google 账户显示 */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '0 0 20px', borderBottom: '1px solid var(--mist)', marginBottom: 24 }}>
          {user?.avatar && failedAvatarSrc !== user.avatar
            ? <img src={user.avatar} alt="" width={40} height={40} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailedAvatarSrc(user.avatar)} style={{ width: 40, height: 40, borderRadius: '50%', objectFit: 'cover' }} />
            : <div style={{ width: 40, height: 40, borderRadius: '50%', background: 'var(--gold)', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 16 }}>{(user?.name || user?.email || '?')[0].toUpperCase()}</div>
          }
          <div>
            <p style={{ fontSize: 12, color: 'var(--ink)', marginBottom: 2 }}>{user?.email}</p>
            <p style={{ fontSize: 10, color: 'var(--taupe)', letterSpacing: '.06em' }}>Signed in to your account</p>
          </div>
        </div>

        {loading ? (
          <div style={{ padding: '40px 0', textAlign: 'center' }}>
            <div className="account-spinner" style={{ width: 20, height: 20, margin: '0 auto' }} />
          </div>
        ) : (
          <form onSubmit={save} style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
            {inp('first_name', 'First Name', 'text', { autoComplete: 'given-name', maxLength: 100 })}
            {inp('last_name', 'Last Name', 'text', { autoComplete: 'family-name', maxLength: 100 })}
            {inp('phone', 'Phone Number', 'tel', { autoComplete: 'tel', maxLength: 40 })}

            {error && <p role="alert" style={{ fontSize: 12, color: '#B91C1C' }}>{error}</p>}
            {!loaded && <button type="button" onClick={() => setRetry(value => value + 1)} className="btn-text">Retry loading profile</button>}
            {success && <p role="status" style={{ fontSize: 12, color: '#15803D' }}>✓ Profile saved successfully.</p>}

            <button type="submit" disabled={saving || !loaded} className="account-btn account-btn--primary" aria-busy={saving} style={{
              padding: '12px 28px', minHeight: 44,
              fontSize: 10, letterSpacing: '.22em',
              textTransform: 'uppercase',
              fontFamily: 'var(--font-body)', alignSelf: 'flex-start',
            }}>
              {saving ? 'Saving…' : 'Save Changes'}
            </button>
          </form>
        )}
      </div>

      {/* 安全与隐私管理 */}
      <div style={{ background: '#fff', border: '1px solid var(--sand)', padding: '24px', maxWidth: 520, marginTop: 20 }}>
        <p style={{ fontSize: 10, letterSpacing: '.24em', textTransform: 'uppercase', color: 'var(--osr-muted)', marginBottom: 14 }}>Security &amp; Privacy</p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16, flexWrap: 'wrap', paddingBottom: 16, borderBottom: '1px solid var(--mist)' }}>
            <div style={{ minWidth: 0 }}>
              <p style={{ fontSize: 13, color: 'var(--ink)', marginBottom: 2 }}>Password</p>
              <p style={{ fontSize: 12, color: 'var(--osr-muted)' }}>Receive a secure link by email to set or change your password.</p>
            </div>
            <button
              type="button"
              disabled={resetState === 'sending' || resetState === 'sent' || !user?.email}
              onClick={async () => {
                if (!user?.email || !sendPasswordReset) return
                setResetState('sending')
                try {
                  await sendPasswordReset(user.email)
                  setResetState('sent')
                } catch {
                  setResetState('error')
                }
              }}
              className="account-btn account-btn--ghost"
              style={{ minHeight: 44, padding: '8px 16px', fontSize: 10, letterSpacing: '.16em', textTransform: 'uppercase', fontFamily: 'var(--font-body)' }}
            >
              {resetState === 'sending' ? 'Sending…' : resetState === 'sent' ? 'Email Sent' : 'Change Password'}
            </button>
          </div>
          {resetState === 'sent' && (
            <p role="status" style={{ fontSize: 12, color: '#15803D', margin: '-8px 0 0' }}>
              A password reset link has been sent to {user?.email}.
            </p>
          )}
          {resetState === 'error' && (
            <p role="alert" style={{ fontSize: 12, color: '#B91C1C', margin: '-8px 0 0' }}>
              Could not send password reset email right now. Please try again.
            </p>
          )}
          <div>
            <p style={{ fontSize: 13, color: 'var(--ink)', marginBottom: 4 }}>Your Data &amp; Privacy (UK GDPR)</p>
            <p style={{ fontSize: 12, color: 'var(--osr-muted)', lineHeight: 1.7, marginBottom: 8 }}>
              You can request a copy of your personal data or ask us to delete your account at any time.
            </p>
            <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 12 }}>
              <Link href="/privacy" style={{ color: 'var(--osr-gold)', textDecoration: 'underline', textUnderlineOffset: 3 }}>Read Privacy Policy</Link>
              <a href={`mailto:song@onesilkribbon.com?subject=${encodeURIComponent('Personal Data / Account Deletion Request')}`} style={{ color: 'var(--deep)', textDecoration: 'underline', textUnderlineOffset: 3 }}>
                Request data export or deletion
              </a>
            </div>
          </div>
        </div>
      </div>
    </AccountLayout>
  )
}
