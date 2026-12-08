'use client'
import { useEffect, useState } from 'react'
import { accountRequest } from '@/lib/account-request'

export function useAccountOrders(user) {
  const [result, setResult] = useState(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!user) return
    const controller = new AbortController()
    accountRequest('/api/user/orders', user, { signal: controller.signal })
      .then(({ orders }) => {
        if (!Array.isArray(orders)) throw new Error('Invalid orders response')
        if (!controller.signal.aborted) setResult({ user, attempt, orders })
      })
      .catch(error => {
        if (!controller.signal.aborted) {
          setResult({ user, attempt, error: error?.status === 401 ? 'session-expired' : 'unavailable' })
        }
      })
    return () => controller.abort()
  }, [user, attempt])

  const current = result?.user === user && result?.attempt === attempt ? result : null
  return {
    orders: current?.orders ?? [],
    loading: !current,
    error: current?.error,
    retry: () => setAttempt(value => value + 1),
  }
}
