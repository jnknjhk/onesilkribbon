'use client'
import { T } from '@/components/Language'
import { useState, useEffect, useRef } from 'react'
import Link from 'next/link'
import { needsConsentPrompt, setConsent } from '@/lib/consent'

export const OPEN_CONSENT_EVENT = 'osr-open-cookie-settings'

export default function CookieBanner() {
  const [visible, setVisible] = useState(false)
  const bannerRef = useRef(null)

  useEffect(() => {
    try {
      // Probe storage access before prompting: private-mode/denied localStorage
      // cannot persist a choice, so keep the banner hidden instead of showing
      // it on every visit. When storage works, version changes still re-prompt.
      const probeKey = '__osr_consent_probe__'
      localStorage.setItem(probeKey, '1')
      localStorage.removeItem(probeKey)
      if (needsConsentPrompt()) setVisible(true)
    } catch {
      // localStorage 不可用（隐私模式）——存不住选择，就别反复弹横幅烦人了。
      // Analytics 那边同样读不到同意状态，默认不会加载 GA。
    }
    // Footer's "Cookie settings" control lets visitors change or withdraw a
    // previous choice at any time by reopening the same banner.
    const openSettings = () => setVisible(true)
    window.addEventListener(OPEN_CONSENT_EVENT, openSettings)
    return () => window.removeEventListener(OPEN_CONSENT_EVENT, openSettings)
  }, [])

  // Reserve the banner's real height at the end of the page and in scroll
  // offsets, so it never covers the policy links or focused controls.
  useEffect(() => {
    if (!visible) return
    const root = document.documentElement
    const banner = bannerRef.current
    const apply = () => {
      if (!banner) return
      root.style.setProperty('--cookie-banner-height', `${banner.offsetHeight}px`)
    }
    apply()
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(apply) : null
    if (banner && observer) observer.observe(banner)
    window.addEventListener('resize', apply)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', apply)
      root.style.removeProperty('--cookie-banner-height')
    }
  }, [visible])

  // 选择要经过 setConsent()，它会派发事件让 Analytics 立即响应，
  // 不用刷新页面 GA 就能开始/继续保持关闭
  const accept = () => {
    setConsent('accepted')
    setVisible(false)
  }

  const decline = () => {
    setConsent('declined')
    setVisible(false)
  }

  if (!visible) return null

  return (
    <>
      <div ref={bannerRef} className="cookie-banner">
        <p style={{
          fontSize: 12, color: 'rgba(255,255,255,0.75)', lineHeight: 1.8,
          flex: 1, minWidth: 0,
        }}>
          <T>We use cookies to keep your basket and understand how you use our site.</T>{' '}
          <Link href="/cookies" className="cookie-policy-link">
            <T>Cookie Policy</T>
          </Link>
        </p>
        <div className="cookie-actions">
          <button type="button" className="cookie-decline" onClick={decline}>
            <T>Decline</T>
          </button>
          <button type="button" className="cookie-accept" onClick={accept}>
            <T>Accept</T>
          </button>
        </div>
      </div>

      <style dangerouslySetInnerHTML={{ __html: `
        body { padding-bottom: var(--cookie-banner-height, 0px); }
        html { scroll-padding-bottom: var(--cookie-banner-height, 0px); }
        .cookie-banner {
          position: fixed; bottom: 0; left: 0; right: 0; z-index: 150;
          background: var(--ink);
          border-top: 1px solid rgba(255,255,255,0.08);
          padding: 16px var(--page-padding, 24px) max(16px, env(safe-area-inset-bottom));
          display: flex; align-items: center; justify-content: space-between;
          gap: 20px; flex-wrap: wrap;
        }
        .cookie-actions {
          display: flex; gap: 10px; flex-shrink: 0;
        }
        .cookie-policy-link {
          color: var(--gold); text-decoration: underline; text-underline-offset: 0.2em;
        }
        .cookie-actions button {
          min-height: 44px; padding: 10px 24px; border: 1px solid transparent;
          font-size: 11px; letter-spacing: .16em; text-transform: uppercase;
        }
        .cookie-actions .cookie-accept { background: var(--gold); color: var(--ink); }
        .cookie-actions .cookie-accept:hover { background: var(--warm); }
        .cookie-actions .cookie-decline {
          background: transparent; color: var(--cream); border-color: var(--taupe);
        }
        .cookie-actions .cookie-decline:hover { border-color: var(--cream); }
        .cookie-banner :is(a, button):focus-visible {
          outline: 2px solid var(--cream); outline-offset: 3px;
        }
        @media (max-width: 600px) {
          .cookie-banner {
            flex-direction: column;
            align-items: stretch;
            padding: 12px 20px max(12px, env(safe-area-inset-bottom));
            gap: 12px;
          }
          .cookie-actions {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 8px;
          }
          .cookie-actions button { width: 100%; }
        }
      ` }} />
    </>
  )
}
