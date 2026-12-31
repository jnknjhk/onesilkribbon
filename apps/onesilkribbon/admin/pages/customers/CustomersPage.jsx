'use client'
// 客户：两个页签
//   · 客户   —— 全量联系人（下单、注册、订阅、联系表单留言按邮箱合并），默认按首次录入时间倒序，
//               支持按录入方式、站外流量渠道、录入日期和成交状态筛选
//   · 订阅者 —— 邮件订阅名单，可管理退订与导出 CSV
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ENTRY_SOURCES, TRAFFIC_CHANNELS, entrySourceMeta, trafficChannelLabel } from '@/lib/attribution'
import { useAdminConfig } from '../../config'
import { api } from '../../lib/api'
import { money, date, dateTime, ago, hasForeignSettlement, orderSettledMoney, csvField } from '../../lib/format'
import { ORDER_STATUS } from '../../lib/status'
import { EMAIL_KIND } from '../../lib/email-kinds'
import { useDebouncedQuery, useUrlState } from '../../lib/url-state'
import { useListRequest } from '../../lib/use-list-request'
import { useCustomerDetail } from '../../lib/use-customer-detail'
import {
  PageHeader, Card, Tabs, TabPanel, SearchInput, Select, Segmented, DataTable, Pager, Badge, Button, ButtonLink,
  Checkbox, ConfirmDialog, EmptyState, Notice, Stat, SkeletonRows, Modal, Field, Input, useToast, styles as s,
} from '../../ui'

const DEFAULTS = {
  tab: 'customers',
  q: '',
  type: 'all',
  entry: '',
  channel: '',
  from: '',
  to: '',
  sort: 'newest',
  source: '',
  status: '',
  page: '1',
  email: '',
}

