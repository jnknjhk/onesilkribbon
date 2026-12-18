'use client'
// 后台通用组件。所有后台页面都从这里取按钮、标签、表单、表格、弹窗和提示，
// 不再各页自己写一套——之前光按钮就有金/黑/深蓝/绿/红/描边六种样子。
import { createContext, forwardRef, Fragment, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useBodyScrollLock } from '../../lib/use-body-scroll-lock'
import { loopTabFocus } from '../../lib/loop-tab-focus'
import s from './admin.module.css'
import { Icon } from './icons'

export { Icon }
export const styles = s
export const cx = (...a) => a.filter(Boolean).join(' ')

// 同时打开多个弹窗时，只有最上面那个处理 Tab / Escape
const modalStack = []
// group 模式的 Field 把标签 id 传给内部 Segmented，读屏能读出这组按钮的名称
const FieldLabelCtx = createContext('')

// ── 按钮 ─────────────────────────────────────────────────────────────────────
// variant: primary（每个界面最多一个主操作）| secondary | danger | dangerGhost | ghost
export function Button({ variant = 'secondary', size, icon, loading, block, iconOnly, children, className, type = 'button', disabled, ...rest }) {
  return (
    <button
      type={type}
      className={cx(s.btn, s['btn_' + variant], size === 'sm' && s.btnSm, block && s.btnBlock, iconOnly && s.iconBtn, className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <span className={s.spinner} /> : icon && <Icon name={icon} size={size === 'sm' ? 15 : 16} />}
      {children != null && children !== false && <span>{children}</span>}
    </button>
  )
}

export function ButtonLink({ href, variant = 'secondary', size, icon, block, iconOnly, children, className, ...rest }) {
  return (
    <Link href={href} className={cx(s.btn, s['btn_' + variant], size === 'sm' && s.btnSm, block && s.btnBlock, iconOnly && s.iconBtn, className)} {...rest}>
      {icon && <Icon name={icon} size={size === 'sm' ? 15 : 16} />}
      {children != null && <span>{children}</span>}
    </Link>
  )
}

// ── 标签 ─────────────────────────────────────────────────────────────────────
// tone: neutral | success | warning | danger | info | brand
export function Badge({ tone = 'neutral', children, icon }) {
  return (
    <span className={cx(s.badge, s['tone_' + tone])}>
      {icon && <Icon name={icon} size={12} strokeWidth={2.2} />}
      {children}
    </span>
  )
}

// ── 页面头 ───────────────────────────────────────────────────────────────────
export function SaveBar({ error, dirty, saving, disabled = !dirty, cleanMessage = '没有未保存的修改', onSave, children = '保存' }) {
  return (
    <div className={s.saveBar}>
      <span className={s.saveBarMsg} role={error ? 'alert' : 'status'} aria-live={error ? 'assertive' : 'polite'} aria-atomic="true">
        {error ? <span className={s.textDanger} tabIndex={-1}>{error}</span> : dirty ? <><span className={s.dirtyDot} />有修改还没保存</> : cleanMessage}
      </span>
      <span style={{ flex: 1 }} />
      <Button variant="primary" icon="check" loading={saving} disabled={disabled} onClick={onSave}>{children}</Button>
    </div>
  )
}

export function PageHeader({ title, subtitle, back, actions }) {
  return (
    <div className={s.pageHeader}>
      <div style={{ minWidth: 0 }}>
        {back && (
          typeof back === 'string'
            ? <Link href={back} className={s.pageBack}><Icon name="arrowLeft" size={15} />返回</Link>
            : <button type="button" onClick={back.onClick} className={s.pageBack}><Icon name="arrowLeft" size={15} />{back.label || '返回'}</button>
        )}
        <h1 className={s.pageTitle}>{title}</h1>
        {subtitle && <div className={s.pageSub}>{subtitle}</div>}
      </div>
      {actions && <div className={s.pageActions}>{actions}</div>}
    </div>
  )
}

// ── 卡片 ─────────────────────────────────────────────────────────────────────
export function Card({ title, subtitle, actions, children, padded = true, className, style }) {
  return (
    <section className={cx(s.card, className)} style={style}>
      {(title || actions) && (
        <div className={s.cardHead}>
          <div style={{ minWidth: 0 }}>
            {title && <h2 className={s.cardTitle}>{title}</h2>}
            {subtitle && <div className={s.cardSub}>{subtitle}</div>}
          </div>
          {actions && <div className={s.pageActions}>{actions}</div>}
        </div>
      )}
      {padded ? <div className={s.cardBody}>{children}</div> : children}
    </section>
  )
}

function focusHorizontalOption(e, index, role) {
  if (e.isComposing || e.keyCode === 229) return
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
  e.preventDefault()
  const items = e.currentTarget.parentElement.querySelectorAll(`[role="${role}"]`)
  if (!items.length) return
  let next = index
  if (e.key === 'ArrowLeft') next = (index - 1 + items.length) % items.length
  if (e.key === 'ArrowRight') next = (index + 1) % items.length
  if (e.key === 'Home') next = 0
  if (e.key === 'End') next = items.length - 1
  items[next]?.focus()
  return next
}

// ── 页签 ─────────────────────────────────────────────────────────────────────
// tabs: [{ key, label, count?, href? }]。有 href 时渲染成链接（能在新标签页打开、能收藏）
// 页签内容用 <TabPanel idPrefix tabKey> 包起来时传入相同的 idPrefix，建立 tab ↔ tabpanel 关联。
// 不传 idPrefix 时两者共用同一个默认前缀（不再各自 useId 产生不同 id）；多个页签组请传 idPrefix。
// 只有当前激活页签带 aria-controls：后台页面只渲染当前激活的 TabPanel，非激活页签指向不存在的面板
// 会留下悬空的 aria-controls 引用。
const TabsPrefixCtx = createContext(null)
export const DEFAULT_TABS_PREFIX = 'tabs'
export function tabsPrefixFor(idPrefix, contextPrefix) {
  return idPrefix || contextPrefix || DEFAULT_TABS_PREFIX
}
export function tabsTabAria(prefix, tabKey, active) {
  return {
    id: `${prefix}-tab-${tabKey}`,
    role: 'tab',
    'aria-selected': active,
    ...(active ? { 'aria-controls': `${prefix}-panel-${tabKey}` } : {}),
    tabIndex: active ? 0 : -1,
  }
}
export function tabsPanelAria(prefix, tabKey) {
  return {
    role: 'tabpanel',
    id: `${prefix}-panel-${tabKey}`,
    'aria-labelledby': `${prefix}-tab-${tabKey}`,
  }
}

export function Tabs({ tabs, value, onChange, label, idPrefix }) {
  const contextPrefix = useContext(TabsPrefixCtx)
  const prefix = tabsPrefixFor(idPrefix, contextPrefix)
  return (
    <div className={s.tabs} role="tablist" aria-orientation="horizontal" aria-label={label}>
      {tabs.map((t, i) => {
        const active = t.key === value
        const inner = (
          <>
            {t.label}
            {t.count != null && <span className={cx(s.tabCount, s.num)}>{t.count}</span>}
          </>
        )
        const common = {
          ...tabsTabAria(prefix, t.key, active),
          className: cx(s.tab, active && s.tabActive),
          onKeyDown: e => {
            const nextTab = tabs[focusHorizontalOption(e, i, 'tab')]
            if (nextTab && !nextTab.href) onChange?.(nextTab.key)
          },
        }
        return t.href
          ? <Link key={t.key} href={t.href} {...common}>{inner}</Link>
          : <button key={t.key} type="button" {...common} onClick={() => onChange?.(t.key)}>{inner}</button>
      })}
    </div>
  )
}

export function TabPanel({ tabKey, idPrefix, children, ...rest }) {
  const contextPrefix = useContext(TabsPrefixCtx)
  const prefix = tabsPrefixFor(idPrefix, contextPrefix)
  return (
    <div {...tabsPanelAria(prefix, tabKey)} tabIndex={0} {...rest}>
      {children}
    </div>
  )
}

// ── 表单 ─────────────────────────────────────────────────────────────────────
// group=true 时外层用 div 而不是 label：label 包着一组按钮（比如上架/下架）时，
// 点标签文字会触发第一个按钮，悄悄把状态改掉
export function Field({ label, required, hint, error, children, style, group }) {
  const Tag = group ? 'div' : 'label'
  const labelId = useId()
  return (
    <Tag className={s.field} style={style}>
      {label && <span id={labelId} className={s.fieldLabel}>{label}{required && <span className={s.fieldReq}>*</span>}</span>}
      <FieldLabelCtx.Provider value={group ? labelId : ''}>{children}</FieldLabelCtx.Provider>
      {error ? <div className={s.fieldError}>{error}</div> : hint && <div className={s.fieldHint}>{hint}</div>}
    </Tag>
  )
}

export const Input = forwardRef(function Input({ size, className, ...rest }, ref) {
  return <input ref={ref} className={cx(s.input, size === 'sm' && s.inputSm, className)} {...rest} />
})

export function Select({ options, size, className, children, ...rest }) {
  return (
    <select className={cx(s.select, size === 'sm' && s.inputSm, className)} {...rest}>
      {options ? options.map(o => <option key={o.value} value={o.value}>{o.label}</option>) : children}
    </select>
  )
}

export function Textarea({ className, ...rest }) {
  return <textarea className={cx(s.textarea, className)} {...rest} />
}

export function SearchInput({ value, onChange, placeholder = '搜索…', style, minLength = 0, minLengthHint }) {
  const hintId = useId()
  const textLength = String(value ?? '').trim().length
  const belowMin = minLength > 1 && textLength > 0 && textLength < minLength
  const hint = belowMin ? (minLengthHint || `至少输入 ${minLength} 个字符`) : ''
  return (
    <div style={style}>
      <div className={s.searchWrap}>
        <Icon name="search" size={16} />
        <input className={s.input} value={value} onChange={e => onChange(e.target.value)}
          placeholder={placeholder} aria-label={placeholder} type="search"
          data-min-length={minLength || undefined}
          aria-invalid={belowMin || undefined}
          aria-describedby={belowMin ? hintId : undefined} />
      </div>
      {belowMin && <div id={hintId} role="status" className={s.fieldHint}>{hint}</div>}
    </div>
  )
}

// 二选一 / 多选一的分段按钮（状态、开关）
export function Segmented({ options, value, onChange, label, labelledBy }) {
  const fieldLabelId = useContext(FieldLabelCtx)
  return (
    <div className={s.segmented} role="radiogroup" aria-orientation="horizontal"
      aria-label={label || undefined}
      aria-labelledby={!label ? (labelledBy || fieldLabelId || undefined) : undefined}>
      {options.map((o, i) => (
        <button key={String(o.value)} type="button" role="radio" aria-checked={o.value === value}
          tabIndex={o.value === value ? 0 : -1}
          className={cx(s.segBtn, o.value === value && s.segBtnActive)}
          onKeyDown={e => {
            const next = focusHorizontalOption(e, i, 'radio')
            if (next !== undefined) onChange?.(options[next].value)
          }}
          onClick={() => onChange?.(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Checkbox({ checked, onChange, children, disabled }) {
  return (
    <label className={s.check} style={disabled ? { opacity: .5, cursor: 'default' } : undefined}>
      <input type="checkbox" checked={!!checked} disabled={disabled} onChange={e => onChange(e.target.checked)} />
      {children}
    </label>
  )
}

// ── 提示条 ───────────────────────────────────────────────────────────────────
export function Notice({ tone = 'info', children, style }) {
  const icon = tone === 'danger' || tone === 'warning' ? 'alert' : 'info'
  return (
    <div role={tone === 'danger' || tone === 'warning' ? 'alert' : undefined}
      className={cx(s.notice, s['tone_' + tone])} style={style}>
      <Icon name={icon} size={16} />
      <div>{children}</div>
    </div>
  )
}

// ── 弹窗 ─────────────────────────────────────────────────────────────────────
export function Modal({ open, title, onClose, children, footer, drawer = false, width = 480 }) {
  const modalRef = useRef(null)
  const titleId = useId()
  const onCloseRef = useRef(onClose)
  useEffect(() => { onCloseRef.current = onClose }, [onClose])
  useBodyScrollLock(open)

  useEffect(() => {
    if (!open) return
    const modal = modalRef.current
    if (!modal) return
    const previous = document.activeElement
    modalStack.push(modal)
    const focusable = () => [...modal.querySelectorAll(
      'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )].filter(el => el.offsetParent !== null)
    const preferred = [...modal.querySelectorAll('[data-autofocus], input:not([type="hidden"]):not([disabled]), textarea:not([disabled]), select:not([disabled])')]
      .find(el => el.offsetParent !== null)
    ;(preferred || focusable()[0] || modal).focus()
    const onKey = e => {
      if (e.isComposing || e.keyCode === 229) return
      if (modalStack[modalStack.length - 1] !== modal) return
      if (e.key === 'Escape') {
        if (onCloseRef.current) { e.preventDefault(); onCloseRef.current() }
        return
      }
      if (e.key !== 'Tab') return
      const items = focusable()
      if (!items.length) { e.preventDefault(); modal.focus(); return }
      loopTabFocus(e, items, document.activeElement, active => active !== modal && modal.contains(active))
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      const index = modalStack.lastIndexOf(modal)
      if (index !== -1) modalStack.splice(index, 1)
      if (previous instanceof HTMLElement && document.contains(previous)) previous.focus()
    }
  }, [open])

  if (!open) return null
  return (
    <div className={cx(s.modalBack, drawer && s.drawerBack)} onMouseDown={e => { if (e.target === e.currentTarget) onCloseRef.current?.() }}>
      <div ref={modalRef} className={s.modal} style={{ maxWidth: width }} role="dialog" aria-modal="true"
        aria-labelledby={title ? titleId : undefined} tabIndex={-1}>
        <div className={s.modalHead}>
          <h3 id={titleId} className={s.modalTitle}>{title}</h3>
          <Button variant="ghost" size="sm" iconOnly icon="x" onClick={onClose} disabled={!onClose} aria-label="关闭" />
        </div>
        <div className={s.modalBody}>{children}</div>
        {footer && <div className={s.modalFoot}>{footer}</div>}
      </div>
    </div>
  )
}

// 二次确认。danger=true 时确认按钮是红色——所有删除/不可恢复的操作都必须经过它
export function ConfirmDialog({ open, title, message, danger, confirmLabel = '确认', cancelLabel = '取消', loading, onConfirm, onCancel, children }) {
  return (
    <Modal open={open} title={title} onClose={loading ? undefined : onCancel} width={420}
      footer={<>
        <Button onClick={onCancel} disabled={loading}>{cancelLabel}</Button>
        <Button variant={danger ? 'danger' : 'primary'} onClick={onConfirm} loading={loading}>{confirmLabel}</Button>
      </>}>
      {message && <p style={{ margin: 0, color: 'var(--text-2)', lineHeight: 1.7 }}>{message}</p>}
      {children}
    </Modal>
  )
}

// ── 空状态 / 加载 ────────────────────────────────────────────────────────────
export function EmptyState({ icon = 'inbox', title, text, action }) {
  return (
    <div className={s.empty}>
      <Icon name={icon} size={32} strokeWidth={1.4} />
      {title && <div className={s.emptyTitle}>{title}</div>}
      {text && <div className={s.emptyText}>{text}</div>}
      {action && <div style={{ marginTop: 16 }}>{action}</div>}
    </div>
  )
}

export function SkeletonRows({ rows = 5 }) {
  return (
    <div style={{ padding: 18 }}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className={s.skeleton} style={{ width: `${90 - (i % 3) * 15}%`, marginBottom: 14 }} />
      ))}
    </div>
  )
}

// ── 表格 ─────────────────────────────────────────────────────────────────────
// columns: [{ key, header, render(row), align, width, primary, hideMobile }]
// primary 列在手机上作为卡片标题单独一行；其它列显示成"标签：值"。
export function DataTable({ columns, rows, rowKey = 'id', onRowClick, rowClassName, empty, loading, isExpanded, renderExpanded }) {
  if (loading) return <SkeletonRows />
  if (!rows || rows.length === 0) return empty || <EmptyState title="没有数据" />
  return (
    <div className={s.tableWrap}>
      <table className={s.table}>
        <thead>
          <tr>{columns.map(c => <th key={c.key} scope="col" className={c.align === 'right' ? s.alignRight : undefined} style={c.width ? { width: c.width } : undefined}>{c.header}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((row, i) => {
            const key = typeof rowKey === 'function' ? rowKey(row) : row[rowKey] ?? i
            const expanded = !!isExpanded?.(row)
            return <Fragment key={key}>
              <tr
                className={cx(onRowClick && s.rowClick, rowClassName?.(row))}
                tabIndex={onRowClick ? 0 : undefined}
                onClick={onRowClick ? e => { if (!e.target.closest('button,a,input,select,label,textarea')) onRowClick(row) } : undefined}
                onKeyDown={onRowClick ? e => {
                  if (e.target !== e.currentTarget) return
                  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onRowClick(row) }
                } : undefined}>
                {columns.map(c => (
                  <td key={c.key}
                    data-label={c.primary ? undefined : (typeof c.header === 'string' ? c.header : undefined)}
                    className={cx(c.align === 'right' && s.alignRight, c.primary && s.cellPrimary, c.hideMobile && s.hideMobile)}>
                    {c.render ? c.render(row) : row[c.key]}
                  </td>
                ))}
              </tr>
              {expanded && renderExpanded && <tr className={s.expandedRow} data-expanded="true">
                <td colSpan={columns.length}>{renderExpanded(row)}</td>
              </tr>}
            </Fragment>
          })}
        </tbody>
      </table>
    </div>
  )
}

export function Pager({ page, totalPages, total, onChange, unit = '条' }) {
  if (!totalPages || totalPages <= 1) {
    return total != null ? <div className={s.pager}><span>共 {total} {unit}</span><span /></div> : null
  }
  return (
    <div className={s.pager}>
      <span>共 {total} {unit} · 第 {page} / {totalPages} 页</span>
      <div style={{ display: 'flex', gap: 6 }}>
        <Button size="sm" icon="chevronLeft" disabled={page <= 1} onClick={() => onChange(page - 1)}>上一页</Button>
        <Button size="sm" disabled={page >= totalPages} onClick={() => onChange(page + 1)}>下一页<Icon name="chevronRight" size={15} /></Button>
      </div>
    </div>
  )
}

// ── 统计 ─────────────────────────────────────────────────────────────────────
export function Stat({ label, value, sub }) {
  return (
    <div className={cx(s.card, s.stat)}>
      <div className={s.statLabel}>{label}</div>
      <div className={cx(s.statValue, s.num)}>{value}</div>
      {sub && <div className={s.statSub}>{sub}</div>}
    </div>
  )
}

// ── 轻提示（顶部居中，几秒后自动消失） ──────────────────────────────────────
const ToastCtx = createContext(null)

export function ToastProvider({ children }) {
  const [items, setItems] = useState([])
  const idRef = useRef(0)
  const timersRef = useRef(new Set())
  useEffect(() => {
    const timers = timersRef.current
    return () => {
      for (const timer of timers) clearTimeout(timer)
      timers.clear()
    }
  }, [])
  const push = useCallback((text, kind) => {
    const id = ++idRef.current
    setItems(list => [...list, { id, text, kind }])
    const timer = setTimeout(() => {
      timersRef.current?.delete(timer)
      setItems(list => list.filter(t => t.id !== id))
    }, kind === 'error' ? 6000 : 3000)
    timersRef.current?.add(timer)
  }, [])
  const api = useMemo(() => ({
    success: text => push(text, 'success'),
    error: text => push(text, 'error'),
  }), [push])
  return (
    <ToastCtx.Provider value={api}>
      {children}
      <div className={s.toastHost}>
        {items.map(t => (
          <div key={t.id} role={t.kind === 'error' ? 'alert' : 'status'}
            className={cx(s.toast, t.kind === 'error' && s.toastError)}>
            <Icon name={t.kind === 'error' ? 'alert' : 'check'} size={16} />
            <span>{t.text}</span>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  )
}

export function useToast() {
  return useContext(ToastCtx) || { success: () => {}, error: () => {} }
}

// 编辑页离开前提醒"有没保存的修改"：刷新/关闭标签页由浏览器提示；
// 点后台里的任何站内链接（侧边栏、返回）或浏览器前进/后退先问一句，取消就留在原页。
// 同一页面可能有多个表单同时未保存（例如订单备注 + 利润试算），用模块级集合共用一套监听，只弹一次确认。
const UNSAVED_MESSAGE = '有修改还没保存，确定离开吗？'
const unsavedSources = new Set()
let unsavedGuard = null

export function hasUnsavedChanges() {
  return unsavedSources.size > 0
}

// 不走 <a> 的站内跳转（退出登录、代码里的 router.push）先调用它；返回 true 表示可以离开。
export function confirmLeaveUnsaved() {
  if (!unsavedSources.size) return true
  return window.confirm(UNSAVED_MESSAGE)
}

// 只有真正离开当前页面的站内链接才需要确认；mailto:/tel:、下载、新标签页和同页链接都直接放过。
export function shouldConfirmLinkClick(a, e, loc = window.location) {
  if (!a || a.target === '_blank' || a.hasAttribute?.('download') || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return false
  const href = a.getAttribute?.('href')
  if (!href || href.startsWith('#')) return false
  let url
  try { url = new URL(a.href || href, loc.href) } catch { return false }
  if (!/^https?:$/.test(url.protocol) || url.origin !== loc.origin) return false
  if (url.pathname === loc.pathname && url.search === loc.search) return false
  return true
}

function syncUnsavedGuard() {
  if (!unsavedSources.size) {
    if (typeof window !== 'undefined') delete window.__osrAdminHasUnsaved
    unsavedGuard?.()
    return
  }
  if (typeof window !== 'undefined') window.__osrAdminHasUnsaved = hasUnsavedChanges
  if (unsavedGuard) return
  let currentHref = window.location.href
  let currentState = window.history.state
  const track = () => {
    currentHref = window.location.href
    currentState = window.history.state
  }
  const onUnload = e => { e.preventDefault(); e.returnValue = '' }
  // 捕获阶段挂在 window 上，比 Next App Router 的 popstate 监听（冒泡阶段）先执行
  const onPopState = e => {
    const here = new URL(currentHref)
    const there = new URL(window.location.href)
    // 只改了 hash（例如「跳到主要内容」）不算离开当前页面
    if (there.pathname === here.pathname && there.search === here.search && there.hash !== here.hash) {
      currentHref = window.location.href
      return
    }
    if (window.confirm(UNSAVED_MESSAGE)) { track(); return }
    // 取消：在 Next 处理这次历史导航之前拦下，并把地址恢复到当前页面
    e.stopImmediatePropagation()
    window.history.pushState(currentState, '', currentHref)
  }
  // 捕获阶段挂在 document 上，比 Next 的 <Link> 先拿到点击；取消时连同默认跳转一起拦下
  const onClick = e => {
    const a = e.target?.closest?.('a[href]')
    if (!shouldConfirmLinkClick(a, e, window.location)) return
    if (!window.confirm(UNSAVED_MESSAGE)) { e.preventDefault(); e.stopPropagation() }
  }
  // Next 的 router.push / replace 通过 history.pushState/replaceState 改地址；跟踪当前地址与历史 state，
  // 取消后退时才能把用户留在最新的页面（例如同页切换了筛选条件）
  const originalPush = window.history.pushState
  const originalReplace = window.history.replaceState
  window.history.pushState = function (...args) {
    const result = originalPush.apply(this, args)
    track()
    return result
  }
  window.history.replaceState = function (...args) {
    const result = originalReplace.apply(this, args)
    track()
    return result
  }
  window.addEventListener('beforeunload', onUnload)
  window.addEventListener('popstate', onPopState, true)
  document.addEventListener('click', onClick, true)
  unsavedGuard = () => {
    window.history.pushState = originalPush
    window.history.replaceState = originalReplace
    window.removeEventListener('beforeunload', onUnload)
    window.removeEventListener('popstate', onPopState, true)
    document.removeEventListener('click', onClick, true)
    unsavedGuard = null
  }
}

export function useUnsavedWarning(dirty) {
  const sourceId = useId()
  useEffect(() => {
    if (!dirty) return
    unsavedSources.add(sourceId)
    syncUnsavedGuard()
    return () => {
      unsavedSources.delete(sourceId)
      syncUnsavedGuard()
    }
  }, [dirty, sourceId])
}
