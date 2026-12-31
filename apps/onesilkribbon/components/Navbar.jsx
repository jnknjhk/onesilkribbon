'use client'
import { localPath } from '@/lib/locale-paths'
import { T, ProductName, useLanguage } from '@/components/Language'
import { MarketSelector } from './Market'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import Image from 'next/image'
import { usePathname } from 'next/navigation'
import { useCart } from '@/lib/cart'
import { useAuth, userInitial } from '@osr/core/lib/auth'
import { useBodyScrollLock } from '@/lib/use-body-scroll-lock'
import { loopTabFocus } from '@/lib/loop-tab-focus'
import { shopGroupsFor } from '@/lib/storefront-nav'

export function Navbar({
  fabricAvailable = false,
  logoImage = '/images/logo.png',
  megaImage = '/images/silk-gallery/hero-desktop.jpg',
} = {}) {
  const [scrolled, setScrolled] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState([])
  const [searching, setSearching] = useState(false)
  const [searchPartial, setSearchPartial] = useState(false)
  const [accountOpen, setAccountOpen] = useState(false)
  const [searchError, setSearchError] = useState('')
  const [searchRetry, setSearchRetry] = useState(0)
  const [shopOpen, setShopOpen] = useState(false)
  const [failedAvatarSrc, setFailedAvatarSrc] = useState('')
  const searchInputRef = useRef(null)
  const accountRef = useRef(null)
  const navRef = useRef(null)
  const menuRef = useRef(null)
  const searchRef = useRef(null)
  const megaRef = useRef(null)
  const shopTriggerRef = useRef(null)
  const shopWasOpen = useRef(false)
  const shopRestoreFocus = useRef(true)
  const shopOpenRef = useRef(false)
  const megaBlurTimer = useRef(null)
  const accountTriggerRef = useRef(null)
  const accountOpenRef = useRef(false)
  const { t, lang } = useLanguage()
  const pathname = usePathname()

  const toggleCart = useCart(state => state.toggleCart)
  const cartOpen = useCart(state => state.isOpen)
  const itemCount = useCart(state => state.getItemCount())
  const { user, loading, signOut } = useAuth()

  const basePath = lang && lang !== 'en' && (pathname === `/${lang}` || pathname.startsWith(`/${lang}/`))
    ? (pathname.slice(lang.length + 1) || '/')
    : pathname
  const isShopActive = basePath.startsWith('/collections')
  const groups = shopGroupsFor(fabricAvailable)

  const closeAll = useCallback(() => {
    setShopOpen(false)
    setMenuOpen(false)
    setSearchOpen(false)
    setAccountOpen(false)
  }, [])

  useBodyScrollLock(menuOpen || searchOpen)

  useEffect(() => () => {
    if (megaBlurTimer.current != null) {
      window.clearTimeout(megaBlurTimer.current)
      megaBlurTimer.current = null
    }
  }, [])

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 50)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  useEffect(() => {
    if (!cartOpen) return
    closeAll()
  }, [cartOpen, closeAll])

  useEffect(() => {
    const wide = window.matchMedia('(min-width: 961px)')
    const onChange = () => {
      setMenuOpen(false)
      setShopOpen(false)
    }
    wide.addEventListener('change', onChange)
    return () => wide.removeEventListener('change', onChange)
  }, [])

  useEffect(() => {
    if ((!menuOpen && !searchOpen) || cartOpen) return
    const nav = navRef.current
    const panel = searchOpen ? searchRef.current : menuRef.current
    const previous = document.activeElement
    const selector = 'a[href], button:not([disabled]), input:not([disabled])'
    const visible = element => {
      if (!element || element.getClientRects().length === 0) return false
      if (typeof element.closest === 'function' && element.closest('[inert]')) return false
      return true
    }
    const controls = () => [nav, panel].flatMap(root =>
      [...(root?.querySelectorAll(selector) || [])].filter(visible)
    )
    const belongs = element => nav?.contains(element) || panel?.contains(element)
    panel?.querySelector(searchOpen ? 'input' : 'a[href]')?.focus({ preventScroll: true })
    const trapTab = event => {
      if (event.key !== 'Tab' || event.defaultPrevented) return
      loopTabFocus(event, controls(), document.activeElement, belongs)
    }
    document.addEventListener('keydown', trapTab)
    return () => {
      document.removeEventListener('keydown', trapTab)
      if (previous?.isConnected && (panel?.contains(document.activeElement) || document.activeElement === document.body)) {
        previous.focus({ preventScroll: true })
      }
    }
  }, [menuOpen, searchOpen, cartOpen])

  useEffect(() => {
    shopOpenRef.current = shopOpen
    if (!shopOpen) {
      if (!shopWasOpen.current) return
      shopWasOpen.current = false
      if (shopRestoreFocus.current) shopTriggerRef.current?.focus({ preventScroll: true })
      shopRestoreFocus.current = true
      return
    }
    shopWasOpen.current = true
    const frame = window.requestAnimationFrame(() => {
      megaRef.current?.querySelector('a[href], button')?.focus({ preventScroll: true })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [shopOpen])

  useEffect(() => {
    closeAll()
  }, [pathname, closeAll])

  useEffect(() => {
    const onKeyDown = event => {
      if (event.key !== 'Escape') return
      const restoreAccountFocus = accountOpenRef.current
      closeAll()
      if (restoreAccountFocus) accountTriggerRef.current?.focus({ preventScroll: true })
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [closeAll])

  useEffect(() => {
    if (!searchOpen) {
      setSearchQuery('')
      setSearchResults([])
    }
  }, [searchOpen])

  useEffect(() => {
    const query = searchQuery.trim()
    setSearchResults([])
    setSearchError('')
    setSearchPartial(false)
    if (!searchOpen || query.length < 2 || query.length > 100) {
      setSearching(false)
      return
    }
    const controller = new AbortController()
    let active = true
    let deadline
    setSearching(true)
    const timer = setTimeout(async () => {
      deadline = setTimeout(() => controller.abort(), 10000)
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`, { signal: controller.signal })
        if (!res.ok) throw new Error('Search unavailable')
        const data = await res.json()
        const results = Array.isArray(data) ? data : data?.results
        if (!Array.isArray(results)) throw new Error('Search unavailable')
        if (!active) return
        const partial = Boolean(data?.partial)
        setSearchPartial(partial)
        if (partial && results.length === 0) {
          setSearchResults([])
          setSearchError('Some search sources are unavailable right now. Please try again.')
          return
        }
        setSearchResults(results)
      } catch {
        if (active) {
          setSearchResults([])
          setSearchPartial(false)
          setSearchError('Search is unavailable right now. Please try again.')
        }
      } finally {
        clearTimeout(deadline)
        if (active) setSearching(false)
      }
    }, 300)
    return () => {
      active = false
      clearTimeout(timer)
      clearTimeout(deadline)
      controller.abort()
    }
  }, [searchQuery, searchOpen, searchRetry])

  useEffect(() => {
    const handler = event => {
      if (accountRef.current && !accountRef.current.contains(event.target)) setAccountOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  useEffect(() => {
    accountOpenRef.current = accountOpen
  }, [accountOpen])

  const handleAccountBlur = event => {
    const next = event.relatedTarget
    if (next && accountRef.current?.contains(next)) return
    setAccountOpen(false)
  }

  // Close the desktop Shop menu when focus leaves the header overlay.
  // The deferral lets Escape and link-click closes finish first, so their
  // existing focus-return behaviour is preserved.
  const handleMegaBlur = event => {
    const next = event.relatedTarget
    if (next && (megaRef.current?.contains(next) || navRef.current?.contains(next))) return
    if (megaBlurTimer.current != null) window.clearTimeout(megaBlurTimer.current)
    megaBlurTimer.current = window.setTimeout(() => {
      megaBlurTimer.current = null
      if (!megaRef.current?.classList.contains('is-open')) return
      if (!shopOpenRef.current) return
      const active = document.activeElement
      if (active && (megaRef.current?.contains(active) || navRef.current?.contains(active))) return
      shopRestoreFocus.current = false
      setShopOpen(false)
    }, 0)
  }

  const handleSignOut = async () => {
    setAccountOpen(false)
    await signOut()
  }

  const directLinks = [
    { href: '/about', label: 'About' },
    { href: '/bespoke', label: 'Bespoke' },
    { href: '/journal', label: 'Journal' },
  ]

  return (
    <>
      <nav ref={navRef} className={`site-nav osr-nav is-solid ${scrolled ? 'is-scrolled' : ''}`} aria-label={t('Main navigation')}>
        <Link href={localPath("/",lang)} onClick={closeAll} className="osr-brand">
          <Image
            src={logoImage}
            alt="One Silk Ribbon"
            width={30}
            height={30}
            loading="eager"
            className="osr-brand-logo"
          />
          <span className="osr-brand-text">
            One <em>Silk</em> Ribbon
          </span>
        </Link>

        <div className="osr-desktop-nav">
          <button
            ref={shopTriggerRef}
            type="button"
            className={`osr-shop-trigger ${isShopActive ? 'is-active' : ''}`}
            aria-expanded={shopOpen}
            aria-controls="osr-mega"
            aria-current={isShopActive ? 'page' : undefined}
            onClick={() => {
              setShopOpen(value => !value)
              setMenuOpen(false)
              setSearchOpen(false)
              setAccountOpen(false)
            }}
          >
            <T>Shop</T> <span className="osr-chevron" aria-hidden="true">⌄</span>
          </button>
          {directLinks.map(link => {
            const active = basePath.startsWith(link.href)
            return (
              <Link key={link.href} href={localPath(link.href,lang)} className={`osr-nav-link ${active ? 'is-active' : ''}`} aria-current={active ? 'page' : undefined}>
                <T>{link.label}</T>
              </Link>
            )
          })}
        </div>

        <div className="osr-nav-tools">
          <MarketSelector />
          <button
            type="button"
            className="osr-icon-btn"
            aria-label={t('Search')}
            aria-expanded={searchOpen}
            onClick={() => {
              setSearchOpen(value => !value)
              setShopOpen(false)
              setMenuOpen(false)
              setAccountOpen(false)
            }}
          >
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4">
              <circle cx="11" cy="11" r="8" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
          </button>

          {!loading && (
            <div className="osr-desktop-account" ref={accountRef} onBlur={handleAccountBlur} style={{ position: 'relative' }}>
              {user ? (
                <button
                  ref={accountTriggerRef}
                  type="button"
                  onClick={() => setAccountOpen(value => !value)}
                  className="osr-icon-btn"
                  aria-label={t('My account')}
                  aria-expanded={accountOpen}
                  style={{ padding: 4 }}
                >
                  {user.avatar && failedAvatarSrc !== user.avatar ? (
                    <img
                      src={user.avatar}
                      alt={user.name || user.email}
                      width={28}
                      height={28}
                      decoding="async"
                      referrerPolicy="no-referrer"
                      onError={() => setFailedAvatarSrc(user.avatar)}
                      style={{ width: 28, height: 28, borderRadius: '50%', objectFit: 'cover', display: 'block', border: '1.5px solid var(--osr-gold)' }}
                    />
                  ) : (
                    <div style={{ width: 28, height: 28, borderRadius: '50%', background: 'var(--osr-gold)', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 400 }}>
                      {userInitial(user)}
                    </div>
                  )}
                </button>
              ) : (
                <Link href="/login" className="osr-icon-btn" aria-label={t('Sign in')} style={{ display: 'flex', padding: 6 }}>
                  <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4">
                    <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                    <circle cx="12" cy="7" r="4" />
                  </svg>
                </Link>
              )}

              {user && accountOpen && (
                <div style={{ position: 'absolute', top: 'calc(100% + 10px)', right: 0, width: 220, background: 'var(--osr-paper)', border: '1px solid var(--osr-line)', boxShadow: '0 8px 32px rgba(28,23,20,0.10)', zIndex: 200, animation: 'osrFade 0.18s ease' }}>
                  <div style={{ padding: '14px 16px 12px', borderBottom: '1px solid var(--osr-line-soft)' }}>
                    <p style={{ fontSize: 13, color: 'var(--osr-ink)', fontWeight: 400, marginBottom: 2 }}>{user.name || 'My Account'}</p>
                    <p style={{ fontSize: 11, color: 'var(--osr-muted)', wordBreak: 'break-all' }}>{user.email}</p>
                  </div>
                  {[
                    { href: '/account', label: 'My Account' },
                    { href: '/account/orders', label: 'My Orders' },
                    { href: '/account/addresses', label: 'Saved Addresses' },
                    { href: '/account/profile', label: 'Edit Profile' },
                  ].map(item => (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={() => setAccountOpen(false)}
                      style={{ display: 'block', padding: '10px 16px', fontSize: 12, color: 'var(--osr-ink-soft)', letterSpacing: '.03em', borderBottom: '1px solid var(--osr-line-soft)' }}
                    >
                      <T>{item.label}</T>
                    </Link>
                  ))}
                  <button
                    type="button"
                    onClick={handleSignOut}
                    style={{ display: 'block', width: '100%', textAlign: 'left', padding: '10px 16px', fontSize: 11, color: 'var(--osr-muted)', letterSpacing: '.08em', textTransform: 'uppercase', background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'var(--font-body)' }}
                  >
                    <T>Sign Out</T>
                  </button>
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              setMenuOpen(false)
              setSearchOpen(false)
              setShopOpen(false)
              setAccountOpen(false)
              toggleCart()
            }}
            className="osr-icon-btn"
            aria-label={t('Basket')}
            style={{ position: 'relative' }}
          >
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4">
              <path d="M6 2L3 6v14a2 2 0 002 2h14a2 2 0 002-2V6l-3-4z" />
              <line x1="3" y1="6" x2="21" y2="6" />
              <path d="M16 10a4 4 0 01-8 0" />
            </svg>
            {itemCount > 0 && <span className="osr-bag-count">{itemCount}</span>}
          </button>

          <button
            type="button"
            className={`osr-burger ${menuOpen ? 'is-open' : ''}`}
            aria-label={menuOpen ? t('Close menu') : t('Open menu')}
            aria-expanded={menuOpen}
            aria-controls="osr-mobile-menu"
            onClick={() => {
              setMenuOpen(value => !value)
              setSearchOpen(false)
              setShopOpen(false)
              setAccountOpen(false)
            }}
          >
            <span /><span /><span />
          </button>
        </div>
      </nav>

      <div className={`osr-mega-scrim ${shopOpen ? 'is-open' : ''}`} onClick={() => setShopOpen(false)} aria-hidden="true" />
      <div
        ref={megaRef}
        className={`osr-mega ${shopOpen ? 'is-open' : ''}`}
        id="osr-mega"
        aria-label={t('Shop menu')}
        inert={!shopOpen}
        aria-hidden={!shopOpen}
        onBlur={handleMegaBlur}
      >
        <div className={`osr-mega-inner ${groups.length > 3 ? 'has-fabric' : ''}`}>
          {groups.map(group => (
            <div key={group.id} className="osr-mega-group">
              <Link href={localPath(group.href,lang)} onClick={() => setShopOpen(false)}>
                <T>{group.label}</T> <span><T>{group.note}</T></span>
              </Link>
              <ul className="osr-mega-list">
                {group.links.map(link => (
                  <li key={link.href}>
                    <Link href={localPath(link.href,lang)} onClick={() => setShopOpen(false)}>
                      <strong><T>{link.label}</T></strong>
                      <small><T>{link.note}</T></small>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <Link href={localPath('/collections/hand-frayed-silk-ribbons', lang)} className="osr-mega-tile" onClick={() => setShopOpen(false)}>
            <Image src={megaImage} alt="Pearl White hand-frayed silk ribbon on a vintage wooden spool" fill sizes="280px" style={{ objectFit: 'cover' }} />
            <div className="osr-mega-tile-body">
              <h3><T>The Ribbon House</T></h3>
              <p><T>Pearl White · hand-torn crepe satin</T></p>
            </div>
          </Link>
        </div>
        <div className="osr-mega-foot">
          <Link className="osr-textlink" href={localPath('/collections', lang)} onClick={() => setShopOpen(false)}><T>Browse all collections</T></Link>
        </div>
      </div>

      <div
        ref={menuRef}
        className={`osr-mobile-menu ${menuOpen ? 'is-open' : ''}`}
        id="osr-mobile-menu"
        role="dialog"
        aria-modal={menuOpen ? 'true' : undefined}
        aria-label={t('Mobile navigation')}
        inert={!menuOpen}
        aria-hidden={!menuOpen}
      >
        <div className="osr-mobile-top">
          <Link href={localPath("/",lang)} onClick={() => setMenuOpen(false)}><T>Home</T></Link>
          <Link href={localPath("/collections",lang)} onClick={() => setMenuOpen(false)}><T>Shop all collections</T></Link>
        </div>

        {groups.map((group, index) => (
          <MobileGroup key={group.id} group={group} index={index} onNavigate={() => setMenuOpen(false)} />
        ))}

        <div className="osr-mobile-footer">
          <Link href={localPath("/about", lang)} onClick={() => setMenuOpen(false)}><T>Our Story</T></Link>
          <Link href={localPath("/bespoke", lang)} onClick={() => setMenuOpen(false)}><T>Bespoke &amp; Trade</T></Link>
          <Link href={localPath("/journal", lang)} onClick={() => setMenuOpen(false)}><T>Journal</T></Link>
          <Link href={localPath("/contact", lang)} onClick={() => setMenuOpen(false)}><T>Contact</T></Link>
          <Link href={localPath("/track-order", lang)} onClick={() => setMenuOpen(false)}><T>Track Order</T></Link>
          <Link href={localPath("/faq", lang)} onClick={() => setMenuOpen(false)}><T>FAQ &amp; Help</T></Link>
          {user ? (
            <>
              <Link href="/account" onClick={() => setMenuOpen(false)}><T>My Account</T></Link>
              <Link href="/account/orders" onClick={() => setMenuOpen(false)}><T>My Orders</T></Link>
              <button
                type="button"
                onClick={() => { setMenuOpen(false); signOut() }}
                style={{ textAlign: 'left', border: 0, background: 'none', cursor: 'pointer', fontFamily: 'var(--font-body)' }}
              >
                <T>Sign Out</T>
              </button>
            </>
          ) : (
            <Link href="/login" onClick={() => setMenuOpen(false)}><T>Sign in / Register</T></Link>
          )}
        </div>
      </div>

      {searchOpen && (
        <>
          <div className="osr-search-scrim" onClick={() => setSearchOpen(false)} />
          <div ref={searchRef} className="osr-search-panel" role="search" aria-label={t('Product search')}>
            <div className="osr-search-inner">
              <div className="osr-search-input-wrap">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--osr-muted)" strokeWidth="1.4" style={{ flexShrink: 0 }}>
                  <circle cx="11" cy="11" r="8" />
                  <line x1="21" y1="21" x2="16.65" y2="16.65" />
                </svg>
                <input
                  ref={searchInputRef}
                  type="search"
                  aria-label={t('Search products')}
                  maxLength={100}
                  value={searchQuery}
                  onChange={event => setSearchQuery(event.target.value)}
                  placeholder={t("Search products…")}
                  className="osr-search-input"
                />
                <button
                  type="button"
                  aria-label={t('Close search')}
                  onClick={() => setSearchOpen(false)}
                  style={{ background: 'none', border: 'none', color: 'var(--osr-muted)', fontSize: 18, cursor: 'pointer', padding: 4, minWidth: 44, minHeight: 44, lineHeight: 1 }}
                >
                  ✕
                </button>
              </div>
              <div className="osr-search-results" aria-live="polite" aria-busy={searching}>
                {searching && <p style={{ padding: '20px 0', fontSize: 12, color: 'var(--osr-muted)', textAlign: 'center' }}><T>Searching…</T></p>}
                {searchError && (
                  <div role="alert" style={{ padding: '16px 0', fontSize: 13, color: 'var(--osr-ink)' }}>
                    <p><T>{searchError}</T></p>
                    <button type="button" className="osr-textlink" style={{ border: 0, background: 'none', padding: 0 }} onClick={() => setSearchRetry(value => value + 1)}>
                      <T>Retry search</T>
                    </button>
                  </div>
                )}
                {!searching && !searchError && searchPartial && searchResults.length > 0 && (
                  <p style={{ padding: '8px 0 12px', fontSize: 12, color: 'var(--osr-muted)', textAlign: 'center' }}>
                    <T>Some results could not be loaded.</T>{' '}
                    <button type="button" className="osr-textlink" style={{ border: 0, background: 'none', padding: 0 }} onClick={() => setSearchRetry(value => value + 1)}>
                      <T>Retry</T>
                    </button>
                  </p>
                )}
                {!searching && !searchError && searchQuery.trim().length >= 2 && searchResults.length === 0 && (
                  <p style={{ padding: '20px 0', fontSize: 13, color: 'var(--osr-muted)', textAlign: 'center' }}>
                    {t('No products found for "{query}"', { query: searchQuery })}
                  </p>
                )}
                {searchResults.map(product => {
                  const image = Array.isArray(product.images) ? product.images[0] : null
                  return (
                    <Link
                      key={product.id}
                      href={`/collections/${product.collection}/${product.slug}`}
                      className="osr-search-result"
                      prefetch={false}
                      onNavigate={() => setSearchOpen(false)}
                      onKeyDown={event => {
                        if (event.key === ' ') event.preventDefault()
                      }}
                      onKeyUp={event => {
                        if (event.key === ' ') event.currentTarget.click()
                      }}
                    >
                      <div className="osr-search-result-img">
                        {image ? <Image src={image} alt="" fill sizes="48px" style={{ objectFit: 'cover' }} /> : null}
                      </div>
                      <div>
                        <p style={{ fontSize: 13, color: 'var(--osr-ink)', marginBottom: 3, textAlign: 'left' }}><ProductName id={product.id} name={product.name} /></p>
                        <p style={{ fontSize: 10, color: 'var(--osr-muted)', letterSpacing: '.08em', textTransform: 'uppercase', textAlign: 'left' }}>
                          {(product.collection || '').replace(/-/g, ' ')}
                        </p>
                      </div>
                    </Link>
                  )
                })}
              </div>
            </div>
          </div>
        </>
      )}
    </>
  )
}

function MobileGroup({ group, index, onNavigate }) {
  const { lang } = useLanguage()
  const [open, setOpen] = useState(false)
  const panelId = `osr-mobile-group-${index}`
  return (
    <div className={`osr-mobile-group ${open ? 'is-open' : ''}`}>
      <button
        type="button"
        className="osr-mobile-toggle"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen(value => !value)}
      >
        <span>
          <T>{group.label}</T>
          <small><T>{group.note}</T></small>
        </span>
        <span className="osr-mobile-plus" aria-hidden="true" />
      </button>
      <div className="osr-mobile-links" id={panelId} inert={!open} aria-hidden={!open}>
        <div>
          <ul>
            <li>
              <Link href={localPath(group.href,lang)} onClick={onNavigate}>
                <T>All</T> <T>{group.label}</T>
                <small><T>View the collection</T></small>
              </Link>
            </li>
            {group.links.map(link => (
              <li key={link.href}>
                <Link href={localPath(link.href,lang)} onClick={onNavigate}>
                  <T>{link.label}</T>
                  <small><T>{link.note}</T></small>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  )
}
