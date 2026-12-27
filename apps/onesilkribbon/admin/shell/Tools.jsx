'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useState } from 'react'
import { useListRequest } from '../lib/use-list-request'
import { Icon, Modal, Button, Notice, styles as s } from '../ui'

export const groups = [
  ['日常运营', [
    ['工作台', '/admin', 'home'], ['订单', '/admin/orders', 'package'],
    ['异常核对', '/admin/orders/review', 'alert'],
    ['商品', '/admin/products', 'tag'],
    ['客户', '/admin/customers', 'users'],
  ]],
  ['跨境经营', [
    ['成本与利润', '/admin/profit', 'trend'],
    ['全球市场', '/admin/markets', 'globe'], ['翻译管理', '/admin/translations', 'languages'],
  ]],
  ['内容与设置', [
    ['内容', '/admin/content', 'file'], ['商品评价', '/admin/reviews', 'star'], ['营销', '/admin/marketing', 'megaphone'],
    ['设置', '/admin/settings', 'settings'],
  ]],
]
export const entries = groups.flatMap(([, items]) => items)
const actions = [
  ['新建商品', '/admin/products/new', 'tag'], ['新建优惠码', '/admin/marketing?tab=coupons&create=1', 'ticket'],
  ['写文章', '/admin/content?tab=journal&post=new', 'file'], ['写邮件', '/admin/marketing?tab=email', 'mail'],
]
const queues = [
  ['待发货', '/admin/orders?tab=to_ship', 'truck', 'toShip'],
  ['支付争议与待处理退款', '/admin/orders/review?tab=payment', 'alert', 'paymentAlerts'],
  ['库存预警', '/admin/products?status=warning', 'layers', 'lowStock'],
  ['邮件发送失败', '/admin/marketing?tab=log&status=failed&days=7', 'mail', 'failedEmails'],
  ['订单核对', '/admin/orders/review', 'alert', 'needsReview'],
]
export function Tasks({ todo }) {
  const paymentHint = todo?.paymentAlerts
    ? [todo.openDisputes ? `未结案争议 ${todo.openDisputes}` : '', todo.pendingRefunds ? `待处理退款 ${todo.pendingRefunds}` : ''].filter(Boolean).join(' · ')
    : '争议与退款均已结清'
  const hints = [
    todo?.toShipOverdue ? todo.toShipOverdue + ' 单已超过两天' : '按等待时间排序',
    paymentHint,
    todo ? '在售规格库存 ≤ ' + todo.lowStockThreshold : '',
    '近 7 天',
    '已付款但没有商品明细',
  ]
  return queues.map(([label, href, icon, key], i) => (
    <Link key={href} href={href} className={s.task}>
      <span className={s.taskIcon} data-alert={!!todo?.[key]}><Icon name={todo?.[key] === 0 ? 'check' : icon} /></span>
      <span>{label}<small>{hints[i]}</small></span>
      <strong>{todo?.[key] ?? '—'}</strong><Icon name="chevronRight" size={15}/>
    </Link>
  ))
}

function Notifications() {
  const {data, error, loading, reload} = useListRequest('/api/admin/dashboard')
  return error ? <Notice tone="danger">{error} <Button onClick={reload}>重试</Button></Notice>
    : loading ? '正在读取待办…' : <Tasks todo={data.todo}/>
}

function Links({ items }) {
  return <div className={s.shortcuts}>{items.map(([label, href, icon]) =>
    <Link href={href} key={href}><Icon name={icon} size={17}/>{label}</Link>)}</div>
}
export function Shortcuts() { return <Links items={actions}/> }

function Matches({ type, title, query }) {
  const {data, error, loading, reload} = useListRequest('/api/admin/' + type + '?pageSize=4&tab=all&q=' + encodeURIComponent(query))
  const rows = data?.[type]?.slice(0, 3)
  return <section className={s.matches}>
    <strong>{title}</strong>
    {error ? <Button size="sm" onClick={reload}>加载失败，重试</Button> : loading ? '搜索中…' : !rows?.length ? '无匹配' :
      rows.map(row => {
        const [href, label, detail] = type === 'orders'
          ? ['/admin/orders/' + encodeURIComponent(row.order_number), row.order_number, row.shipping_name]
          : type === 'products' ? ['/admin/products/' + row.id, row.name, row.internal_name]
          : ['/admin/customers?email=' + encodeURIComponent(row.email), row.email, row.name]
        return <Link key={href} href={href}>{label} <small>{detail}</small></Link>
      })}
  </section>
}

function Finder() {
  const [value, change] = useState('')
  const [query, submit] = useState('')
  const term = value.trim()
  useEffect(() => {
    const timer = setTimeout(() => submit(term), 320)
    return () => clearTimeout(timer)
  }, [term])
  const items = [...entries, ...actions, ...queues, ['媒体库','/admin/content?tab=media','image']]
    .filter(([name, path]) => name.includes(term) || path.slice(7).includes(term.toLowerCase()))
  return <div className={s.stack}>
    <input className={s.input} type="search" aria-label="搜索后台" placeholder="搜索订单、商品、客户或功能" maxLength={100} value={value} onChange={e => change(e.target.value)}/>
    {items.length > 0 && <Links items={items}/>}
    {term && (term !== query ? '搜索中…' : <div aria-live="polite">
      <Matches title="订单" type="orders" query={query}/>
      <Matches title="商品" type="products" query={query}/>
      <Matches title="客户" type="customers" query={query}/>
    </div>)}
  </div>
}

export function Tools({ navOpen, pending, children }) {
  const [tool, open] = useState('')
  const pathname = usePathname()
  // 路由变化（浏览器后退/前进或页面内 router.push）时关闭弹窗，避免遮住新页面
  useEffect(() => { open('') }, [pathname])
  useEffect(() => {
    const handle = e => {
      if (navOpen || e.isComposing || !(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'k') return
      if (document.querySelector('[role="dialog"]')) return
      e.preventDefault()
      open('全局搜索')
    }
    window.addEventListener('keydown', handle)
    return () => window.removeEventListener('keydown', handle)
  }, [navOpen])
  return <>
    <header className={s.topbar}>
    {children}
    <button className={s.findBtn} aria-label="全局搜索" onClick={() => open('全局搜索')}>
      <Icon name="search"/><span>搜索订单、商品、客户</span><kbd>Ctrl K</kbd>
    </button>
    <Button variant="ghost" iconOnly icon="bell" className={pending ? s.dot : ''} aria-label="通知中心" title="通知中心" onClick={() => open('通知中心')}/>
    <Button variant="primary" iconOnly icon="plus" aria-label="快捷新建" title="快捷新建" onClick={() => open('快捷新建')}/>
    </header>
    <Modal open={!!tool} title={tool} onClose={() => open('')} width={560}>
      <div onClickCapture={e => { if (e.target.closest('a') && !e.defaultPrevented) open('') }}>
        {tool === '全局搜索' ? <Finder/> : tool === '通知中心' ? <Notifications/> : <Shortcuts/>}
      </div>
    </Modal>
  </>
}
