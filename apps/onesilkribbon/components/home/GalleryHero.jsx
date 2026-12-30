'use client'

import { localPath, languageTag } from '@/lib/locale-paths'
import { T, useLanguage } from '@/components/Language'
import Link from 'next/link'
import { useEffect, useRef } from 'react'
import { useMarket } from '@/components/Market'
import { RIBBON_HUB_PATH } from '@/lib/storefront-nav'
import { formatGBP } from '@/lib/pricing'
import { clientDisplayImageUrl } from '@/lib/display-image-client.mjs'

const DEFAULT_HERO = {
  desktop: '/images/silk-gallery/hero-silk-collection-desktop.webp',
  tablet: '/images/silk-gallery/hero-silk-collection-tablet.webp',
  mobile: '/images/silk-gallery/hero-silk-collection-mobile.webp',
}

export default function GalleryHero({ heroImages = null, freeThreshold = 45, freeEnabled = true }) {
  const customDesktop = heroImages?.desktop || null
  // Desktop and tablet hero banners use the original high-resolution upload directly (avoiding the 1600px display-variant cap).
  const desktopSrc = customDesktop || DEFAULT_HERO.desktop
  const tabletSrc = heroImages?.tablet || customDesktop || DEFAULT_HERO.tablet
  const mobileSrc = heroImages?.mobile
    ? clientDisplayImageUrl(heroImages.mobile, 1600)
    : customDesktop
      ? clientDisplayImageUrl(customDesktop, 1600)
      : DEFAULT_HERO.mobile
  const { lang } = useLanguage()
  const { shipping, thresholdMoney, available, currency, ready } = useMarket()
  const thresholdDisplay = !ready ? thresholdMoney : currency === 'GBP' ? amount => formatGBP(amount, languageTag(lang)) : thresholdMoney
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
              srcSet={tabletSrc}
              width={1440}
              height={1080}
            />
            <source
              media="(max-width: 700px), (max-aspect-ratio: 5/4)"
              srcSet={mobileSrc}
              width={900}
              height={1600}
            />
            <img
              className="osr-hero-media"
              src={desktopSrc}
              width={1920}
              height={820}
              style={customDesktop ? { objectPosition: 'center center' } : undefined}
              alt="Rows of vintage crinkle mulberry silk ribbons wound on wooden spools in studio colourways including blues, purples, greens, pinks and reds"
              loading="eager"
              fetchPriority="high"
            />
          </picture>
          <div className="osr-hero-shade" />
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
          <span>No. 01 — <T>Vintage Crinkle Silk</T></span>
          <strong><T>Hand-crinkled mulberry silk on wooden spools, 10mm</T></strong>
          <small>
            {(shipping?.freeShippingEnabled ?? freeEnabled)
              ? <T values={{ amount:thresholdDisplay(shipping?.freeShippingThreshold ?? freeThreshold) }}>{"Free shipping on orders of {amount} or more"}</T>
              : <T values={{ count: available.length }}>{'International shipping to {count} destinations'}</T>}
          </small>
        </div>
      </div>
    </section>
  )
}
