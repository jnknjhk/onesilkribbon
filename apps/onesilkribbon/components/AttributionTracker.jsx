'use client'
import { useEffect } from 'react'
import { usePathname } from 'next/navigation'
import { CONSENT_EVENT } from '@/lib/consent'
import { captureAttribution, syncAttributionConsent } from '@/lib/attribution'

// Captures first-touch visit attribution (UTM / external referrer / landing
// path) into sessionStorage on public storefront pages, and mirrors to
// localStorage only when the visitor has accepted analytics cookies.
export default function AttributionTracker() {
  const pathname = usePathname()

  useEffect(() => {
    captureAttribution()
  }, [pathname])

  useEffect(() => {
    const onConsentChange = () => syncAttributionConsent()
    window.addEventListener(CONSENT_EVENT, onConsentChange)
    window.addEventListener('storage', onConsentChange)
    return () => {
      window.removeEventListener(CONSENT_EVENT, onConsentChange)
      window.removeEventListener('storage', onConsentChange)
    }
  }, [])

  return null
}
