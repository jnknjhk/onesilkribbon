'use client'
import { useState, useEffect, useCallback } from 'react'
import { fetchShippingSettings } from '@/lib/shipping-settings-request'

export function useShippingSettings(initialSettings = null) {
  const [settings, setSettings] = useState(initialSettings)
  const [error, setError] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const retry = useCallback(() => setAttempt(value => value + 1), [])

  useEffect(() => {
    setError(false)
    if (initialSettings && attempt === 0) {
      setSettings(initialSettings)
      return
    }
    setSettings(null)
    let active = true
    const controller = new AbortController()
    const timeout = setTimeout(() => {
      if (active) {
        setError(true)
        controller.abort()
      }
    }, 10000)
    fetchShippingSettings(controller.signal)
      .then(settings => {
        if (active && !controller.signal.aborted) setSettings(settings)
      })
      .catch(() => { if (active) setError(true) })
      .finally(() => clearTimeout(timeout))
    return () => {
      active = false
      clearTimeout(timeout)
      controller.abort()
    }
  }, [attempt, initialSettings])

  return { settings, error, retry }
}
