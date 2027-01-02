'use client'
import { useState, useEffect, useRef, useCallback, createContext, useContext } from 'react'
import { usePathname } from 'next/navigation'

const AuthContext = createContext(null)

let browserClientPromise = null
function loadSupabaseBrowserClient() {
  if (!browserClientPromise) {
    browserClientPromise = import('./supabase-browser').then(mod => mod.createSupabaseBrowserClient())
  }
  return browserClientPromise
}

function hasSupabaseAuthCookie() {
  if (typeof document === 'undefined') return false
  return /(?:^|;\s*)sb-[^=;]+-auth-token/.test(document.cookie || '')
}

function isAuthAwareRoute(pathname) {
  return /^\/(?:login|account|auth|checkout|admin|admin-login)(?:\/|$)/.test(String(pathname || ''))
}

export function userInitial(user) {
  return String(user?.name || user?.email || '?').charAt(0).toUpperCase()
}

export function AuthProvider({ children }) {
  const pathname = usePathname() || ''
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(true)
  const subscribedRef = useRef(false)
  const unsubRef = useRef(null)
  const activeRef = useRef(true)

  function buildUser(session) {
    if (!session?.user) return null
    // user_metadata is user-writable JSON; never pass non-strings to UI string methods.
    const meta = session.user.user_metadata || {}
    return {
      id: session.user.id,
      email: typeof session.user.email === 'string' ? session.user.email : '',
      name: typeof meta.full_name === 'string' && meta.full_name
        ? meta.full_name
        : typeof meta.name === 'string' ? meta.name : '',
      avatar: typeof meta.avatar_url === 'string' ? meta.avatar_url : '',
      accessToken: session.access_token,
    }
  }

  const buildUserRef = useRef(buildUser)
  useEffect(() => { buildUserRef.current = buildUser })

  const ensureAuthClient = useCallback(async () => {
    const supabase = await loadSupabaseBrowserClient()
    if (!subscribedRef.current && activeRef.current) {
      subscribedRef.current = true
      const applySession = session => {
        if (!activeRef.current) return
        setUser(buildUserRef.current(session))
        setLoading(false)
      }
      const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => applySession(session))
      unsubRef.current = subscription
      supabase.auth.getSession()
        .then(({ data: { session } }) => applySession(session))
        .catch(() => applySession(null))
    }
    return supabase
  }, [])

  useEffect(() => {
    activeRef.current = true
    return () => {
      activeRef.current = false
      unsubRef.current?.unsubscribe?.()
      unsubRef.current = null
      subscribedRef.current = false
    }
  }, [])

  useEffect(() => {
    if (subscribedRef.current) return
    if (!hasSupabaseAuthCookie() && !isAuthAwareRoute(pathname)) {
      Promise.resolve().then(() => {
        if (activeRef.current && !subscribedRef.current) setLoading(false)
      })
      return
    }
    ensureAuthClient().catch(() => {
      if (activeRef.current) {
        setUser(null)
        setLoading(false)
      }
    })
  }, [pathname, ensureAuthClient])

  async function signInWithGoogle(next = '/account') {
    const supabase = await ensureAuthClient()
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: `${window.location.origin}/api/auth/callback?next=${encodeURIComponent(next)}` },
    })
    if (error) throw error
  }

  async function signInWithEmail(email, password) {
    const supabase = await ensureAuthClient()
    const { data, error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) throw error
    return data
  }

  async function signUpWithEmail(email, password, name, next = '/account', extraData = null) {
    const supabase = await ensureAuthClient()
    const emailRedirectTo = typeof window !== 'undefined'
      ? `${window.location.origin}/api/auth/callback?next=${encodeURIComponent(next)}`
      : undefined
    const userData = extraData && typeof extraData === 'object'
      ? { full_name: name, ...extraData }
      : { full_name: name }
    const { data, error } = await supabase.auth.signUp({
      email, password,
      options: { data: userData, ...(emailRedirectTo ? { emailRedirectTo } : {}) },
    })
    if (error) throw error
    return data
  }

  async function sendPasswordReset(email) {
    const supabase = await ensureAuthClient()
    const redirectTo = typeof window !== 'undefined'
      ? `${window.location.origin}/account/reset-password`
      : undefined
    const { error } = await supabase.auth.resetPasswordForEmail(email, redirectTo ? { redirectTo } : undefined)
    if (error) throw error
  }

  async function refreshSession() {
    const supabase = await ensureAuthClient()
    const { data } = await supabase.auth.refreshSession()
    const nextUser = data?.session ? buildUser(data.session) : null
    if (nextUser) setUser(nextUser)
    return nextUser
  }

  async function signOut() {
    const supabase = await ensureAuthClient()
    await supabase.auth.signOut()
    try {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.removeItem('osr-checkout-return-details')
      }
    } catch {}
    setUser(null)
  }

  return (
    <AuthContext.Provider value={{ user, loading, signInWithGoogle, signInWithEmail, signUpWithEmail, sendPasswordReset, refreshSession, signOut }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  return useContext(AuthContext)
}
