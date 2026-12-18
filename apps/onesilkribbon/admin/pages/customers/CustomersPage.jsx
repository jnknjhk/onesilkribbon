'use client'
// 客户：两个页签
//   · 客户   —— 下过单的人（按邮箱合并），点进去看他的全部订单、地址、是否订阅
//   · 订阅者 —— 邮件订阅名单，可以导出 CSV
// 原来的"订阅者"是单独一个菜单，现在并到客户里。
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useAdminConfig } from '../../config'
import { api } from '../../lib/api'
import { money, date, ago } from '../../lib/format'
import { ORDER_STATUS } from '../../lib/status'
import { useDebouncedQuery, useUrlState } from '../../lib/url-state'
import { useListRequest } from '../../lib/use-list-request'
import { useCustomerDetail } from '../../lib/use-customer-detail'
import {
  PageHeader, Card, Tabs, TabPanel, SearchInput, Select, Segmented, DataTable, Pager, Badge, Button, ButtonLink,
  Checkbox, ConfirmDialog, EmptyState, Notice, Stat, SkeletonRows, Modal, Field, Input, useToast, styles as s,
} from '../../ui'

const DEFAULTS = { tab: 'customers', q: '', type: 'all', source: '', status: '', page: '1', email: '' }

export default function CustomersPage() {
  const [get, set] = useUrlState(DEFAULTS)
  const email = get('email')
  if (email) return <CustomerDetail key={email} email={email} onBack={() => set({ email: '' })} />

  const tab = get('tab') === 'subscribers' ? 'subscribers' : 'customers'
  return (
    <div>
      <PageHeader title="客户" />
      <Tabs idPrefix="customers" value={tab} onChange={v => set({ tab: v, q: '', page: 1, type: '', source: '', status: '' })}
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
  const type = get('type')
  const page = parseInt(get('page'), 10) || 1

  const params = new URLSearchParams({ page: String(page) })
  if (q) params.set('q', q)
  if (type && type !== 'all') params.set('type', type)
  const { data, loading, error, reload } = useListRequest(`/api/admin/customers?${params.toString()}`)
  const customers = data?.customers || []
  const counts = data?.counts || {}
  const noResults = !!q || (type && type !== 'all')

  return (
    <>
      <div className={s.toolbar}>
        <SearchInput value={search} onChange={setSearch} placeholder="搜索邮箱或姓名" style={{ flex: 1, minWidth: 220 }} />
        <Segmented value={type} onChange={v => set({ type: v, page: 1 })} options={[
          { value: 'all', label: `全部 ${counts.all ?? '—'}` },
          { value: 'registered', label: `已注册 ${counts.registered ?? '—'}` },
          { value: 'guest', label: `访客 ${counts.guest ?? '—'}` },
        ]} />
      </div>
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
          empty={<EmptyState icon="users" title={noResults ? '没有符合条件的客户' : '还没有客户'} text={noResults ? null : '有人下单后会出现在这里'} />}
          columns={[
            { key: 'who', header: '客户', primary: true, render: c => (
              <>
                <div className={s.cellMain}>{c.name || c.email} {c.orders > 1 && <Badge tone="brand">回购</Badge>}</div>
                {c.name && <div className={s.cellSub}>{c.email}</div>}
              </>
            ) },
            { key: 'type', header: '类型', render: c => c.user_id ? <Badge tone="brand">已注册</Badge> : <Badge>访客</Badge> },
            { key: 'subscription', header: '邮件订阅', render: c => c.subscribed ? <Badge tone="success">已订阅</Badge> : <Badge>未订阅</Badge> },
            { key: 'loc', header: '位置', render: c => [c.city, c.country].filter(Boolean).join(', ') || '—' },
            { key: 'orders', header: '订单', align: 'right', render: c => <span className={s.num}>{c.orders}</span> },
            { key: 'spent', header: '累计消费', align: 'right', render: c => <span className={s.num}>{money(c.spent)}</span> },
            { key: 'contact', header: '联系', render: c => <ButtonLink size="sm" icon="mail" href={'/admin/marketing?tab=email&to=' + encodeURIComponent(c.email)}>写邮件</ButtonLink> },
            { key: 'last', header: '最近下单', align: 'right', render: c => <span className={s.muted} title={date(c.lastOrder)}>{ago(c.lastOrder)}</span> },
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

  const { customer: c, orders, profile, addresses, shippingAddresses, subscriber } = data
  const mailHref = `/admin/marketing?tab=email&to=${encodeURIComponent(c.email)}${c.name ? `&name=${encodeURIComponent(c.name)}` : ''}`

  async function copyEmail() {
    try { await navigator.clipboard.writeText(c.email); toast.success('邮箱已复制') } catch { toast.error('复制失败，请手动选择') }
  }

  return (
    <div>
      <PageHeader back={back} title={c.name || c.email}
        subtitle={<span style={{ display: 'inline-flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {c.user_id ? <Badge tone="brand">已注册</Badge> : <Badge>访客</Badge>}
          <span>{c.email}</span>
        </span>}
        actions={<>
          <Button icon="copy" onClick={copyEmail}>复制邮箱</Button>
          <ButtonLink href={mailHref} variant="primary" icon="mail">发邮件</ButtonLink>
        </>} />

      <div className={s.grid4} style={{ marginBottom: 16 }}>
        <Stat label="订单" value={c.orders} />
        <Stat label="累计消费" value={money(c.spent)} sub="已付款、已发货、已送达的订单" />
        <Stat label="第一次下单" value={date(c.firstOrder)} />
        <Stat label="最近下单" value={date(c.lastOrder)} sub={ago(c.lastOrder)} />
      </div>

      <div className={s.split}>
        <Card title="订单" padded={false}>
          <DataTable rows={orders} rowKey="order_number"
            onRowClick={o => router.push(`/admin/orders/${encodeURIComponent(o.order_number)}`)}
            empty={<EmptyState title="没有订单" />}
            columns={[
              { key: 'n', header: '订单号', primary: true, render: o => <span className={s.mono}>{o.order_number}</span> },
              { key: 'd', header: '日期', render: o => date(o.created_at) },
              { key: 's', header: '状态', render: o => <Badge tone={ORDER_STATUS[o.status]?.tone}>{ORDER_STATUS[o.status]?.label || o.status}</Badge> },
              { key: 't', header: '金额', align: 'right', render: o => <span className={s.num}>{money(o.total_gbp)}</span> },
            ]} />
        </Card>

        <div className={s.stack}>
          <Card title="资料">
            <dl className={s.kv}>
              <dt>姓名</dt><dd>{profile ? [profile.first_name, profile.last_name].filter(Boolean).join(' ') || c.name || '—' : c.name || '—'}</dd>
              <dt>邮箱</dt><dd>{c.email}</dd>
              <dt>电话</dt><dd>{c.phone || '—'}</dd>
              {profile && <><dt>注册时间</dt><dd>{date(profile.created_at)}</dd></>}
            </dl>
          </Card>
          <Card title="邮件订阅">
            {subscriber ? (
              <dl className={s.kv}>
                <dt>状态</dt><dd><SubscriberStatus sub={subscriber} /></dd>
                <dt>订阅时间</dt><dd>{date(subscriber.subscribed_at || subscriber.created_at)}</dd>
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
              顾客要求删除个人数据时用。付过钱的订单会保留金额和商品，但姓名、邮箱、地址、电话会被抹掉。
            </p>
            <Button variant="dangerGhost" icon="trash" onClick={() => setEraseOpen(true)}>删除这位客户</Button>
          </Card>
        </div>
      </div>
      {eraseOpen && <EraseDialog email={c.email} name={c.name} onClose={() => setEraseOpen(false)} onDone={onBack} />}
    </div>
  )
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
function csvField(value) {
  let str = value == null ? '' : String(value)
  if (/^[=+\-@\t\r]/.test(str)) str = "'" + str
  str = str.replace(/[\u0000-\u001f\u007f]/g, ' ')
  return /[",\r\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str
}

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
      const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' })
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
