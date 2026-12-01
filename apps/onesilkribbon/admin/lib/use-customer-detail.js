'use client'
import { useEffect, useState } from 'react'
import { api } from './api'

// One customer detail request per email. Switching customers aborts the old
// request so a late response can never populate the next customer's page.
export function useCustomerDetail(email) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    let active = true
    setData(null)
    setError('')
    api(`/api/admin/customers?email=${encodeURIComponent(email)}`, { signal: controller.signal })
      .then(result => { if (active) setData(result) })
      .catch(err => {
        if (active && err?.name !== 'AbortError') setError(err.message || '客户加载失败')
      })
    return () => {
      active = false
      controller.abort()
    }
  }, [email])

  return { data, error }
}
