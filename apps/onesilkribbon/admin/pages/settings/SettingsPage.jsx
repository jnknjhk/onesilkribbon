'use client'
import { redirect } from 'next/navigation'
import { SHIPPING_RATE, FREE_SHIPPING_THRESHOLD } from '@/lib/pricing'
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { api } from '../../lib/api'
import { money, date, daysSince } from '../../lib/format'
import { useUrlState } from '../../lib/url-state'
import {
  PageHeader, Card, Tabs, TabPanel, DataTable, Badge, Button, Field, Input, Segmented, Checkbox, ConfirmDialog,
  EmptyState, Notice, SkeletonRows, SaveBar, useToast, useUnsavedWarning, styles as s,
} from '../../ui'
import { ORDER_STATUS } from '../../lib/status'
import AuditLog from './AuditLog'

// 没设置过时前台用的默认值（和旧版后台一致）
const SHIPPING_DEFAULTS = { shipping_rate: SHIPPING_RATE.toFixed(2), free_shipping_threshold: FREE_SHIPPING_THRESHOLD.toFixed(2), free_shipping_enabled: 'true' }
const RETENTION_DEFAULTS = { attemptsHours: 48, requestsDays: 30, emailSubjectMonths: 12, emailRecipientMonths: 24 }
const TABS = [
  { key: 'store', label: '店铺设置' },
  { key: 'maintenance', label: '数据维护' },
  { key: 'audit', label: '操作记录' },
]
const DEFAULTS = { tab: 'store' }

export default function SettingsPage() {
  const [dirty, setDirty] = useState(false)
  const [get, set] = useUrlState(DEFAULTS)
  if (get('tab') === 'profit') redirect('/admin/profit')
  if (get('tab') === 'payment-recovery') redirect('/admin/orders/review?tab=payment')
  const tab = TABS.some(t => t.key === get('tab')) ? get('tab') : 'store'
  return (
    <div>
      <PageHeader title="设置" />
      <Tabs idPrefix="settings" value={tab} onChange={v => {
        if (v === tab) return
        if (tab === 'store' && dirty && !window.confirm('店铺设置未保存，确定离开？')) return
        setDirty(false)
        set({ tab: v, page: 1 })
      }} tabs={TABS} />
      <TabPanel idPrefix="settings" tabKey={tab}>
        {tab === 'maintenance' ? <Maintenance />
          : tab === 'audit' ? <AuditLog />
          : <StoreSettings onDirty={setDirty} />}
      </TabPanel>
    </div>
  )
}

