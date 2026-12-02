'use client'

import { useEffect, useRef } from 'react'

let observer = null
let observerUsers = 0

function acquireObserver() {
  if (!observer) {
    observer = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (!entry.isIntersecting) return
        entry.target.classList.remove('is-pending')
        entry.target.classList.add('is-in')
        observer?.unobserve(entry.target)
      })
    }, { threshold: 0.12, rootMargin: '0px 0px -6% 0px' })
  }
  observerUsers += 1
  return observer
}

function releaseObserver() {
  observerUsers = Math.max(0, observerUsers - 1)
  if (observerUsers === 0 && observer) {
    observer.disconnect()
    observer = null
  }
}

export default function Reveal({ children, className = '', delay = 0, as: Tag = 'div', ...rest }) {
  const ref = useRef(null)

  useEffect(() => {
    const element = ref.current
    if (!element) return
    const reveal = () => {
      element.classList.remove('is-pending')
      element.classList.add('is-in')
      observer?.unobserve(element)
    }
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || !('IntersectionObserver' in window)) {
      element.classList.add('is-in')
      return
    }
    element.classList.add('is-pending')
    const rect = element.getBoundingClientRect()
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight
    if (rect.top < viewportHeight && rect.bottom > 0) {
      reveal()
      return
    }
    const instance = acquireObserver()
    instance.observe(element)
    const onFocusIn = () => {
      reveal()
      element.removeEventListener('focusin', onFocusIn)
    }
    element.addEventListener('focusin', onFocusIn)
    return () => {
      element.removeEventListener('focusin', onFocusIn)
      instance.unobserve(element)
      releaseObserver()
      element.classList.remove('is-pending')
    }
  }, [])

  return (
    <Tag ref={ref} className={`osr-reveal ${className}`} style={{ '--osr-delay': `${delay}ms` }} {...rest}>
      {children}
    </Tag>
  )
}
