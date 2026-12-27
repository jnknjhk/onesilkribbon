'use client'
import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { CHECKOUT_COUNTRIES } from '@/lib/checkout-countries'
import { isErased } from '../../lib/erasure'
import { api } from '../../lib/api'
import { money, ago, daysSince, date, orderCurrency, hasForeignSettlement, orderSettledMoney, orderDualMoney, fxRateLabel } from '../../lib/format'
import { ORDER_STATUS, ORDER_TABS, DEFAULT_ORDER_TAB } from '../../lib/status'
import { useDebouncedQuery, useUrlState } from '../../lib/url-state'
import { useListRequest } from '../../lib/use-list-request'
import {
  PageHeader, Card, Tabs, TabPanel, SearchInput, DataTable, Pager, Badge, Button, ButtonLink, Checkbox, EmptyState,
  Notice, Select, Modal, Field, Input, useToast, styles as s,
} from '../../ui'
import { CarrierSelect, carrierName, initialShipValue } from './ShipFields'
import { trackingUrlFor } from '../../lib/carriers'
import { useAdminCounts } from '../../shell/AdminCounts'

const regions = new Intl.DisplayNames(['zh-CN'], {type:'region'})
const DEFAULTS = { tab: DEFAULT_ORDER_TAB, page: '1', q: '', from: '', to: '' }