function StoreSettings({ onDirty }) {
  const toast = useToast()
  const [form, setForm] = useState(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [baseline, setBaseline] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    setError('')
    api('/api/admin/settings', { signal: controller.signal }).then(({ settings }) => {
      if (controller.signal.aborted) return
      if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new Error('设置数据不完整，请重试')
      // 和旧版一样：数据库里还没有运费设置时显示默认值
      const next = {
        ...Object.fromEntries(Object.entries(SHIPPING_DEFAULTS).map(([key, fallback]) => [key, settings[key] ?? fallback])),
        low_stock_threshold: settings.low_stock_threshold ?? '3',
      }
      setBaseline(JSON.stringify(next))
      setForm(next)
    }).catch(e => { if (!controller.signal.aborted) setError('设置加载失败：' + e.message) })
    return () => controller.abort()
  }, [retry])

  const dirty = form && JSON.stringify(form) !== baseline
  useUnsavedWarning(dirty)
  useEffect(() => { onDirty(Boolean(dirty)) }, [dirty, onDirty])
  if (error) return <Card><Notice tone="danger">{error}</Notice><Button onClick={() => setRetry(value => value + 1)}>重新加载设置</Button></Card>
  if (!form) return <Card><SkeletonRows rows={5} /></Card>

  const setF = patch => setForm(p => ({ ...p, ...patch }))
  const freeOn = form.free_shipping_enabled === 'true'

  async function save() {
    const rate = parseFloat(form.shipping_rate)
    const rawThreshold = parseFloat(form.free_shipping_threshold)
    const low = parseInt(form.low_stock_threshold, 10)
    if (!(rate >= 0)) { toast.error('运费请填一个数字'); return }
    if (freeOn && !(rawThreshold >= 0)) { toast.error('免运费门槛请填一个数字'); return }
    if (!(low >= 0)) { toast.error('低库存提醒请填 0 或以上的整数'); return }
    // Normalize blank/invalid threshold when free shipping is disabled so the
    // server never rejects a hidden disabled input with HTTP 400.
    const payload = !freeOn && !(rawThreshold >= 0)
      ? { ...form, free_shipping_threshold: '0' }
      : form
    setSaving(true)
    try {
      await api('/api/admin/settings', { method: 'POST', body: payload })
      if (payload !== form) setForm(payload)
      setBaseline(JSON.stringify(payload))
      toast.success('设置已保存，网站上立即生效')
    } catch (e) { toast.error(e.message) }
    setSaving(false)
  }

  return (
    <div>
    <div style={{ maxWidth: 720 }} className={s.stack}>
      <Card title="运费" subtitle="结账时按这里的设置收运费">
        <div className={s.stack}>
          <div className={s.grid2}>
            <Field label="运费 (£)">
              <Input type="number" step="0.01" min="0" value={form.shipping_rate} onChange={e => setF({ shipping_rate: e.target.value })} />
            </Field>
            <Field label="满多少免运费 (£)">
              <Input type="number" step="0.01" min="0" value={form.free_shipping_threshold} disabled={!freeOn} onChange={e => setF({ free_shipping_threshold: e.target.value })} />
            </Field>
          </div>
          <Field label="免运费活动" group>
            <Segmented value={form.free_shipping_enabled} onChange={v => setF({ free_shipping_enabled: v })}
              options={[{ value: 'true', label: '开启' }, { value: 'false', label: '关闭' }]} />
          </Field>
          <Notice tone="info">
            现在：每单运费 {money(form.shipping_rate)}，{freeOn ? `满 ${money(form.free_shipping_threshold)} 免运费` : '免运费活动关闭，所有订单都收运费'}
          </Notice>
          <Link href="/admin/markets">管理各国运费和免邮门槛</Link>
          <Link href="/admin/profit">查看每单物流成本与利润试算</Link>
        </div>
      </Card>
      <Card title="库存提醒" subtitle="工作台和商品库存页按这个数提醒你补货">
        <Field label="库存少于等于多少算&quot;库存不足&quot;" hint="只影响后台提醒，不影响顾客下单">
          <Input type="number" min="0" step="1" value={form.low_stock_threshold} onChange={e => setF({ low_stock_threshold: e.target.value })} style={{ maxWidth: 160 }} />
        </Field>
      </Card>
    </div>
      <SaveBar dirty={dirty} saving={saving} onSave={save} />
    </div>
  )
}