function isoDateDaysAgo(days) {
  const d = new Date()
  d.setDate(d.getDate() - days)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function trafficSummary(c) {
  const label = trafficChannelLabel(c.trafficChannel)
  const extra = c.utmCampaign || (c.referrerHost && c.trafficChannel !== 'direct' ? c.referrerHost : '')
  if (!c.trafficChannel) return label
  return extra ? `${label} · ${extra}` : label
}

export default function CustomersPage() {
  const [get, set] = useUrlState(DEFAULTS)
  const email = get('email')
  if (email) return <CustomerDetail key={email} email={email} onBack={() => set({ email: '' })} />

  const tab = get('tab') === 'subscribers' ? 'subscribers' : 'customers'
  return (
    <div>
      <PageHeader title="客户" subtitle={tab === 'customers' ? '按首次录入时间、站内录入方式与站外流量来源统一追踪' : null} />
      <Tabs idPrefix="customers" value={tab} onChange={v => set({
        tab: v, q: '', page: 1, type: 'all', entry: '', channel: '', from: '', to: '', sort: 'newest', source: '', status: '',
      })}
        tabs={[{ key: 'customers', label: '客户' }, { key: 'subscribers', label: '订阅者' }]} />
      {tab === 'subscribers'
        ? <TabPanel idPrefix="customers" tabKey="subscribers"><SubscriberList get={get} set={set} /></TabPanel>
        : <TabPanel idPrefix="customers" tabKey="customers"><CustomerList get={get} set={set} /></TabPanel>}
    </div>
  )
}

// ── 客户列表 ──────────────────────────────────────────────────────────────────
function CustomerList({ get, set }) {
  const q = get('q')
  const [search, setSearch] = useDebouncedQuery(q, set)
  const type = get('type') || 'all'
  const entry = get('entry')
  const channel = get('channel')
  const fromDate = get('from')
  const toDate = get('to')
  const sort = get('sort') || 'newest'
  const page = parseInt(get('page'), 10) || 1

  const params = new URLSearchParams({ page: String(page), sort })
  if (q) params.set('q', q)
  if (type && type !== 'all') params.set('type', type)
  if (entry) params.set('entry', entry)
  if (channel) params.set('channel', channel)
  if (fromDate) params.set('from', fromDate)
  if (toDate) params.set('to', toDate)
  const { data, loading, error, reload } = useListRequest(`/api/admin/customers?${params.toString()}`, { keepDataOnReload: true })
  const customers = data?.customers || []
  const counts = data?.counts || {}
  const hasFilters = !!(q || (type && type !== 'all') || entry || channel || fromDate || toDate)

  const today = isoDateDaysAgo(0)
  const last7 = isoDateDaysAgo(6)
  const last30 = isoDateDaysAgo(29)
  const activeRange = !fromDate && !toDate
    ? 'all'
    : fromDate === today && toDate === today
      ? 'today'
      : fromDate === last7 && toDate === today
        ? '7d'
        : fromDate === last30 && toDate === today
          ? '30d'
          : 'custom'

  const resetFilters = () => set({ q: '', type: 'all', entry: '', channel: '', from: '', to: '', page: 1 })

  const segmentOptions = [
    { value: 'all', label: `全部 ${counts.all ?? '—'}` },
    ...(counts.paid !== undefined ? [{ value: 'paid', label: `已成交 ${counts.paid}` }] : []),
    ...(counts.lead !== undefined ? [{ value: 'lead', label: `未下单 ${counts.lead}` }] : []),
    { value: 'registered', label: `已注册 ${counts.registered ?? '—'}` },
  ]

  return (
    <>
      <div className={s.toolbar}>
        <SearchInput value={search} onChange={setSearch} placeholder="搜索邮箱、姓名、电话、订单号、城市或渠道" style={{ flex: 1, minWidth: 240 }} />
        <Select aria-label="排序方式" value={sort} onChange={e => set({ sort: e.target.value, page: 1 })} style={{ width: 135 }}>
          <option value="newest">最新录入</option>
          <option value="last_order">最近下单</option>
          <option value="spent">累计消费</option>
          <option value="orders">成交单数</option>
        </Select>
        <Button icon="refresh" onClick={reload} loading={loading && !!data} title="刷新客户列表">刷新</Button>
      </div>

      <div className={s.toolbar}>
        <Segmented value={type} onChange={v => set({ type: v, page: 1 })} options={segmentOptions} />
        <Select aria-label="录入方式" value={entry} onChange={e => set({ entry: e.target.value, page: 1 })} style={{ width: 145 }}>
          <option value="">全部录入方式</option>
          {ENTRY_SOURCES.map(x => <option key={x.value} value={x.value}>{x.label}</option>)}
        </Select>
        <Select aria-label="流量渠道" value={channel} onChange={e => set({ channel: e.target.value, page: 1 })} style={{ width: 150 }}>
          <option value="">全部流量渠道</option>
          {TRAFFIC_CHANNELS.map(x => <option key={x.value} value={x.value}>{x.label}</option>)}
          <option value="unknown">历史未记录</option>
        </Select>
        <Input type="date" aria-label="录入开始日期" value={fromDate} max={toDate || undefined} style={{ width: 142 }}
          onChange={e => set({ from: e.target.value, page: 1 })} />
        <Input type="date" aria-label="录入结束日期" value={toDate} min={fromDate || undefined} style={{ width: 142 }}
          onChange={e => set({ to: e.target.value, page: 1 })} />
      </div>

      <div className={s.toolbar} style={{ marginTop: -4 }}>
        <div className={s.filterPills} role="group" aria-label="快捷录入时间">
          {[
            { key: 'all', label: '全部时间', from: '', to: '' },
            { key: 'today', label: '今天录入', from: today, to: today },
            { key: '7d', label: '近 7 天', from: last7, to: today },
            { key: '30d', label: '近 30 天', from: last30, to: today },
          ].map(p => (
            <button
              key={p.key}
              type="button"
              className={`${s.filterPill} ${activeRange === p.key ? s.filterPillOn : ''}`}
              onClick={() => set({ from: p.from, to: p.to, page: 1 })}
            >
              {p.label}
            </button>
          ))}
        </div>
        {hasFilters && (
          <Button size="sm" variant="ghost" onClick={resetFilters}>清除筛选</Button>
        )}
      </div>

      {fromDate && toDate && fromDate > toDate && (
        <div style={{ marginBottom: 14 }}>
          <Notice tone="warning">开始日期（{fromDate}）晚于结束日期（{toDate}），请调整筛选范围。</Notice>
        </div>
      )}

      {error && (
        <Notice tone="danger" style={{ marginBottom: 14 }}>
          客户加载失败：{error} <Button size="sm" onClick={reload}>重试</Button>
        </Notice>
      )}

      <Card padded={false}>
        <DataTable
          loading={loading && !data}
          rows={customers}
          rowKey="email"
          onRowClick={c => set({ email: c.email }, { replace: false })}
          empty={<EmptyState icon="users" title={hasFilters ? '没有符合条件的客户' : '还没有客户'} text={hasFilters ? null : '有人订阅、注册、留言或下单后会立刻出现在这里'} />}
          columns={[
            { key: 'who', header: '客户', primary: true, render: c => (
              <>
                <div className={s.cellMain} style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                  <span>{c.name || c.email}</span>
                  {c.user_id && <Badge tone="brand">已注册</Badge>}
                  {c.paidOrders > 1 && <Badge tone="success">回购</Badge>}
                </div>
                <div className={s.cellSub}>
                  {c.name ? c.email : ''}{c.name && c.phone ? ' · ' : ''}{c.phone || ''}
                </div>
              </>
            ) },
            { key: 'entered', header: '录入时间', render: c => (
              <>
                <div className={s.num} style={{ fontSize: 13 }}>{dateTime(c.firstSeenAt)}</div>
                <div className={s.cellSub}>{ago(c.firstSeenAt)}</div>
              </>
            ) },
            { key: 'origin', header: '录入方式 & 渠道', render: c => {
              const meta = entrySourceMeta(c.entrySource)
              return (
                <>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                    <Badge tone={meta.tone}>{meta.label}</Badge>
                  </div>
                  <div className={s.cellSub}>{trafficSummary(c)}</div>
                </>
              )
            } },
            { key: 'status', header: '互动状态', render: c => (
              <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                {c.subscribed ? <Badge tone="success">已订阅</Badge> : <Badge>未订阅</Badge>}
                {c.enquiries > 0 && <Badge tone="warning">留言 {c.enquiries}</Badge>}
              </div>
            ) },
            { key: 'loc', header: '位置', render: c => [c.city, c.country].filter(Boolean).join(', ') || '—' },
            { key: 'spent', header: '消费 / 单数', align: 'right', render: c => (
              <>
                <div className={s.num}>{money(c.spent)}</div>
                <div className={s.cellSub}>
                  {c.paidOrders > 0
                    ? `${c.paidOrders} 单成交${c.orders > c.paidOrders ? ` / 共 ${c.orders} 笔` : ''}`
                    : c.orders > 0 ? `${c.orders} 笔未付款` : '未下单'}
                </div>
              </>
            ) },
            { key: 'contact', header: '操作', align: 'right', render: c => (
              <ButtonLink size="sm" icon="mail" href={'/admin/marketing?tab=email&to=' + encodeURIComponent(c.email)}>写邮件</ButtonLink>
            ) },
          ]}
        />
        {data && <Pager page={page} totalPages={data.totalPages} total={data.total} unit="位客户" onChange={p => set({ page: p })} />}
      </Card>
    </>
  )
}

// ── 客户详情 ──────────────────────────────────────────────────────────────────
function CustomerDetail({ email, onBack }) {
  const router = useRouter()
  const toast = useToast()
  const { data, error } = useCustomerDetail(email)
  const [eraseOpen, setEraseOpen] = useState(false)
  useEffect(() => { setEraseOpen(false) }, [email])

  const back = { onClick: onBack, label: '客户列表' }
  if (error) return <div><PageHeader back={back} title={email} /><Notice tone="danger">{error}</Notice></div>
  if (!data) return <div><PageHeader back={back} title={email} /><Card><SkeletonRows rows={6} /></Card></div>

  const { customer: c, orders, profile, addresses, shippingAddresses, subscriber, enquiries = [], timeline = [] } = data
  const mailHref = `/admin/marketing?tab=email&to=${encodeURIComponent(c.email)}${c.name ? `&name=${encodeURIComponent(c.name)}` : ''}`
  const entryMeta = entrySourceMeta(c.entrySource)
  const acq = c.acquisition

  async function copyEmail() {
    try { await navigator.clipboard.writeText(c.email); toast.success('邮箱已复制') } catch { toast.error('复制失败，请手动选择') }
  }

  return (
    <div>
      <PageHeader back={back} title={c.name || c.email}
        subtitle={<span style={{ display: 'inline-flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <Badge tone={entryMeta.tone}>{entryMeta.label}</Badge>
          {c.user_id ? <Badge tone="brand">已注册</Badge> : <Badge>访客</Badge>}
          {c.subscribed && <Badge tone="success">已订阅</Badge>}
          <span>{c.email}</span>
        </span>}
        actions={<>
          <Button icon="copy" onClick={copyEmail}>复制邮箱</Button>
          <ButtonLink href={mailHref} variant="primary" icon="mail">发邮件</ButtonLink>
        </>} />

      <div className={s.grid4} style={{ marginBottom: 16 }}>
        <Stat label="首次录入时间" value={dateTime(c.firstSeenAt)} sub={ago(c.firstSeenAt)} />
        <Stat label="来源渠道" value={trafficChannelLabel(acq?.channel)} sub={acq?.referrer_host || acq?.utm_campaign || entryMeta.label} />
        <Stat label="成交订单" value={c.paidOrders ?? c.orders} sub={c.orders > (c.paidOrders ?? 0) ? `共 ${c.orders} 笔（含未付款/取消）` : c.enquiries > 0 ? `联系留言 ${c.enquiries} 条` : '已付款、已发货、已送达'} />
        <Stat label="累计消费" value={money(c.spent)} sub={c.lastOrder ? `最近下单 ${ago(c.lastOrder)}` : '暂无下单'} />
      </div>

      <div className={s.split}>
        <div className={s.stack}>
          {enquiries.length > 0 && (
            <Card title={`联系留言（${enquiries.length}）`} subtitle="顾客通过官网 Contact 页面提交的留言">
              <div className={s.stack}>
                {enquiries.map(enq => {
                  const replySubject = enq.subject ? (enq.subject.startsWith('Re:') ? enq.subject : `Re: ${enq.subject}`) : ''
                  const replyHref = `/admin/marketing?tab=email&to=${encodeURIComponent(c.email)}${c.name ? `&name=${encodeURIComponent(c.name)}` : ''}&enquiry=1${replySubject ? `&subject=${encodeURIComponent(replySubject)}` : ''}`
                  return (
                  <div key={enq.id} style={{ paddingBottom: 14, borderBottom: '1px solid var(--border)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 6, flexWrap: 'wrap' }}>
                      <span className={s.cellMain}>{enq.subject || '网站留言'}</span>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
                        <span className={s.muted} style={{ fontSize: 12 }}>{dateTime(enq.created_at)}</span>
                        <ButtonLink size="sm" icon="mail" href={replyHref}>回复咨询</ButtonLink>
                      </div>
                    </div>
                    <div style={{ fontSize: 14, color: 'var(--text-2)', whiteSpace: 'pre-wrap', lineHeight: 1.7 }}>{enq.message}</div>
                  </div>
                  )
                })}
              </div>
            </Card>
          )}

          <Card title="来路与互动轨迹">
            {timeline.length === 0 ? (
              <span className={s.muted}>暂无时间线记录</span>
            ) : (
              <ul className={s.timeline} style={{ margin: 0, padding: 0, listStyle: 'none' }}>
                {timeline.map(ev => (
                  <li key={ev.id}>
                    <TimelineItem ev={ev} onOpenOrder={n => router.push(`/admin/orders/${encodeURIComponent(n)}`)} />
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="订单" padded={false}>
            <DataTable rows={orders} rowKey="order_number"
              onRowClick={o => router.push(`/admin/orders/${encodeURIComponent(o.order_number)}`)}
              empty={<EmptyState title="没有订单" />}
              columns={[
                { key: 'n', header: '订单号', primary: true, render: o => <span className={s.mono}>{o.order_number}</span> },
                { key: 'd', header: '日期', render: o => dateTime(o.created_at) },
                { key: 's', header: '状态', render: o => <Badge tone={ORDER_STATUS[o.status]?.tone}>{ORDER_STATUS[o.status]?.label || o.status}</Badge> },
                { key: 't', header: '金额', align: 'right', render: o => hasForeignSettlement(o) ? (
                  <>
                    <div className={s.num}>{orderSettledMoney(o, 'total')}</div>
                    <div className={s.cellSub}>≈ {money(o.total_gbp)}</div>
                  </>
                ) : <span className={s.num}>{money(o.total_gbp)}</span> },
              ]} />
          </Card>
        </div>

        <div className={s.stack}>
          <Card title="来源明细">
            <dl className={s.kv}>
              <dt>录入时间</dt><dd>{dateTime(c.firstSeenAt)}</dd>
              <dt>站内方式</dt><dd><Badge tone={entryMeta.tone}>{entryMeta.label}</Badge></dd>
              <dt>流量渠道</dt><dd>{trafficChannelLabel(acq?.channel)}</dd>
              {acq?.referrer_host && <><dt>来源网站</dt><dd className={s.mono}>{acq.referrer_host}</dd></>}
              {acq?.landing_path && <><dt>首次着陆页</dt><dd className={s.mono}>{acq.landing_path}</dd></>}
              {acq?.utm_source && <><dt>UTM 来源</dt><dd>{acq.utm_source}</dd></>}
              {acq?.utm_medium && <><dt>UTM 媒介</dt><dd>{acq.utm_medium}</dd></>}
              {acq?.utm_campaign && <><dt>UTM 活动</dt><dd>{acq.utm_campaign}</dd></>}
              {acq?.utm_content && <><dt>UTM 内容</dt><dd>{acq.utm_content}</dd></>}
              {acq?.utm_term && <><dt>UTM 关键词</dt><dd>{acq.utm_term}</dd></>}
              {!acq && <><dt>站外归因</dt><dd className={s.muted}>该客户录入于渠道追踪上线前</dd></>}
            </dl>
          </Card>

          <Card title="资料">
            <dl className={s.kv}>
              <dt>姓名</dt><dd>{profile ? [profile.first_name, profile.last_name].filter(Boolean).join(' ') || c.name || '—' : c.name || '—'}</dd>
              <dt>邮箱</dt><dd>{c.email}</dd>
              <dt>电话</dt><dd>{c.phone || '—'}</dd>
              {profile && <><dt>注册时间</dt><dd>{dateTime(profile.created_at)}</dd></>}
            </dl>
          </Card>

          <Card title="邮件订阅">
            {subscriber ? (
              <dl className={s.kv}>
                <dt>状态</dt><dd><SubscriberStatus sub={subscriber} /></dd>
                <dt>订阅入口</dt><dd>{entrySourceMeta(subscriber.source).label}</dd>
                <dt>订阅时间</dt><dd>{dateTime(subscriber.subscribed_at || subscriber.created_at)}</dd>
              </dl>
            ) : <span className={s.muted}>没有订阅</span>}
          </Card>

          <Card title="地址">
            {addresses.length === 0 && shippingAddresses.length === 0 && <span className={s.muted}>没有地址</span>}
            <div className={s.stack} style={{ fontSize: 14 }}>
              {addresses.map(a => (
                <div key={a.id}>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 2 }}>
                    <span className={s.cellMain}>{[a.first_name, a.last_name].filter(Boolean).join(' ') || '账户地址'}</span>
                    {a.label && <span className={s.muted} style={{ fontSize: 13 }}>{a.label}</span>}
                    {a.is_default && <Badge tone="brand">默认</Badge>}
                  </div>
                  <div style={{ color: 'var(--text-2)' }}>{[a.line1, a.line2, a.city, a.admin_area1, a.postcode, a.country].filter(Boolean).join(', ')}</div>
                  {a.phone && <div className={s.cellSub}>{a.phone}</div>}
                </div>
              ))}
              {shippingAddresses.map(a => (
                <div key={a.line}>
                  <div className={s.cellMain} style={{ marginBottom: 2 }}>{a.name || '收货地址'}</div>
                  <div style={{ color: 'var(--text-2)' }}>{a.line}</div>
                  <div className={s.cellSub}>订单里用过 · 最近 {date(a.last_used)}</div>
                </div>
              ))}
            </div>
          </Card>

          <Card title="删除客户">
            <p className={s.muted} style={{ margin: '0 0 12px', fontSize: 13, lineHeight: 1.6 }}>
              顾客要求删除个人数据时用。付过钱的订单会保留金额和商品，但姓名、邮箱、地址、电话、联系留言和来源记录会被抹掉。
            </p>
            <Button variant="dangerGhost" icon="trash" onClick={() => setEraseOpen(true)}>删除这位客户</Button>
          </Card>
        </div>
      </div>
      {eraseOpen && <EraseDialog email={c.email} name={c.name} onClose={() => setEraseOpen(false)} onDone={onBack} />}
    </div>
  )
}

function TimelineItem({ ev, onOpenOrder }) {
  const time = <span className={s.muted} style={{ fontSize: 12 }}>{dateTime(ev.at)}</span>

  if (ev.type === 'acquisition') {
    const meta = entrySourceMeta(ev.entrySource)
    const parts = [trafficChannelLabel(ev.channel)]
    if (ev.referrerHost) parts.push(`来源 ${ev.referrerHost}`)
    if (ev.utmCampaign) parts.push(`活动 ${ev.utmCampaign}`)
    if (ev.landingPath) parts.push(`着陆页 ${ev.landingPath}`)
    return (
      <div>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          <span><strong>首次捕获来路</strong> · {meta.label}</span>
          {time}
        </div>
        <div className={s.cellSub}>{parts.join(' · ')}</div>
      </div>
    )
  }

  if (ev.type === 'register') {
    return (
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <span><strong>注册官网账号</strong></span>
        {time}
      </div>
    )
  }

  if (ev.type === 'subscribe') {
    const meta = entrySourceMeta(ev.source)
    return (
      <div>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          <span><strong>点击订阅邮件</strong> · {meta.label}</span>
          {time}
        </div>
        <div className={s.cellSub}>
          {ev.status === 'unsubscribed' ? '已退订' : ev.verified ? '已完成邮箱验证' : '待验证邮箱'}
        </div>
      </div>
    )
  }

  if (ev.type === 'contact') {
    return (
      <div>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          <span><strong>提交联系留言</strong>{ev.subject ? ` · ${ev.subject}` : ''}</span>
          {time}
        </div>
        {ev.message && <div className={s.cellSub} style={{ marginTop: 2 }}>{ev.message.slice(0, 140)}{ev.message.length > 140 ? '…' : ''}</div>}
      </div>
    )
  }

  if (ev.type === 'order') {
    const st = ORDER_STATUS[ev.status]
    return (
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
          <strong>下单</strong>
          <button
            type="button"
            onClick={() => onOpenOrder(ev.orderNumber)}
            className={s.mono}
            style={{ background: 'none', border: 'none', padding: 0, color: 'var(--brand)', cursor: 'pointer', textDecoration: 'underline' }}
          >
            {ev.orderNumber}
          </button>
          <Badge tone={st?.tone}>{st?.label || ev.status}</Badge>
          <span className={s.num}>{money(ev.total)}</span>
        </span>
        {time}
      </div>
    )
  }

  if (ev.type === 'email') {
    return (
      <div>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          <span><strong>邮件</strong> · {EMAIL_KIND[ev.kind] || ev.kind}</span>
          {time}
        </div>
        {ev.subject && <div className={s.cellSub}>{ev.subject}</div>}
      </div>
    )
  }

  return null
}

// 删除前先把"会删什么、会留什么"列出来，再要求手动输入"删除"两个字——这一步做了就回不去
function EraseDialog({ email, name, onClose, onDone }) {
  const toast = useToast()
  const [plan, setPlan] = useState(null)
  const [error, setError] = useState('')
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api(`/api/admin/customers?email=${encodeURIComponent(email)}&erase=preview`).then(setPlan).catch(e => setError(e.message))
  }, [email])

  const blocked = plan?.blockers?.length > 0
  async function run() {
    setBusy(true); setError('')
    try {
      await api('/api/admin/customers', { method: 'DELETE', body: { email } })
      toast.success(`已删除客户 ${name || email}`)
      onDone()
    } catch (e) { setError(e.message); setBusy(false) }
  }

  const sm = plan?.summary
  return (
    <Modal open title="删除客户" onClose={busy ? undefined : onClose} width={520}
      footer={<>
        <Button onClick={onClose} disabled={busy}>取消</Button>
        <Button variant="danger" icon="trash" loading={busy} disabled={!plan || blocked || typed.trim() !== '删除'} onClick={run}>删除客户数据</Button>
      </>}>
      <div className={s.stack}>
        <div><span className={s.cellMain}>{name || email}</span>{name && <span className={s.muted}> · {email}</span>}</div>
        {!plan && !error && <SkeletonRows rows={3} />}
        {blocked && plan.blockers.map(b => <Notice key={b} tone="danger">{b}</Notice>)}
        {sm && !blocked && (
          <>
            <div>
              <div className={s.fieldLabel} style={{ marginBottom: 6 }}>会被删除</div>
              <ul style={{ margin: 0, paddingLeft: 20, lineHeight: 1.8, fontSize: 14 }}>
                <li>登录账号：{sm.accounts ? `${sm.accounts} 个（顾客将无法再登录，账户里的资料一并删除）` : '没有'}</li>
                <li>保存的地址：{sm.addresses} 条</li>
                <li>邮件订阅：{sm.subscribed ? '有，会取消' : '没有'}</li>
                {sm.enquiries > 0 && <li>联系留言：{sm.enquiries} 条（以及关联的来源渠道记录）</li>}
                {sm.reviews > 0 && <li>商品评价中的姓名、邮箱、地区与订单号：{sm.reviews} 条（将匿名化为 Anonymous）</li>}
              </ul>
            </div>
            <div>
              <div className={s.fieldLabel} style={{ marginBottom: 6 }}>会保留，但抹掉个人信息</div>
              <ul style={{ margin: 0, paddingLeft: 20, lineHeight: 1.8, fontSize: 14 }}>
                <li>付过钱的订单：{sm.keepOrders} 笔（金额、商品、日期、国家、付款编号保留；销售统计不变）</li>
                <li>待付款订单：{sm.closeOrders} 笔（关闭并释放库存预留，订单和支付证据保留，不删除）</li>
                {sm.cancelledUnpaid > 0 && <li>已取消未付款订单：{sm.cancelledUnpaid} 笔（保留并脱敏）</li>}
                <li>支付证据里的姓名、邮箱、地址、电话一并脱敏；金额和支付单号保留用于对账</li>
              </ul>
            </div>
            {sm.skippedAccounts.length > 0 && (
              <Notice tone="warning">订单上还关联了另一个登录账号（{sm.skippedAccounts.join('、')}），它的邮箱和这位客户不同，不会被删除。</Notice>
            )}
            <Notice tone="info">Stripe、PayPal、Resend 后台里的记录不受影响，需要的话请到各自后台处理。</Notice>
            <Field label="确认删除请输入：删除">
              <Input value={typed} onChange={e => setTyped(e.target.value)} placeholder="删除" />
            </Field>
          </>
        )}
        {error && <Notice tone="danger">{error}</Notice>}
      </div>
    </Modal>
  )
}

function SubscriberStatus({ sub }) {
  if (sub.status === 'unsubscribed') return <Badge>已退订</Badge>
  return sub.verified ? <Badge tone="success">已验证</Badge> : <Badge tone="warning">待验证</Badge>
}

// ── 订阅者 ────────────────────────────────────────────────────────────────────
function SubscriberList({ get, set }) {
  const cfg = useAdminConfig()
  const toast = useToast()
  const q = get('q')
  const [search, setSearch] = useDebouncedQuery(q, set)
  const source = get('source')
  const status = get('status')
  const page = parseInt(get('page'), 10) || 1
  const [exporting, setExporting] = useState(false)
  const [exportVerifiedOnly, setExportVerifiedOnly] = useState(true)
  const [confirmSub, setConfirmSub] = useState(null)
  const [toggling, setToggling] = useState(false)

  const sourceLabel = useCallback(v => cfg.subscriberSources.find(x => x.value === v)?.label || v || '—', [cfg])

  const params = new URLSearchParams({ page: String(page) })
  if (q) params.set('search', q)
  if (source) params.set('source', source)
  if (status) params.set('status', status)
  const { data, loading, error, reload } = useListRequest(`/api/admin/subscribers?${params}`)

  async function toggleSubscription(row) {
    if (!row || toggling) return
    const unsubscribed = row.status !== 'unsubscribed'
    setToggling(true)
    try {
      await api('/api/admin/subscribers', {
        method: 'PATCH',
        body: row.id ? { id: row.id, unsubscribed } : { email: row.email, unsubscribed },
      })
      toast.success(unsubscribed ? '已标记退订' : '已恢复订阅')
      setConfirmSub(null)
      reload()
    } catch (e) {
      toast.error('操作失败：' + e.message)
    } finally {
      setToggling(false)
    }
  }

  // 导出和旧版格式一致：Email, Source, Status, Subscribed At；带 BOM，Excel 打开不乱码
  async function exportCsv() {
    setExporting(true)
    try {
      const exportParams = new URLSearchParams({ all: '1' })
      if (q) exportParams.set('search', q)
      if (source) exportParams.set('source', source)
      if (status) exportParams.set('status', status)
      else if (exportVerifiedOnly) exportParams.set('status', 'verified')
      const { subscribers = [] } = await api(`/api/admin/subscribers?${exportParams}`)
      const lines = [['Email', 'Source', 'Status', 'Subscribed At'].map(csvField).join(',')]
      for (const r of subscribers) {
        const st = r.status === 'unsubscribed' ? 'Unsubscribed' : r.verified ? 'Verified' : 'Pending'
        lines.push([r.email, sourceLabel(r.source), st, date(r.subscribed_at || r.created_at)].map(csvField).join(','))
      }
      const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `subscribers-${new Date().toISOString().slice(0, 10)}.csv`
      document.body.appendChild(a); a.click(); a.remove()
      URL.revokeObjectURL(url)
      toast.success(`已导出 ${subscribers.length} 位订阅者`)
    } catch (e) { toast.error('导出失败：' + e.message) }
    setExporting(false)
  }

  return (
    <>
      <div className={s.toolbar}>
        <SearchInput value={search} onChange={setSearch} placeholder="搜索邮箱" style={{ flex: 1, minWidth: 220 }} />
        <Select aria-label="订阅状态" value={status} onChange={e => set({ status: e.target.value, page: 1 })} style={{ width: 135 }}>
          <option value="">全部状态</option>
          <option value="verified">已验证</option>
          <option value="pending">待验证</option>
          <option value="unsubscribed">已退订</option>
        </Select>
        <Select aria-label="订阅来源" value={source} onChange={e => set({ source: e.target.value, page: 1 })} style={{ width: 160 }}>
          <option value="">全部来源</option>
          {cfg.subscriberSources.map(x => <option key={x.value} value={x.value}>{x.label}</option>)}
        </Select>
        {!status && (
          <Checkbox checked={exportVerifiedOnly} onChange={setExportVerifiedOnly}>仅导出已验证</Checkbox>
        )}
        <Button icon="download" loading={exporting} onClick={exportCsv}>导出 CSV</Button>
      </div>
      {error && (
        <Notice tone="danger" style={{ marginBottom: 14 }}>
          订阅者加载失败：{error} <Button size="sm" onClick={reload}>重试</Button>
        </Notice>
      )}
      <Card padded={false}>
        <DataTable
          loading={loading && !data}
          rows={data?.subscribers || []}
          empty={<EmptyState icon="mail" title={q || source || status ? '没有匹配的订阅者' : '还没有订阅者'} />}
          columns={[
            { key: 'email', header: '邮箱', primary: true, render: r => <Link className={s.cellMain} href={'/admin/customers?email=' + encodeURIComponent(r.email)}>{r.email}</Link> },
            { key: 'source', header: '来源', render: r => sourceLabel(r.source) },
            { key: 'status', header: '状态', render: r => <SubscriberStatus sub={r} /> },
            { key: 'date', header: '订阅时间', align: 'right', render: r => <span className={s.muted}>{date(r.subscribed_at || r.created_at)}</span> },
            {
              key: 'actions', header: '', align: 'right',
              render: r => <Button size="sm" onClick={() => setConfirmSub(r)}>
                {r.status === 'unsubscribed' ? '恢复订阅' : '标记退订'}
              </Button>,
            },
          ]}
        />
        {data && <Pager page={page} totalPages={data.totalPages} total={data.total} unit="位订阅者" onChange={p => set({ page: p })} />}
      </Card>
      <ConfirmDialog
        open={!!confirmSub}
        title={confirmSub?.status === 'unsubscribed' ? '确认恢复订阅' : '确认标记退订'}
        danger={confirmSub?.status === 'unsubscribed'}
        confirmLabel={confirmSub?.status === 'unsubscribed' ? '确认恢复' : '标记退订'}
        loading={toggling}
        message={confirmSub?.status === 'unsubscribed'
          ? `确定将 ${confirmSub?.email} 恢复为已订阅吗？根据 UK PECR / GDPR 合规要求，请仅在顾客明确重新同意接收营销邮件时执行此操作。`
          : `确定将 ${confirmSub?.email} 标记为已退订吗？退订后该邮箱不会再收到营销通讯。`}
        onCancel={() => { if (!toggling) setConfirmSub(null) }}
        onConfirm={() => toggleSubscription(confirmSub)}
      />
    </>
  )
}
