'use client'
// 后台外框：左侧入口（按你每天做的事分，而不是按数据库表分）、顶栏、手机端抽屉菜单、轻提示。
import { Suspense, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { createSupabaseBrowserClient } from '@osr/core/lib/supabase-browser'
import { useBodyScrollLock } from '../../lib/use-body-scroll-lock'
import { loopTabFocus } from '../../lib/loop-tab-focus'
import { AdminConfigProvider } from '../config'
import { Icon, ToastProvider, Button, cx, styles as s } from '../ui'
import { AdminCountsProvider, useAdminCounts, clearAdminCountsCache } from './AdminCounts'

import { groups, entries, Tools } from './Tools'

function usePreferences() {
  const [prefs, set] = useState({})
  const key = 'osr.admin.nav.v1'
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(key))
      if (saved && typeof saved === 'object') set(saved)
    } catch {}
  }, [])
  function toggle(id) {
    const next = { ...prefs, [id]: !prefs[id] }
    set(next)
    try { localStorage.setItem(key, JSON.stringify(next)) } catch {}
  }
  return [prefs, toggle]
}

export default function AdminShell({ config, children }) {
  return (
    <AdminConfigProvider config={config}>
        <AdminCountsProvider>
          <Suspense fallback={null}><ShellBody config={config}>{children}</ShellBody></Suspense>
        </AdminCountsProvider>
    </AdminConfigProvider>
  )
}

function ShellBody({ config, children }) {
  const pathname = usePathname() || '/admin'
  const router = useRouter()
  const { counts } = useAdminCounts()
  const [navOpen, setNavOpen] = useState(false)
  const menuBtnRef = useRef(null)
  const navRef = useRef(null)
  const pathnameRef = useRef(pathname)
  const toShip = counts?.to_ship ?? null

  useBodyScrollLock(navOpen)

  useEffect(() => { pathnameRef.current = pathname }, [pathname])
  useEffect(() => { setNavOpen(false) }, [pathname])
  // 手机菜单：打开时把焦点送进菜单，Tab 在菜单内循环；关闭后回到菜单按钮。
  // 如果是点菜单里的链接跳转导致的关闭，就不抢焦点，交给新页面。
  useEffect(() => {
    if (!navOpen) return
    const openedPath = pathnameRef.current
    const menuBtn = menuBtnRef.current
    const nav = navRef.current
    const focusables = () => [...(nav?.querySelectorAll('a[href], button:not([disabled])') || [])]
      .filter(el => el.offsetParent !== null)
    ;(focusables()[0] || nav)?.focus()
    const onKey = e => {
      if (e.key === 'Escape') { setNavOpen(false); return }
      if (e.key !== 'Tab') return
      const items = focusables()
      if (!items.length) { e.preventDefault(); nav?.focus(); return }
      loopTabFocus(e, items, document.activeElement, active => nav?.contains(active))
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      if (pathnameRef.current === openedPath && menuBtn) menuBtn.focus()
    }
  }, [navOpen])

  async function signOut() {
    clearAdminCountsCache()
    await createSupabaseBrowserClient().auth.signOut()
    router.push('/admin-login')
  }

  const params = useSearchParams()
  const [prefs, toggle] = usePreferences()
  const path = pathname === '/admin/products' && params.get('view') === 'stock' ? pathname + '?view=stock' : pathname
  const current = entries.find(([, href]) => path === href || (href !== '/admin' && path.startsWith(href + '/')))
  const pinned = entries.filter(([, href]) => prefs[href])
  useEffect(() => {
    const screen = matchMedia('(min-width: 901px)')
    const close = () => { if (screen.matches) setNavOpen(false) }
    screen.addEventListener('change', close)
    return () => screen.removeEventListener('change', close)
  }, [])
  function item([label, href, icon]) {
    const active = current?.[1] === href
    const favorite = !!prefs[href]
    return <div key={href} className={cx(s.navRow, active && s.navItemActive)}>
      <Link href={href} title={label} aria-label={label} className={s.navItem} aria-current={active ? 'page' : undefined} onClick={() => setNavOpen(false)}>
        <Icon name={icon} size={18}/><span>{label}</span>
        {label === '订单' && toShip > 0 && <span className={s.navBadge}>{toShip}</span>}
      </Link>
      <button className={s.pin} aria-label={(favorite ? '取消收藏' : '收藏') + label} aria-pressed={favorite} onClick={() => toggle(href)}><Icon name="star" size={15}/></button>
    </div>
  }

  return (
    <div className={cx(s.root, prefs.compact && s.compact)}>
      <ToastProvider>
      <style dangerouslySetInnerHTML={{ __html: 'html:has(#admin-main){scroll-padding-bottom:120px}' }} />
      <a href="#admin-main" className={s.skipLink}>跳到主要内容</a>
      {navOpen && <div className={s.overlay} onClick={() => setNavOpen(false)} aria-hidden="true" />}
      <aside id="admin-nav" aria-label="后台导航" ref={navRef} tabIndex={-1} className={cx(s.sidebar, navOpen && s.sidebarOpen)}>
        <div className={s.brand}>
          <span className={s.seal}>O</span>
          <div><div className={s.brandName}>{config.brand}</div><div className={s.brandSub}>店铺后台</div></div>
          <Button variant="ghost" iconOnly icon="x" className={s.menuBtn} aria-label="关闭菜单" onClick={() => setNavOpen(false)}/>
        </div>
        <nav className={s.nav}>
          {[[ '我的收藏', pinned ], ...groups].map(([title, items]) => items.length > 0 && (
            <section key={title}>
              <button className={s.groupTitle} aria-expanded={!prefs[title]} onClick={() => toggle(title)}>
                {title}<Icon name="chevronRight" size={13}/>
              </button>
              {items.map(entry => <div key={entry[1]} className={cx(prefs[title] && s.folded, title === '我的收藏' && s.duplicate)}>{item(entry)}</div>)}
            </section>
          ))}
        </nav>
        <div className={s.sidebarFoot}>
          <a title="查看网站" aria-label="查看网站" href={config.siteUrl} target="_blank" rel="noopener noreferrer" className={s.navItem}>
            <Icon name="external" size={18} /><span>查看网站</span>
          </a>
          <button type="button" title="退出登录" aria-label="退出登录" onClick={signOut} className={s.navItem} style={{ width: '100%', border: 0, background: 'none', cursor: 'pointer' }}>
            <Icon name="logout" size={18} /><span>退出登录</span>
          </button>
        </div>
      </aside>

      <div className={s.main}>
        <Tools navOpen={navOpen} pending={toShip > 0}>
          <Button ref={menuBtnRef} variant="ghost" iconOnly icon="menu" className={s.menuBtn} onClick={() => setNavOpen(true)}
            aria-label="打开菜单" aria-expanded={navOpen} aria-controls="admin-nav" />
          <Button variant="ghost" iconOnly icon="panel" className={s.foldBtn} aria-label={prefs.compact ? '展开导航' : '收起导航'} onClick={() => toggle('compact')}/>
          <span className={s.topbarTitle}>{current?.[0] || '后台'}</span>
        </Tools>
        <main id="admin-main" tabIndex={-1} className={s.content}>
          {/* 用了 useSearchParams 的页面必须包在 Suspense 里，否则 Next 构建时会报错 */}
          <Suspense fallback={null}>{children}</Suspense>
        </main>
      </div>
      </ToastProvider>
    </div>
  )
}
