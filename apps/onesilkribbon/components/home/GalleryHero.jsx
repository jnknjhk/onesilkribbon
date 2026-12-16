'use client'

import { localPath, languageTag } from '@/lib/locale-paths'
import { T, useLanguage } from '@/components/Language'
import Link from 'next/link'
import { useEffect, useRef } from 'react'
import { useMarket } from '@/components/Market'
import { RIBBON_HUB_PATH } from '@/lib/storefront-nav'
import { formatGBP } from '@/lib/pricing'

export default function GalleryHero({ freeThreshold = 45, freeEnabled = true }) {
  const { lang } = useLanguage()
  const { shipping, money: marketMoney, available, currency, ready } = useMarket()
  const money = !ready ? marketMoney : currency === 'GBP' ? amount => formatGBP(amount, languageTag(lang)) : marketMoney
  const sectionRef = useRef(null)

  useEffect(() => {
    const section = sectionRef.current
    if (!section) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    const sticky = section.querySelector('.osr-hero-sticky')
    if (!sticky) return

    let start = 0
    let travel = 0

    // Match the sticky release point so mobile browser chrome cannot end the shrink early.
    const measure = () => {
      const top = parseFloat(window.getComputedStyle(sticky).top) || 0
      start = section.getBoundingClientRect().top + window.scrollY
      travel = section.offsetHeight - sticky.offsetHeight - top
    }

    let frame = 0
    let progress = '0.0000'
    const update = () => {
      frame = 0
      const next = (travel > 0 ? Math.min(1, Math.max(0, (window.scrollY - start) / travel)) : 0).toFixed(4)
      if (next === progress) return
      progress = next
      section.style.setProperty('--p', progress)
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
    const observer = 'IntersectionObserver' in window ? new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        window.addEventListener('scroll', onScroll, { passive: true })
      } else {
        window.removeEventListener('scroll', onScroll)
      }
      onScroll()
    }) : null
    if (observer) observer.observe(section)
    else window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onResize)
    return () => {
      observer?.disconnect()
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
              media="(width > 700px) and (min-aspect-ratio: 1/1) and (max-aspect-ratio: 3/2)"
              srcSet="/images/silk-gallery/hero-silk-collection-tablet.webp"
              width={1440}
              height={1080}
            />
            <source
              media="(max-width: 700px), (max-aspect-ratio: 5/4)"
              srcSet="/images/silk-gallery/hero-silk-collection-mobile.webp"
              width={900}
              height={1600}
            />
            <img
              className="osr-hero-media"
              src="/images/silk-gallery/hero-silk-collection-desktop.webp"
              width={1920}
              height={820}
              alt="Pearl White and Lotus Pink hand-frayed silk ribbons and a sage crinkle ribbon on wooden spools, arranged on red silk satin"
              loading="eager"
              fetchPriority="high"
            />
          </picture>
          <div className="osr-hero-shade" />
          <div className="osr-hero-grain" />
        </div>

        <div className="osr-hero-copy">
          <p className="osr-hero-kicker"><T>One Silk Ribbon · The studio collection</T></p>
          <h1 className="osr-hero-title" id="osr-hero-title"><T fallback={<>The quiet theatre of <em>silk.</em></>}>The quiet theatre of silk.</T></h1>
          <p className="osr-hero-sub">
            <T>Shop handmade mulberry silk ribbons for embroidery and bouquets, and explore silk fabric by the metre.</T>
          </p>
          <div className="osr-hero-actions">
            <a className="osr-btn osr-btn--light" href="#rooms"><T>Enter the gallery</T></a>
            <Link className="osr-textlink osr-textlink--light" href={localPath(RIBBON_HUB_PATH,lang)}><T>Explore the ribbons</T></Link>
          </div>
        </div>

        <div className="osr-hero-scroll" aria-hidden="true"><T>Scroll to enter</T></div>
        <div className="osr-hero-label">
          <span>No. 01 — <T>Pearl White</T></span>
          <strong><T>Hand-torn silk crepe satin, 19 momme</T></strong>
          <small>
            {(shipping?.freeShippingEnabled ?? freeEnabled)
              ? <T values={{ amount:money(shipping?.freeShippingThreshold ?? freeThreshold) }}>{"Free shipping on orders of {amount} or more"}</T>
              : <T values={{ count: available.length }}>{'International shipping to {count} destinations'}</T>}
          </small>
        </div>
      </div>
    </section>
  )
}
