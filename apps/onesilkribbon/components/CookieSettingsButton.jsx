'use client'
import { OPEN_CONSENT_EVENT } from './CookieBanner'

export default function CookieSettingsButton({ label = 'Open Cookie Settings' }) {
  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new Event(OPEN_CONSENT_EVENT))}
      className="policy-cookie-btn"
    >
      {label}
    </button>
  )
}
