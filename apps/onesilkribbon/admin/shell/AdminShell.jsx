'use client'
// 后台外框：左侧 7 个入口（按你每天做的事分，而不是按数据库表分）、顶栏、手机端抽屉菜单、轻提示。
import { Suspense, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { createSupabaseBrowserClient } from '@osr/core/lib/supabase-browser'
import { useBodyScrollLock } from '../../lib/use-body-scroll-lock'
import { AdminConfigProvider } from '../config'
import { Icon, ToastProvider, Button, cx, styles as s } from '../ui'
import { AdminCountsProvider, useAdminCounts, clearAdminCountsCache } from './AdminCounts'

export const NAV = [
  { href: '/admin',           label: '工作台', icon: 'home', exact: true },
  { href: '/admin/orders',    label: '订单',   icon: 'package', badge: 'toShip' },
  { href: '/admin/products',  label: '商品',   icon: 'tag' },
  { href: '/admin/customers', label: '客户',   icon: 'users' },
  { href: '/admin/content',   label: '内容',   icon: 'file' },
  { href: '/admin/marketing', label: '营销',   icon: 'megaphone' },
  { href: '/admin/settings',  label: '设置',   icon: 'settings' },
]

function isActive(item, pathname) {
  return item.exact ? pathname === item.href : pathname === item.href || pathname.startsWith(item.href + '/')
}

export default function AdminShell({ config, children }) {
  return (
    <AdminConfigProvider config={config}>
      <ToastProvider>
        <AdminCountsProvider>
          <ShellBody config={config}>{children}</ShellBody>
        </AdminCountsProvider>
      </ToastProvider>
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
      const first = items[0]
      const last = items[items.length - 1]
      const active = document.activeElement
      if (!nav?.contains(active)) {
        e.preventDefault()
        ;(e.shiftKey ? last : first).focus()
      } else if (e.shiftKey && active === first) {
        e.preventDefault(); last.focus()
      } else if (!e.shiftKey && active === last) {
        e.preventDefault(); first.focus()
      }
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

  const current = NAV.find(n => isActive(n, pathname))

  return (
    <div className={s.root}>
      <style dangerouslySetInnerHTML={{ __html: 'html:has(#admin-main){scroll-padding-bottom:120px}' }} />
      <a href="#admin-main" className={s.skipLink}>跳到主要内容</a>
      {navOpen && <div className={s.overlay} onClick={() => setNavOpen(false)} aria-hidden="true" />}
      <aside id="admin-nav" aria-label="后台导航" ref={navRef} tabIndex={-1} className={cx(s.sidebar, navOpen && s.sidebarOpen)}>
        <div className={s.brand}>
          <div className={s.brandName}>{config.brand}</div>
          <div className={s.brandSub}>店铺后台</div>
        </div>
        <nav className={s.nav}>
          {NAV.map(item => {
            const active = isActive(item, pathname)
            const count = item.badge === 'toShip' ? toShip : null
            return (
              <Link key={item.href} href={item.href} className={cx(s.navItem, active && s.navItemActive)} aria-current={active ? 'page' : undefined}>
                <Icon name={item.icon} size={18} />
                {item.label}
                {count > 0 && <span className={cx(s.navBadge, s.num)} title={`${count} 单待发货`}>{count}</span>}
              </Link>
            )
          })}
        </nav>
        <div className={s.sidebarFoot}>
          <a href={config.siteUrl} target="_blank" rel="noopener noreferrer" className={s.navItem}>
            <Icon name="external" size={18} />查看网站
          </a>
          <button type="button" onClick={signOut} className={s.navItem} style={{ width: '100%', border: 0, background: 'none', cursor: 'pointer' }}>
            <Icon name="logout" size={18} />退出登录
          </button>
        </div>
      </aside>

      <div className={s.main}>
        <header className={s.topbar}>
          <Button ref={menuBtnRef} variant="ghost" iconOnly icon="menu" className={s.menuBtn} onClick={() => setNavOpen(true)}
            aria-label="打开菜单" aria-expanded={navOpen} aria-controls="admin-nav" />
          <span className={s.topbarTitle}>{current?.label || '后台'}</span>
        </header>
        <main id="admin-main" tabIndex={-1} className={s.content}>
          {/* 用了 useSearchParams 的页面必须包在 Suspense 里，否则 Next 构建时会报错 */}
          <Suspense fallback={null}>{children}</Suspense>
        </main>
      </div>
    </div>
  )
}
