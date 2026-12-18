'use client'
import { useState, useEffect, createContext, useContext } from 'react'
import { createSupabaseBrowserClient } from './supabase-browser'

const AuthContext = createContext(null)

export function userInitial(user) {
  return String(user?.name || user?.email || '?').charAt(0).toUpperCase()
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(true)

  function buildUser(session) {
    if (!session?.user) return null
    // user_metadata is user-writable JSON; never pass non-strings to UI string methods.
    const meta = session.user.user_metadata || {}
    return {
      id: session.user.id,
      email: typeof session.user.email === 'string' ? session.user.email : '',
      name: typeof meta.full_name === 'string' ? meta.full_name : '',
      avatar: typeof meta.avatar_url === 'string' ? meta.avatar_url : '',
      accessToken: session.access_token,
    }
  }

  useEffect(() => {
    const supabase = createSupabaseBrowserClient()

    const applySession = session => {
      setUser(buildUser(session))
      setLoading(false)
    }

    supabase.auth.getSession().then(({ data: { session } }) => applySession(session))
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => applySession(session))

    return () => subscription.unsubscribe()
  }, [])

  async function signInWithGoogle(next = '/account') {
    const supabase = createSupabaseBrowserClient()
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: `${window.location.origin}/api/auth/callback?next=${encodeURIComponent(next)}` },
    })
    if (error) throw error
  }

  async function signInWithEmail(email, password) {
    const supabase = createSupabaseBrowserClient()
    const { data, error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) throw error
    return data
  }

  async function signUpWithEmail(email, password, name, next = '/account') {
    const supabase = createSupabaseBrowserClient()
    const emailRedirectTo = typeof window !== 'undefined'
      ? `${window.location.origin}/api/auth/callback?next=${encodeURIComponent(next)}`
      : undefined
    const { data, error } = await supabase.auth.signUp({
      email, password,
      options: { data: { full_name: name }, ...(emailRedirectTo ? { emailRedirectTo } : {}) },
    })
    if (error) throw error
    return data
  }

  async function refreshSession() {
    const supabase = createSupabaseBrowserClient()
    const { data } = await supabase.auth.refreshSession()
    if (data?.session) setUser(buildUser(data.session))
  }

  async function signOut() {
    const supabase = createSupabaseBrowserClient()
    await supabase.auth.signOut()
    setUser(null)
  }

  return (
    <AuthContext.Provider value={{ user, loading, signInWithGoogle, signInWithEmail, signUpWithEmail, refreshSession, signOut }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  return useContext(AuthContext)
}