// ── 数据维护 ──────────────────────────────────────────────────────────────────
export function Maintenance({ review = false }) {
  const toast = useToast()
  const [data, setData] = useState(null)
  const [selOrders, setSelOrders] = useState([])
  const [selSessions, setSelSessions] = useState([])
  const [confirm, setConfirm] = useState(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try { setData(await api('/api/admin/maintenance')) } catch (e) { toast.error('加载失败：' + e.message); setData({ error: e.message }) }
    setSelOrders([]); setSelSessions([])
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load() }, [load])

  async function run() {
    setBusy(true)
    try {
      const body = confirm.action === 'pruneOperationalData'
        ? { action: 'pruneOperationalData' }
        : { action: confirm.action, ids: confirm.ids }
      const r = await api('/api/admin/maintenance', { method: 'POST', body })
      if (confirm.action === 'pruneOperationalData') {
        const c = r.counts || {}
        toast.success(`已清理 ${c.attemptsDeleted ?? 0} 条订阅限流记录、${c.requestsDeleted ?? 0} 条订阅验证请求；清空 ${c.emailSubjectsCleared ?? 0} 条邮件主题/错误，脱敏 ${c.emailRecipientsRedacted ?? 0} 条收件地址`)
      } else if (confirm.action === 'closeOrders') {
        toast.success(`已关闭 ${r.closed} 笔未付款订单`)
        if (r.blocked?.length) toast.error(`${r.blocked.length} 笔无法关闭，请先核对支付状态`)
      } else {
        toast.success(`已清理 ${r.deleted} 条`)
      }
      await load()
    } catch (e) { toast.error('清理失败：' + e.message) }
    setBusy(false); setConfirm(null)
  }

  if (!data) return <Card><SkeletonRows rows={6} /></Card>
  if (data.error) return <Notice tone="danger">{data.error} <Button onClick={load}>重试</Button></Notice>
  const missing = data.missingItems || []
  const stale = data.stalePending || []
  const sessions = data.expiredSessions || []
  const retention = data.retentionPolicy || RETENTION_DEFAULTS
  const toggle = (setList, id) => v => setList(l => (v ? [...l, id] : l.filter(x => x !== id)))

  return (
    <div className={s.stack}>
      <Notice tone="info">这里列出需要你判断的数据。除每天一次的隐私保留期日志清理（只清理过期邮件日志和订阅验证/限流临时数据）外，系统不会自动删除任何东西，所有操作都要你手动确认；关闭订单不会删除历史记录，删除后无法恢复。</Notice>

      {!review && <Link href="/admin/orders/review">核对缺明细、长期未付款和异常付款订单</Link>}
      {review && <>
      <Card title="缺少商品明细的订单" subtitle="不知道顾客买了什么，没法发货。请联系顾客或到支付平台核对。这些是真实交易，不提供删除。"
        actions={<Badge tone={missing.length ? 'danger' : 'success'}>{missing.length}</Badge>} padded={false}>
        <DataTable rows={missing} empty={<EmptyState icon="check" title="没有这类订单" />}
          columns={[
            { key: 'n', header: '订单号', primary: true, render: o => <Link href={`/admin/orders/${encodeURIComponent(o.order_number)}`} className={s.mono}>{o.order_number}</Link> },
            { key: 's', header: '状态', render: o => <Badge tone={ORDER_STATUS[o.status]?.tone}>{ORDER_STATUS[o.status]?.label || o.status}</Badge> },
            { key: 't', header: '金额', align: 'right', render: o => money(o.total_gbp) },
            { key: 'e', header: '顾客', render: o => o.customer_email },
            { key: 'd', header: '下单', align: 'right', render: o => date(o.created_at) },
          ]} />
      </Card>

      <Card title="长期未付款的订单" subtitle={`顾客点了结账但没付钱，超过 ${data.staleDays ?? 7} 天还是待付款。关闭后订单记录和支付证据保留，只释放库存预留。`} padded={false}
        actions={selOrders.length > 0
          ? <Button size="sm" variant="danger" onClick={() => setConfirm({ action: 'closeOrders', ids: selOrders, title: '关闭未付款订单', message: `将关闭选中的 ${selOrders.length} 笔待付款订单并释放库存预留。订单、金额和支付证据都会保留，只有仍是"待付款"的订单会被关闭。` })}>关闭选中的 {selOrders.length} 笔</Button>
          : <Badge tone={stale.length ? 'warning' : 'success'}>{stale.length}</Badge>}>
        <DataTable rows={stale} empty={<EmptyState icon="check" title="没有长期未付款的订单" />}
          columns={[
            { key: 'sel', width: 40, header: <Checkbox checked={stale.length > 0 && selOrders.length === stale.length} onChange={v => setSelOrders(v ? stale.map(o => o.id) : [])} />,
              render: o => <Checkbox checked={selOrders.includes(o.id)} onChange={toggle(setSelOrders, o.id)} /> },
            { key: 'n', header: '订单号', primary: true, render: o => <span className={s.mono}>{o.order_number}</span> },
            { key: 't', header: '金额', align: 'right', render: o => money(o.total_gbp) },
            { key: 'e', header: '顾客', render: o => o.customer_email },
            { key: 'p', header: '支付方式', hideMobile: true, render: o => o.payment_method || '—' },
            { key: 'd', header: '已过去', align: 'right', render: o => `${daysSince(o.created_at)} 天` },
          ]} />
      </Card>

      </>}
      {!review && (sessions.length > 0 || data.expiredSessions) && (
        <Card title="过期的 PayPal 临时数据" subtitle="顾客用 PayPal 结账中途放弃留下的临时记录，已过期，可以放心删除。" padded={false}
          actions={selSessions.length > 0
            ? <Button size="sm" variant="danger" icon="trash" onClick={() => setConfirm({ action: 'deleteSessions', ids: selSessions, title: '清理过期数据', message: `将删除选中的 ${selSessions.length} 条过期临时记录。` })}>删除选中的 {selSessions.length} 条</Button>
            : <Badge tone={sessions.length ? 'warning' : 'success'}>{sessions.length}</Badge>}>
          <DataTable rows={sessions} empty={<EmptyState icon="check" title="没有过期数据" />}
            columns={[
              { key: 'sel', width: 40, header: <Checkbox checked={sessions.length > 0 && selSessions.length === sessions.length} onChange={v => setSelSessions(v ? sessions.map(x => x.id) : [])} />,
                render: x => <Checkbox checked={selSessions.includes(x.id)} onChange={toggle(setSelSessions, x.id)} /> },
              { key: 'n', header: '关联单号', primary: true, render: x => <span className={s.mono}>{x.order_number || '—'}</span> },
              { key: 'c', header: '创建', render: x => date(x.created_at) },
              { key: 'e', header: '过期', align: 'right', render: x => date(x.expires_at) },
            ]} />
        </Card>
      )}

      {!review && (
        <Card title="过期邮件与订阅日志清理" subtitle="每天 UTC 03:30 自动执行一次；只清理超过保留期的运营日志，不会动订单、支付证据、客户记录或操作记录。"
          actions={<Button size="sm" variant="danger" icon="trash" onClick={() => setConfirm({
            action: 'pruneOperationalData',
            title: '清理过期邮件与订阅日志',
            message: `将立即执行一次隐私保留期清理：删除超过 ${retention.attemptsHours} 小时的订阅限流记录、删除超过 ${retention.requestsDays} 天且已发送或已过期的订阅验证请求、清空 ${retention.emailSubjectMonths} 个月前的邮件主题和错误详情、脱敏 ${retention.emailRecipientMonths} 个月前的收件地址。此操作无法恢复，但不会删除订单、支付证据或操作记录。`,
          })}>立即清理</Button>}>
          <div className={s.stack}>
            <ul style={{ margin: 0, paddingLeft: 20, lineHeight: 1.8 }}>
              <li>订阅限流记录（邮箱与时间）：超过 {retention.attemptsHours} 小时删除。</li>
              <li>订阅验证请求（邮箱与验证令牌）：超过 {retention.requestsDays} 天，且已发送或令牌已过期后删除。</li>
              <li>邮件发送记录：超过 {retention.emailSubjectMonths} 个月清空主题和错误详情；超过 {retention.emailRecipientMonths} 个月把收件地址替换为 deleted-customer@invalid（邮件类型、状态、关联订单号和时间保留用于统计）。</li>
            </ul>
            <div className={s.muted}>每天自动运行一次；订单、支付证据、客户记录和操作记录不会被自动删除。</div>
          </div>
        </Card>
      )}

      <ConfirmDialog open={!!confirm} title={confirm?.title} message={confirm?.message} danger
        confirmLabel={confirm?.action === 'closeOrders' ? '关闭' : confirm?.action === 'pruneOperationalData' ? '立即清理' : '删除'} loading={busy}
        onCancel={() => setConfirm(null)} onConfirm={run} />
    </div>
  )
}