function csvField(value) {
  let str = value == null ? '' : String(value)
  if (/^[=+\-@\t\r]/.test(str)) str = "'" + str
  str = str.replace(/[\u0000-\u001f\u007f]/g, ' ')
  return /[",\r\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str
}

export default function OrdersList() {
  const router = useRouter()
  const toast = useToast()
  const { counts, refresh: refreshCounts } = useAdminCounts()
  const [get, set] = useUrlState(DEFAULTS)
  const tabParam = get('tab')
  const tab = ORDER_TABS.some(t => t.key === tabParam) ? tabParam : DEFAULT_ORDER_TAB
  const page = parseInt(get('page'), 10) || 1
  const q = get('q')

  const [search, setSearch] = useDebouncedQuery(q, set)
  const [selected, setSelected] = useState([])
  const [batchOpen, setBatchOpen] = useState(false)

  const [preview, setPreview] = useState(null)
  const [exporting, setExporting] = useState(false)
  const country = get('country')
  const payment = get('payment')
  const fromDate = get('from')
  const toDate = get('to')
  const filtered = !!(q || country || payment || fromDate || toDate)
  const params = new URLSearchParams({ tab, page: String(page) })
  if (country) params.set('country', country)
  if (payment) params.set('payment', payment)
  if (fromDate) params.set('from', fromDate)
  if (toDate) params.set('to', toDate)
  if (q) params.set('q', q)
  const { data, loading, error, reload } = useListRequest(`/api/admin/orders?${params}`, { keepDataOnReload: true })
  useEffect(() => { if (error) toast.error('订单加载失败：' + error) }, [error, toast])
  useEffect(() => { setSelected([]) }, [tab, page, q, country, payment, fromDate, toDate])

  async function exportCsv() {
    if (exporting) return
    setExporting(true)
    try {
      const exportParams = new URLSearchParams({ tab, export: '1' })
      if (country) exportParams.set('country', country)
      if (payment) exportParams.set('payment', payment)
      if (fromDate) exportParams.set('from', fromDate)
      if (toDate) exportParams.set('to', toDate)
      if (q) exportParams.set('q', q)
      const { orders: rows = [], truncated } = await api(`/api/admin/orders?${exportParams}`)
      const header = [
        'Order Number', 'Created At', 'Status', 'Payment', 'Customer', 'Email', 'Country', 'Items',
        'Subtotal GBP', 'Discount GBP', 'Shipping GBP', 'Total GBP',
        'Settlement Currency', 'Settlement Subtotal', 'Settlement Discount', 'Settlement Shipping', 'Settlement Total', 'FX Rate',
        'Carrier', 'Tracking Number',
      ]
      const lines = [header.map(csvField).join(',')]
      for (const o of rows) {
        const foreign = hasForeignSettlement(o)
        const curr = orderCurrency(o)
        lines.push([
          o.order_number, o.created_at, o.status, o.payment_method, o.shipping_name, o.customer_email,
          o.shipping_country, o.item_summary, o.subtotal_gbp, o.discount_gbp, o.shipping_gbp, o.total_gbp,
          curr,
          foreign ? o.settlement_subtotal : o.subtotal_gbp,
          foreign ? o.settlement_discount : o.discount_gbp,
          foreign ? o.settlement_shipping : o.shipping_gbp,
          foreign ? o.settlement_total : o.total_gbp,
          foreign && o.fx_rate_snapshot != null ? o.fx_rate_snapshot : (curr === 'GBP' ? 1 : ''),
          o.tracking_carrier, o.tracking_number,
        ].map(csvField).join(','))
      }
      const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `orders-${tab}-${new Date().toISOString().slice(0, 10)}.csv`
      document.body.appendChild(a); a.click(); a.remove()
      URL.revokeObjectURL(url)
      toast.success(`已导出 ${rows.length} 笔订单${truncated ? '（已达单次导出上限 1000 笔，可按日期分段导出）' : ''}`)
    } catch (e) {
      toast.error('导出失败：' + e.message)
    } finally {
      setExporting(false)
    }
  }

  const orders = useMemo(() => data?.orders || [], [data])
  const selectable = tab === 'to_ship' || tab === 'shipped'
  const allSelected = orders.length > 0 && orders.every(o => selected.includes(o.order_number))
  const selectedOrders = useMemo(() => orders.filter(o => selected.includes(o.order_number)), [orders, selected])

  const columns = [
    ...(selectable ? [{
      key: 'sel', width: 40,
      header: <Checkbox checked={allSelected} onChange={v => setSelected(v ? orders.map(o => o.order_number) : [])} />,
      render: o => <Checkbox checked={selected.includes(o.order_number)} onChange={v => setSelected(list => v ? [...list, o.order_number] : list.filter(n => n !== o.order_number))} />,
    }] : []),
    { key: 'order', header: '订单', primary: true, render: o => (
      <>
        <div className={s.cellMain}><span className={s.mono}>{o.order_number}</span></div>
        <div className={s.cellSub}>{o.shipping_name || '—'} · {o.customer_email}</div>
      </>
    ) },
    { key: 'items', header: '商品', render: o => <span style={{ color: 'var(--text-2)' }}>{o.item_summary || <span className={s.muted}>无明细</span>}</span> },
    { key: 'country', header: '寄往', render: o => [o.shipping_city, o.shipping_state, o.shipping_country].filter(Boolean).join(', ') || '—' },
    { key: 'total', header: '金额', align: 'right', render: o => hasForeignSettlement(o) ? (
      <>
        <div className={s.num}>{orderSettledMoney(o, 'total')}</div>
        <div className={s.cellSub}>≈ {money(o.total_gbp)}</div>
      </>
    ) : <span className={s.num}>{money(o.total_gbp)}</span> },
    { key: 'status', header: '状态', render: o => <Badge tone={ORDER_STATUS[o.status]?.tone}>{ORDER_STATUS[o.status]?.label || o.status}</Badge> },
    tab === 'to_ship'
      ? { key: 'wait', header: '已等待', align: 'right', render: o => {
          const d = daysSince(o.paid_at || o.created_at)
          return <span className={d >= 2 ? s.textDanger : s.muted}>{d <= 0 ? '今天' : `${d} 天`}</span>
        } }
      : { key: 'date', header: '下单', align: 'right', render: o => <span className={s.muted} title={date(o.created_at)}>{ago(o.created_at)}</span> },
    { key: 'preview', header: '', render: o => <Button size="sm" onClick={() => setPreview(o)}>速览</Button> },
  ]

  const tabs = ORDER_TABS.map(t => ({ key: t.key, label: t.label, count: counts?.[t.key] }))

  return (
    <div>
      <PageHeader title="订单" subtitle={tab === 'to_ship' ? '等得最久的排在最前面' : null}
        actions={selected.length === 0 ? <ButtonLink href="/admin/orders/review">异常订单与付款核对</ButtonLink> : (
          <>
            <span className={s.muted} style={{ fontSize: 13 }}>已选 {selected.length} 单</span>
            <Button icon="printer" onClick={() => window.open(`/admin/orders/print?numbers=${encodeURIComponent(selected.join(','))}`, '_blank')}>打印装箱单</Button>
            {tab === 'to_ship' && <Button variant="primary" icon="truck" onClick={() => setBatchOpen(true)}>批量发货</Button>}
          </>
        )} />

      <Tabs idPrefix="orders" tabs={tabs} value={tab} onChange={k => set({ tab: k, page: 1 })} />

      <TabPanel idPrefix="orders" tabKey={tab}>
      {tab === 'unpaid' && (
        <Notice tone="info" style={{ marginBottom: 14 }}>
          这里是打开了付款页但没付款的订单（不需要发货）。如果顾客之后完成付款，订单会自动变成“待发货”。
          放了很久的可以在「订单 → 异常订单与付款核对」里清理。
        </Notice>
      )}

      <div className={s.toolbar}>
        <SearchInput value={search} onChange={setSearch} placeholder="搜索订单号、顾客姓名或邮箱" style={{ flex: 1, minWidth: 220 }} />
        <Select aria-label="收货国家" value={country} style={{flex:"1 1 140px",maxWidth:210}} onChange={e => set({country:e.target.value,page:1})}>
          <option value="">全部国家</option>
          {CHECKOUT_COUNTRIES.map(({code}) => <option key={code} value={code}>{regions.of(code)} · {code}</option>)}
        </Select>
        <Select aria-label="付款方式" value={payment} style={{flex:"1 1 145px",maxWidth:190}} onChange={e => set({payment:e.target.value,page:1})}>
          <option value="">全部付款方式</option><option value="stripe">Stripe</option><option value="paypal">PayPal</option>
        </Select>
        <Input type="date" aria-label="开始日期" value={fromDate} max={toDate || undefined} style={{ width: 145 }} onChange={e => set({ from: e.target.value, page: 1 })} />
        <Input type="date" aria-label="结束日期" value={toDate} min={fromDate || undefined} style={{ width: 145 }} onChange={e => set({ to: e.target.value, page: 1 })} />
        <Button icon="download" loading={exporting} onClick={exportCsv}>导出 CSV</Button>
        <Button icon="refresh" onClick={reload} title="刷新订单" loading={loading && !!data}>刷新</Button>
      </div>
      {fromDate && toDate && fromDate > toDate && (
        <div style={{ marginBottom: 14 }}>
          <Notice tone="warning">开始日期（{fromDate}）晚于结束日期（{toDate}），请调整筛选范围。</Notice>
        </div>
      )}

      <Card padded={false}>
        <DataTable
          loading={loading && !data}
          rows={orders}
          rowKey="id"
          columns={columns}
          rowClassName={o => selected.includes(o.order_number) && s.rowSelected}
          onRowClick={o => router.push(`/admin/orders/${encodeURIComponent(o.order_number)}`)}
          empty={<EmptyState icon={tab === 'to_ship' ? 'check' : 'package'}
            title={filtered ? '没有找到匹配的订单' : tab === 'to_ship' ? '没有待发货的订单' : '这里还没有订单'}
            text={tab === 'to_ship' && !filtered ? '新订单付款后会出现在这里' : null} />}
        />
        <Pager page={page} totalPages={data?.totalPages} total={data?.total} unit="单" onChange={p => set({ page: p })} />
      </Card>
      </TabPanel>

      {preview && <Preview order={preview} close={() => setPreview(null)} />}
      <BatchShip open={batchOpen} orders={selectedOrders} onClose={() => setBatchOpen(false)}
        onDone={() => { setBatchOpen(false); setSelected([]); reload(); refreshCounts() }} />
    </div>
  )
}

// 批量发货：默认同一家快递，也支持单行覆写快递公司；逐单调用和单个发货完全相同的接口
function BatchShip({ open, orders, onClose, onDone }) {
  const toast = useToast()
  const [carrier, setCarrier] = useState(initialShipValue(null))
  const [rowCarriers, setRowCarriers] = useState({})
  const [numbers, setNumbers] = useState({})
  const [running, setRunning] = useState(false)
  const [results, setResults] = useState({})

  useEffect(() => { if (open) { setNumbers({}); setRowCarriers({}); setResults({}) } }, [open])

  const defaultCarrier = carrierName(carrier)
  const carrierFor = orderNumber => (rowCarriers[orderNumber] || '').trim() || defaultCarrier

  async function run() {
    setRunning(true)
    let ok = 0
    for (const o of orders) {
      const n = (numbers[o.order_number] || '').trim()
      if (!n || results[o.order_number]?.ok) continue
      const name = carrierFor(o.order_number)
      if (!name) {
        setResults(r => ({ ...r, [o.order_number]: { ok: false, error: '请填写快递公司' } }))
        continue
      }
      try {
        const res = await api('/api/admin/ship', {
          method: 'POST',
          body: { orderNumber: o.order_number, trackingNumber: n, carrier: name, trackingUrl: trackingUrlFor(name, n) },
        })
        ok++
        setResults(r => ({ ...r, [o.order_number]: { ok: true, emailSent: res.emailSent !== false, historySaved: res.historySaved !== false } }))
      } catch (e) {
        setResults(r => ({ ...r, [o.order_number]: { ok: false, error: e.message } }))
      }
    }
    setRunning(false)
    if (ok > 0) toast.success(`已发货 ${ok} 单`)
  }

  const filled = orders.filter(o => (numbers[o.order_number] || '').trim() && !results[o.order_number]?.ok).length
  const anySucceeded = orders.some(o => results[o.order_number]?.ok)
  const allDone = orders.length > 0 && orders.every(o => results[o.order_number]?.ok)
  const closeHandler = anySucceeded ? onDone : onClose

  return (
    <Modal open={open} title={`批量发货（${orders.length} 单）`} onClose={running ? undefined : closeHandler} width={660}
      footer={allDone
        ? <Button variant="primary" onClick={onDone}>完成</Button>
        : <>
            <Button onClick={closeHandler} disabled={running}>{anySucceeded ? '关闭并刷新' : '取消'}</Button>
            <Button variant="primary" icon="truck" loading={running} disabled={!filled || !defaultCarrier} onClick={run}>
              发货并通知顾客（{filled} 单）
            </Button>
          </>}>
      <div className={s.stack}>
        <CarrierSelect value={carrier} onChange={setCarrier} />
        <div>
          {orders.map(o => {
            const r = results[o.order_number]
            return (
              <div key={o.order_number} className={s.batchRow}>
                <div className={s.batchOrder}>
                  <div className={s.mono}>{o.order_number}</div>
                  <div className={s.cellSub}>{o.shipping_name} · {[o.shipping_city, o.shipping_state].filter(Boolean).join(' ')}</div>
                  {r && <div style={{ fontSize: 12, marginTop: 2 }} className={r.ok ? s.textSuccess : s.textDanger}>
                    {r.ok ? (r.emailSent ? '已发货，已通知顾客' : '已发货，但通知邮件没发出去') : r.error}
                  </div>}
                  {r?.ok && r.historySaved === false && <div className={s.textDanger} style={{ fontSize: 12 }}>发货信息已保存，物流历史未保存；无需重复发货</div>}
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', flex: '1 1 260px' }}>
                  <Input size="sm" aria-label={`${o.order_number} 快递单号`} placeholder="快递单号" value={numbers[o.order_number] || ''} disabled={r?.ok || running}
                    style={{ flex: '1 1 140px' }}
                    onChange={e => setNumbers(m => ({ ...m, [o.order_number]: e.target.value }))} />
                  <Input size="sm" aria-label={`${o.order_number} 快递公司覆写`} placeholder={defaultCarrier || '快递公司'} value={rowCarriers[o.order_number] || ''} disabled={r?.ok || running}
                    style={{ flex: '0 1 115px' }}
                    onChange={e => setRowCarriers(m => ({ ...m, [o.order_number]: e.target.value }))} />
                </div>
              </div>
            )
          })}
        </div>
        <div className={s.fieldHint}>没填单号的订单会跳过，保持“待发货”；右侧快递公司留空则沿用上方默认快递。</div>
      </div>
    </Modal>
  )
}

function Preview({ order, close }) {
  const toast = useToast()
  const erased = isErased(order)
  const address = [order.shipping_name, order.shipping_line1, order.shipping_line2, order.shipping_city,
    order.shipping_state, order.shipping_postcode, order.shipping_country].filter(Boolean).join('\n')
  async function copy(value) {
    try {
      await navigator.clipboard.writeText(value)
      toast.success('已复制')
    } catch { toast.error('无法访问剪贴板，请长按或选中文字复制') }
  }
  const rateText = fxRateLabel(order)
  return <Modal drawer open title={order.order_number} onClose={close} footer={
    <ButtonLink variant="primary" href={'/admin/orders/' + encodeURIComponent(order.order_number)}>查看完整订单</ButtonLink>}>
    <div className={s.stack}>
      <div><Badge tone={ORDER_STATUS[order.status]?.tone}>{ORDER_STATUS[order.status]?.label || order.status}</Badge>　{orderDualMoney(order, 'total')} · {order.payment_method || '—'}</div>
      {rateText && <div className={s.cellSub}>结算汇率：{rateText}</div>}
      <div>{date(order.created_at)} 下单</div>
      <Card title="商品">{order.item_summary || '无商品明细'}</Card>
      {erased ? <Notice>客户资料已删除</Notice> : <>
        <Card title="收货信息" actions={address && <Button size="sm" icon="copy" onClick={() => copy(address)}>复制地址</Button>}>
          <div style={{whiteSpace:'pre-line'}}>{address || '暂无地址'}</div>
          <div className={s.cellSub}>{order.customer_email}</div>
        </Card>
        {order.tracking_number && <Card title={order.tracking_carrier || '物流'} actions={<Button size="sm" icon="copy" onClick={() => copy(order.tracking_number)}>复制单号</Button>}>
          {order.tracking_number}
        </Card>}
      </>}
    </div>
  </Modal>
}
