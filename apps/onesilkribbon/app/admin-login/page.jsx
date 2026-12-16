'use client'
import { Suspense, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'

const GENERIC_LOGIN_ERROR = '邮箱或密码错误'

function AdminLoginContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const errorParam = searchParams.get('error')

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [factorId, setFactorId] = useState('')
  const [mfaRequired, setMfaRequired] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(
    errorParam === 'forbidden' ? '此账号无管理员权限' : ''
  )

  const finishLogin = () => {
    router.push('/admin')
    router.refresh()
  }

  const handleLogin = async () => {
    if (loading) return
    if (!email || !password) { setError('请填写邮箱和密码'); return }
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
      setError(GENERIC_LOGIN_ERROR)
    } finally {
      setLoading(false)
    }
  }

  const handleVerifyMfa = async () => {
    if (loading) return
    const trimmed = code.trim()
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
      setError('验证码错误或已过期')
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

  const C = { bg: '#F5F3F0', border: '#E8E4DF', gold: '#B89B6A', ink: '#1C1714', muted: '#A8A4A0' }
  const inputStyle = {
    width: '100%', padding: '11px 14px', border: `1px solid ${C.border}`,
    fontFamily: "'Jost', sans-serif", fontSize: 13, color: C.ink,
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
                  maxLength={6}
                  placeholder="验证码"
                  aria-label="验证码"
                  value={code}
                  onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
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
              {[
                { type: 'email', label: '邮箱', autoComplete: 'email', value: email, setValue: setEmail, marginBottom: 16 },
                { type: 'password', label: '密码', autoComplete: 'current-password', value: password, setValue: setPassword, marginBottom: 24 },
              ].map(({ type, label, autoComplete, value, setValue, marginBottom }) => (
                <div key={type} style={{ marginBottom }}>
                  <input type={type} placeholder={label} aria-label={label} autoComplete={autoComplete}
                    value={value} onChange={e => setValue(e.target.value)}
                    aria-invalid={!!error || undefined} aria-describedby={error ? 'admin-login-error' : undefined}
                    style={inputStyle}
                  />
                </div>
              ))}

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
      <style jsx global>{`
        .admin-login input:focus-visible {
          border-color: ${C.gold} !important;
          box-shadow: 0 0 0 3px rgba(184, 155, 106, .2);
        }
        .admin-login button:focus-visible {
          outline: 2px solid ${C.gold};
          outline-offset: 2px;
        }
      `}</style>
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
