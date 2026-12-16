'use client'
import { useEffect } from 'react'

// Closing a menu must not unlock the page while the basket is still open.
let locks = 0
let previousOverflow = ''
let previousPaddingRight = null

export function useBodyScrollLock(locked) {
  useEffect(() => {
    if (!locked) return
    if (locks++ === 0) {
      previousOverflow = document.body.style.overflow
      // Measure the scrollbar gap before hiding overflow: once
      // overflow:hidden removes the scrollbar, clientWidth equals innerWidth
      // and the compensation would always be zero.
      const gap = typeof window !== 'undefined' && document.documentElement
        ? window.innerWidth - document.documentElement.clientWidth
        : 0
      document.body.style.overflow = 'hidden'
      // Hide overflow on the body without shifting the page when a classic
      // scrollbar disappears; keep the space it occupied.
      if (gap > 0) {
        previousPaddingRight = document.body.style.paddingRight
        const current = parseFloat(window.getComputedStyle?.(document.body)?.paddingRight) || 0
        document.body.style.paddingRight = `${current + gap}px`
      }
    }
    return () => {
      if (--locks === 0) {
        document.body.style.overflow = previousOverflow
        if (previousPaddingRight !== null) {
          document.body.style.paddingRight = previousPaddingRight
          previousPaddingRight = null
        }
      }
    }
  }, [locked])
}
