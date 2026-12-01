'use client'

import Link from 'next/link'
import { useEffect, useRef } from 'react'
import { formatGBP } from '@/lib/pricing'
import { CHECKOUT_COUNTRIES } from '@/lib/checkout-countries'

export default function GalleryHero({ freeThreshold = 45, freeEnabled = true }) {
  const sectionRef = useRef(null)

  useEffect(() => {
    const section = sectionRef.current
    if (!section) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    const sticky = section.querySelector('.osr-hero-sticky')
    let pinnedHeight = window.innerHeight

    // Match the sticky release point so mobile browser chrome cannot end the shrink early.
    const measure = () => {
      if (!sticky) return
      const top = parseFloat(window.getComputedStyle(sticky).top) || 0
      pinnedHeight = sticky.offsetHeight + top
    }

    let frame = 0
    const update = () => {
      frame = 0
      const rect = section.getBoundingClientRect()
      const travel = section.offsetHeight - pinnedHeight
      if (travel <= 0) return
      const progress = Math.min(1, Math.max(0, -rect.top / travel))
      section.style.setProperty('--p', progress.toFixed(4))
    }
    const onScroll = () => {
      if (frame) return
      frame = window.requestAnimationFrame(update)
    }
    const onResize = () => {
      measure()
      onScroll()
    }

    measure()
    update()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onResize)
      window.cancelAnimationFrame(frame)
    }
  }, [])

  return (
    <section className="osr-hero" ref={sectionRef} aria-labelledby="osr-hero-title">
      <div className="osr-hero-sticky">
        <div className="osr-hero-frame">
          <picture>
            <source
              media="(max-width: 700px), (max-aspect-ratio: 5/4)"
              srcSet="/images/silk-gallery/hero-atelier-mobile.webp"
              width={900}
              height={1599}
            />
            <img
              className="osr-hero-media"
              src="/images/silk-gallery/hero-atelier-desktop.webp"
              width={1920}
              height={819}
              alt="Pearl White hand-frayed silk, blush crinkle ribbon and berry-red fine ribbon beside a tied invitation and floral embroidery"
              loading="eager"
              fetchPriority="high"
            />
          </picture>
          <div className="osr-hero-shade" />
          <div className="osr-hero-grain" />
        </div>

        <div className="osr-hero-copy">
          <p className="osr-hero-kicker">One Silk Ribbon · The studio collection</p>
          <h1 className="osr-hero-title" id="osr-hero-title">The quiet theatre of <em>silk.</em></h1>
          <p className="osr-hero-sub">
            Explore hand-torn silk ribbon, fine ribbon for embroidery and the small tools of the atelier.
          </p>
          <div className="osr-hero-actions">
            <a className="osr-btn osr-btn--light" href="#rooms">Enter the gallery</a>
            <Link className="osr-textlink osr-textlink--light" href="/collections#ribbons">Explore the ribbons</Link>
          </div>
        </div>

        <div className="osr-hero-scroll" aria-hidden="true">Scroll to enter</div>
        <div className="osr-hero-label">
          <span>No. 01 — Pearl White</span>
          <strong>Hand-torn silk crêpe satin, 19 momme</strong>
          <small>
            {freeEnabled
              ? `Complimentary shipping over ${formatGBP(freeThreshold)}`
              : `International shipping to ${CHECKOUT_COUNTRIES.length} destinations`}
          </small>
        </div>
      </div>
    </section>
  )
}
