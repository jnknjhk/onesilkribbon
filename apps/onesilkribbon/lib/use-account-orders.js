'use client'
import { useEffect, useState } from 'react'
import { accountRequest } from '@/lib/account-request'

export function useAccountOrders(user, refreshSession) {
  const [result, setResult] = useState(null)
  const [attempt, setAttempt] = useState(0)
  const userId = user?.id ?? null

  useEffect(() => {
    if (!user || !userId) return
    const controller = new AbortController()
    accountRequest('/api/user/orders', user, { signal: controller.signal, refreshSession })
      .then(({ orders }) => {
        if (!Array.isArray(orders)) throw new Error('Invalid orders response')
        if (!controller.signal.aborted) setResult({ userId, attempt, orders })
      })
      .catch(error => {
        if (!controller.signal.aborted) {
          setResult({ userId, attempt, error: error?.status === 401 ? 'session-expired' : 'unavailable' })
        }
      })
    return () => controller.abort()
    // Re-fetch when customer identity or explicit retry changes, not when Supabase rotates the token object.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, attempt])

  const current = userId && result?.userId === userId && result?.attempt === attempt ? result : null
  return {
    orders: current?.orders ?? [],
    loading: !current,
    error: current?.error,
    retry: () => setAttempt(value => value + 1),
  }
}
