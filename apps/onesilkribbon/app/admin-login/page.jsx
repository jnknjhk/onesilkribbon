'use client'
import { Suspense, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'

const GENERIC_LOGIN_ERROR = '邮箱或密码错误'
const NETWORK_LOGIN_ERROR = '网络连接失败，请检查网络后重试'

function safeAdminNext(raw) {
  if (typeof raw !== 'string') return ''
  const trimmed = raw.trim()
  if (!trimmed.startsWith('/admin')) return ''
  if (trimmed.startsWith('//') || trimmed.startsWith('/admin-login')) return ''
  if (trimmed === '/admin' || trimmed.startsWith('/admin/') || trimmed.startsWith('/admin?')) return trimmed
  return ''
}

function AdminLoginContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const errorParam = searchParams.get('error')
  const nextPath = safeAdminNext(searchParams.get('next'))

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [code, setCode] = useState('')
  const [factorId, setFactorId] = useState('')
  const [mfaRequired, setMfaRequired] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(
    errorParam === 'forbidden' ? '此账号无管理员权限' : ''
  )

  const finishLogin = () => {
    if (nextPath && nextPath !== '/admin') router.push(nextPath)
    else router.push('/admin')
    router.refresh()
  }

  const handleLogin = async () => {
    if (loading) return
    if (!email.trim() || !password) { setError('请填写邮箱和密码'); return }
    setLoading(true)
    setError('')

    try {
      const res = await fetch('/api/auth/admin-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(GENERIC_LOGIN_ERROR)
        return
      }
      if (data?.mfaRequired && data?.factorId) {
        setFactorId(String(data.factorId))
        setCode('')
        setPassword('')
        setMfaRequired(true)
        return
      }
      finishLogin()
    } catch {
      setError(NETWORK_LOGIN_ERROR)
    } finally {
      setLoading(false)
    }
  }

  const handleVerifyMfa = async (submittedCode) => {
    if (loading) return
    const trimmed = String(submittedCode ?? code).trim()
    if (!/^\d{6}$/.test(trimmed)) { setError('请输入 6 位验证码'); return }
    setLoading(true)
    setError('')

    try {
      const res = await fetch('/api/auth/admin-login/mfa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ factorId, code: trimmed }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError('验证码错误或已过期')
        return
      }
      finishLogin()
    } catch {
      setError(NETWORK_LOGIN_ERROR)
    } finally {
      setLoading(false)
    }
  }

  const resetMfa = () => {
    if (loading) return
    setMfaRequired(false)
    setFactorId('')
    setCode('')
    setError('')
  }

  const C = { bg: '#F5F3F0', border: '#E8E4DF', gold: '#B89B6A', ink: '#1C1714', muted: '#7A746E' }
  const inputStyle = {
    width: '100%', padding: '11px 14px', border: `1px solid ${C.border}`,
    fontFamily: "'Jost', sans-serif", fontSize: 16, color: C.ink,
    outline: 'none', boxSizing: 'border-box', background: '#fff',
  }

  return (
    <div className="admin-login" style={{ minHeight: '100vh', background: C.bg, display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: "'Jost', sans-serif", padding: '0 20px', boxSizing: 'border-box' }}>
      <div style={{ width: 360, maxWidth: '100%' }}>
        <div style={{ textAlign: 'center', marginBottom: 40 }}>
          <p style={{ fontSize: 9, letterSpacing: '.45em', textTransform: 'uppercase', color: C.gold, marginBottom: 8 }}>One Silk Ribbon</p>
          <h1 style={{ fontSize: 11, color: C.muted, letterSpacing: '.15em', fontWeight: 400, margin: 0 }}>管理后台</h1>
        </div>

        <form
          onSubmit={e => { e.preventDefault(); if (mfaRequired) handleVerifyMfa(); else handleLogin() }}
          style={{ background: '#fff', border: `1px solid ${C.border}`, padding: '32px 28px' }}
        >
          {error && (
            <p id="admin-login-error" role="alert" style={{ fontSize: 12, color: '#B91C1C', textAlign: 'center', marginBottom: 20 }}>{error}</p>
          )}

          {mfaRequired ? (
            <>
              <p style={{ fontSize: 12, color: C.muted, lineHeight: 1.7, margin: '0 0 16px' }}>
                该管理员账号已启用双重验证，请输入身份验证器中的 6 位验证码。
              </p>
              <div style={{ marginBottom: 24 }}>
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  autoFocus
                  maxLength={6}
                  placeholder="验证码"
                  aria-label="验证码"
                  value={code}
                  onChange={e => {
                    const digits = e.target.value.replace(/\D/g, '').slice(0, 6)
                    setCode(digits)
                    if (digits.length === 6) handleVerifyMfa(digits)
                  }}
                  aria-invalid={!!error || undefined}
                  aria-describedby={error ? 'admin-login-error' : undefined}
                  style={inputStyle}
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                aria-busy={loading || undefined}
                style={{
                  width: '100%', padding: '12px', background: loading ? C.border : C.ink,
                  border: 'none', cursor: loading ? 'not-allowed' : 'pointer',
                  fontFamily: "'Jost', sans-serif", fontSize: 13, color: '#fff',
                  letterSpacing: '.08em', transition: 'background 0.2s',
                }}
              >
                {loading ? '验证中…' : '验证并登录'}
              </button>
              <button
                type="button"
                onClick={resetMfa}
                disabled={loading}
                style={{
                  width: '100%', padding: '10px', marginTop: 12, background: 'transparent',
                  border: 'none', cursor: loading ? 'not-allowed' : 'pointer',
                  fontFamily: "'Jost', sans-serif", fontSize: 12, color: C.muted,
                  letterSpacing: '.05em',
                }}
              >
                返回重新登录
              </button>
            </>
          ) : (
            <>
              <div style={{ marginBottom: 16 }}>
                <input
                  type="email"
                  placeholder="邮箱"
                  aria-label="邮箱"
                  autoComplete="email"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  aria-invalid={!!error || undefined}
                  aria-describedby={error ? 'admin-login-error' : undefined}
                  style={inputStyle}
                />
              </div>
              <div style={{ marginBottom: 24, position: 'relative' }}>
                <input
                  type={showPassword ? 'text' : 'password'}
                  placeholder="密码"
                  aria-label="密码"
                  autoComplete="current-password"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  aria-invalid={!!error || undefined}
                  aria-describedby={error ? 'admin-login-error' : undefined}
                  style={{ ...inputStyle, paddingRight: 52 }}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(v => !v)}
                  aria-label={showPassword ? '隐藏明文' : '明文显示'}
                  style={{
                    position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)',
                    background: 'none', border: 'none', cursor: 'pointer', padding: '6px 8px',
                    fontSize: 12, color: C.muted,
                  }}
                >
                  {showPassword ? '隐藏' : '显示'}
                </button>
              </div>

              <button
                type="submit"
                disabled={loading}
                aria-busy={loading || undefined}
                style={{
                  width: '100%', padding: '12px', background: loading ? C.border : C.ink,
                  border: 'none', cursor: loading ? 'not-allowed' : 'pointer',
                  fontFamily: "'Jost', sans-serif", fontSize: 13, color: '#fff',
                  letterSpacing: '.08em', transition: 'background 0.2s',
                }}
              >
                {loading ? '登录中…' : '登录'}
              </button>
            </>
          )}
        </form>
      </div>
    </div>
  )
}

export default function AdminLoginPage() {
  return (
    <Suspense fallback={null}>
      <AdminLoginContent />
    </Suspense>
  )
}
