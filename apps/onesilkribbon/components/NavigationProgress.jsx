'use client'

import { useEffect, useRef } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'

// Lightweight top champagne-gold progress bar for Next.js soft navigations.
// Uses direct ref attribute toggles (zero React re-renders) so fast transitions
// stay snappy while slow networks immediately confirm a tap registered.
export default function NavigationProgress() {
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const searchKey = searchParams?.toString() || ''
  const barRef = useRef(null)
  const finishTimer = useRef(null)
  const safetyTimer = useRef(null)
  const activeRef = useRef(false)

  useEffect(() => {
    const clearTimers = () => {
      window.clearTimeout(finishTimer.current)
      window.clearTimeout(safetyTimer.current)
    }

    const start = () => {
      const bar = barRef.current
      if (!bar) return
      clearTimers()
      activeRef.current = true
      bar.dataset.state = 'reset'
      // Force layout once so repeated navigations replay the progress sweep cleanly.
      void bar.offsetWidth
      bar.dataset.state = 'loading'
      safetyTimer.current = window.setTimeout(() => {
        activeRef.current = false
        if (barRef.current) delete barRef.current.dataset.state
      }, 12000)
    }

    const onClick = event => {
      if (event.defaultPrevented || event.button !== 0) return
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      const anchor = event.target?.closest?.('a[href]')
      if (!anchor) return
      if (anchor.target && anchor.target !== '_self') return
      if (anchor.hasAttribute('download')) return
      const rawHref = anchor.getAttribute('href') || ''
      if (!rawHref || rawHref.startsWith('#') || /^(?:mailto:|tel:|javascript:)/i.test(rawHref)) return
      let targetUrl
      try {
        targetUrl = new URL(anchor.href, window.location.href)
      } catch {
        return
      }
      if (targetUrl.origin !== window.location.origin) return
      if (targetUrl.pathname === window.location.pathname && targetUrl.search === window.location.search) return
      start()
    }

    const onPopState = () => start()

    document.addEventListener('click', onClick, true)
    window.addEventListener('popstate', onPopState)
    return () => {
      clearTimers()
      document.removeEventListener('click', onClick, true)
      window.removeEventListener('popstate', onPopState)
    }
  }, [])

  useEffect(() => {
    const bar = barRef.current
    if (!bar || !activeRef.current) return
    activeRef.current = false
    window.clearTimeout(safetyTimer.current)
    window.clearTimeout(finishTimer.current)
    bar.dataset.state = 'finishing'
    finishTimer.current = window.setTimeout(() => {
      if (barRef.current && barRef.current.dataset.state === 'finishing') {
        delete barRef.current.dataset.state
      }
    }, 280)
  }, [pathname, searchKey])

  return (
    <div className="osr-nav-progress" aria-hidden="true">
      <div ref={barRef} className="osr-nav-progress-bar" />
    </div>
  )
}
