'use client'
// 订单详情：有自己的网址（刷新不丢、能发给别人），顶部固定的操作栏只显示当前状态下该做的事。
import { useCallback, useEffect, useState } from 'react'
import EmailDeliveryStatus from '../EmailDeliveryStatus'
import { orderCostReport } from '../../lib/profit'
import { api } from '../../lib/api'
import { money, dateTime, orderCurrency, hasForeignSettlement, orderSettledMoney, orderDualMoney, fxRateLabel, minorCurrencyMoney } from '../../lib/format'
import { ORDER_STATUS, ORDER_TABS, CAN } from '../../lib/status'
import { isErased } from '../../lib/erasure'
import { useAdminCounts } from '../../shell/AdminCounts'
import {
  PageHeader, Card, Badge, Button, ButtonLink, Modal, ConfirmDialog, Field, Input, Textarea, Checkbox,
  Notice, SkeletonRows, Segmented, useUnsavedWarning, useToast, styles as s, cx,
} from '../../ui'
import ShipFields, { initialShipValue, carrierName, shipValueValid } from './ShipFields'
import { carrierKey } from '../../../lib/tracking-parcels'

import { EMAIL_KIND } from '../../lib/email-kinds'

function isMetreItem(item) {
  if (item?.unit === 'm') return true
  if (/\bcontinuous cut\b/i.test(String(item?.sku_description || ''))) return true
  const qty = Number(item?.quantity)
  return Number.isFinite(qty) && !Number.isInteger(qty)
}

function formatQtyNum(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return '0'
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100)
}

function itemsCountSummary(items) {
  let pieces = 0
  let tenths = 0
  for (const it of items || []) {
    const q = Number(it?.quantity) || 0
    if (isMetreItem(it)) tenths += Math.round(q * 100)
    else pieces += q
  }
  const parts = []
  if (pieces > 0) parts.push(`${formatQtyNum(pieces)} 件`)
  if (tenths > 0) parts.push(`${formatQtyNum(tenths / 100)} 米`)
  return parts.join(' · ') || '0 件'
}

function formatRefundRecord(r) {
  const amt = minorCurrencyMoney(r.amount_pence, r.currency || 'GBP', r.provider === 'paypal' ? 'paypal' : 'stripe')
  return `${r.provider || ''} ${amt}${r.full_refund ? '（全额）' : '（部分）'}${r.created_at ? ` · ${dateTime(r.created_at)}` : ''}`.trim()
}

function backHref(status) {
  const tab = ORDER_TABS.find(t => t.statuses?.includes(status))?.key
  return `/admin/orders${tab ? `?tab=${tab}` : ''}`
}

export default function OrderDetail({ number }) {
  const toast = useToast()
  const { refresh: refreshCounts } = useAdminCounts()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [modal, setModal] = useState(null) // 'ship' | 'refund' | 'cancel' | 'resend' | 'deliver'
  const [resending, setResending] = useState(false)
  const [delivering, setDelivering] = useState(false)

  async function copyText(value, label) {
    try {
      await navigator.clipboard.writeText(value)
      toast.success(`${label}已复制`)
    } catch {
      toast.error('复制失败，请手动选择')
    }
  }

  const load = useCallback(async () => {
    try {
      setData(await api(`/api/admin/orders?number=${encodeURIComponent(number)}`))
      setError('')
    } catch (e) { setError(e.message) }
  }, [number])
  useEffect(() => { load() }, [load])

  if (error) return <div><PageHeader title={number} back="/admin/orders" /><Notice tone="danger">{error}</Notice></div>
  if (!data) return <div><PageHeader title={number} back="/admin/orders" /><Card><SkeletonRows rows={6} /></Card></div>

  const { order, items, events, emails, disputes = [], refunds = [], refundRequest = null } = data
  const st = ORDER_STATUS[order.status] || { label: order.status, tone: 'neutral' }
  const done = () => { setModal(null); load(); refreshCounts() }
  const erased = isErased(order) // 客户已删除：没有联系方式了，不显示发邮件这类操作
  const foreign = hasForeignSettlement(order)
  const settledCurr = orderCurrency(order)
  const rateText = fxRateLabel(order)
  const hasDiscount = parseFloat(order.discount_gbp) > 0 || parseFloat(order.settlement_discount) > 0
  const isFreeShipping = foreign
    ? parseFloat(order.settlement_shipping || 0) === 0
    : parseFloat(order.shipping_gbp || 0) === 0

  return (
    <div>
      <PageHeader
        back={backHref(order.status)}
        title={<span className={s.mono} style={{ fontSize: 20 }}>{order.order_number}</span>}
        subtitle={<span style={{ display: 'inline-flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <Badge tone={st.tone}>{st.label}</Badge>
          {foreign && <Badge tone="info">{settledCurr}</Badge>}
          <span>{dateTime(order.created_at)} 下单</span>
          <span>· {String(order.payment_method || '').toUpperCase() || '—'}</span>
        </span>}
      />

      <div className={s.actionBar}>
        {order.status === 'paid' && <Button variant="primary" icon="truck" onClick={() => setModal('ship')}>发货</Button>}
        {order.status === 'shipped' && <Button variant="primary" icon="check" onClick={() => setModal('deliver')}>确认已送达</Button>}
        {order.status === 'shipped' && <Button icon="edit" onClick={() => setModal('ship')}>修改快递信息</Button>}
        {(order.status === 'paid' || order.status === 'shipped') && (
          <Button icon="printer" onClick={() => window.open(`/admin/orders/print?numbers=${encodeURIComponent(order.order_number)}`, '_blank')}>打印装箱单</Button>
        )}
        {!erased && <ButtonLink icon="mail" href={`/admin/marketing?tab=email&order=${encodeURIComponent(order.order_number)}`}>给顾客发邮件</ButtonLink>}
        {!erased && CAN.resend(order.status) && <Button variant="ghost" icon="send" onClick={() => setModal('resend')}>重发确认邮件</Button>}
        {!erased && ['shipped', 'delivered'].includes(order.status) && order.tracking_number && order.tracking_carrier && (
          <Button variant="ghost" icon="send" onClick={() => setModal('resend-shipping')}>重发发货通知</Button>
        )}
        <span style={{ flex: 1 }} />
        {CAN.refund(order.status) && <Button variant="dangerGhost" icon="refund" onClick={() => setModal('refund')}>退款</Button>}
        {CAN.cancel(order.status) && <Button variant="dangerGhost" icon="x" onClick={() => setModal('cancel')}>取消订单</Button>}
      </div>

      {erased && (
        <Notice tone="info" style={{ marginBottom: 16 }}>这位客户已经删除，订单上的姓名、邮箱、地址和电话已抹去。金额和商品保留作财务记录。</Notice>
      )}
      {order.status === 'pending' && (
        <Notice tone="info" style={{ marginBottom: 16 }}>顾客还没有付款，不需要发货。顾客完成付款后这单会自动变成“待发货”。</Notice>
      )}
      {disputes.length > 0 && (
        <Notice tone="danger" style={{ marginBottom: 16 }}>
          支付平台已对这笔订单发起争议：
          {disputes.map(d => ` ${d.provider} ${d.status}${d.evidence_due_by ? `（举证截止 ${dateTime(d.evidence_due_by)}）` : ''}`).join('；')}。
          请到支付平台提交证据；这里的订单状态不会自动改变。
        </Notice>
      )}
      {refunds.length > 0 && order.status !== 'refunded' && (
        <Notice tone="warning" style={{ marginBottom: 16 }}>
          支付平台已记录 {refunds.length} 笔退款（订单当前仍为“{st.label}”）：
          {refunds.map(r => formatRefundRecord(r)).join('；')}。继续退款前请先到支付平台核对剩余可退金额。
        </Notice>
      )}

      <div className={s.split}>
        <div className={s.stack}>
          <Card title="商品" subtitle={itemsCountSummary(items)}>
            {items.length === 0
              ? <Notice tone="warning">这单没有商品明细（写入失败或数据缺失），发货前请到支付后台核对顾客买了什么。</Notice>
              : items.map(it => {
                const metre = isMetreItem(it)
                const qtyText = formatQtyNum(it.quantity)
                return (
                <div key={it.id} className={s.itemRow}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    {it.internal_name && (
                      <div className={s.cellMain}>
                        {it.internal_name}{it.packing_width ? ` · ${it.packing_width}` : ''} × {qtyText}{metre ? ' 米' : ''}
                      </div>
                    )}
                    <div className={it.internal_name ? s.cellSub : s.cellMain}>{it.product_name}</div>
                    {it.sku_description && <div className={s.cellSub}>{it.sku_description}</div>}
                  </div>
                  <div className={s.num} style={{ color: 'var(--text-2)' }}>
                    {money(it.unit_price_gbp)}{metre ? '/米' : ''} × {qtyText}{metre ? ' 米' : ''}
                  </div>
                  <div className={s.num} style={{ width: 80, textAlign: 'right', fontWeight: 500 }}>{money(it.line_total_gbp)}</div>
                </div>
                )
              })}
            <div className={s.totals} style={{ marginTop: 10 }}>
              <div><span className={s.muted}>小计</span><span className={s.num}>{foreign ? orderDualMoney(order, 'subtotal') : money(order.subtotal_gbp)}</span></div>
              {hasDiscount && <div><span className={s.muted}>折扣</span><span className={cx(s.num, s.textSuccess)}>−{foreign ? orderDualMoney(order, 'discount') : money(order.discount_gbp)}</span></div>}
              <div><span className={s.muted}>运费</span><span className={s.num}>{isFreeShipping ? '免运费' : (foreign ? orderDualMoney(order, 'shipping') : money(order.shipping_gbp))}</span></div>
              <div className={s.totalGrand}><span>合计</span><span className={s.num}>{foreign ? orderSettledMoney(order, 'total') : money(order.total_gbp)}</span></div>
              {foreign && (
                <div>
                  <span className={s.muted}>英镑记账基准{rateText ? `（${rateText}）` : ''}</span>
                  <span className={cx(s.num, s.muted)}>{money(order.total_gbp)}</span>
                </div>
              )}
            </div>
          </Card>

          {!erased && ['paid', 'shipped', 'delivered'].includes(order.status) &&
            <OrderProfit key={order.id} order={order} items={items} />}

          <Card title="进度">
            <Timeline order={order} events={events} emails={emails} refunds={refunds} refundRequest={refundRequest} />
          </Card>
        </div>

        <div className={s.stack}>
          {erased ? (
            <Card title="顾客">
              <dl className={s.kv}>
                <dt>姓名</dt><dd>{order.shipping_name}</dd>
                <dt>国家</dt><dd>{order.shipping_country || '—'}</dd>
              </dl>
            </Card>
          ) : (
            <Card title="顾客" actions={<ButtonLink size="sm" variant="ghost" href={`/admin/customers?email=${encodeURIComponent(order.customer_email)}`}>客户详情</ButtonLink>}>
              <dl className={s.kv}>
                <dt>姓名</dt><dd>{order.shipping_name || '—'}</dd>
                <dt>邮箱</dt><dd><a href={`mailto:${order.customer_email}`}>{order.customer_email}</a></dd>
                <dt>电话</dt><dd>{order.phone || '—'}</dd>
                <dt>收货地址</dt><dd><Address order={order} /></dd>
              </dl>
            </Card>
          )}

          {(order.tracking_number || order.tracking_carrier) && (
            <Card title="快递" actions={order.tracking_number && (
              <Button size="sm" variant="ghost" icon="copy" onClick={() => copyText(order.tracking_number, '快递单号')}>复制单号</Button>
            )}>
              <dl className={s.kv}>
                <dt>快递公司</dt><dd>{order.tracking_carrier || '—'}</dd>
                <dt>单号</dt><dd className={s.mono}>{order.tracking_number || '—'}</dd>
                {order.tracking_url && <><dt>追踪</dt><dd><a href={order.tracking_url} target="_blank" rel="noopener noreferrer">打开追踪页面 ↗</a></dd></>}
              </dl>
            </Card>
          )}

          <Card title="付款" actions={order.payment_intent_id && (
            <Button size="sm" variant="ghost" icon="copy" onClick={() => copyText(order.payment_intent_id, '付款编号')}>复制编号</Button>
          )}>
            <dl className={s.kv}>
              <dt>方式</dt><dd>{order.payment_method || '—'}</dd>
              <dt>结算币种</dt><dd>{settledCurr}</dd>
              <dt>实付金额</dt><dd className={s.num}>{orderDualMoney(order, 'total')}</dd>
              {rateText && <><dt>下单汇率</dt><dd className={s.mono} style={{ fontSize: 12 }}>{rateText}</dd></>}
              <dt>付款编号</dt><dd className={s.mono} style={{ fontSize: 12, overflowWrap: 'anywhere' }}>{order.payment_intent_id || '—'}</dd>
              {order.cancel_reason && <><dt>取消原因</dt><dd>{order.cancel_reason}</dd></>}
              {order.refund_reason && <><dt>退款原因</dt><dd>{order.refund_reason}</dd></>}
            </dl>
          </Card>

          <NoteCard order={order} onSaved={load} />
        </div>
      </div>

      {modal === 'ship' && <ShipModal order={order} onClose={() => setModal(null)} onDone={done} />}
      {modal === 'refund' && <RefundModal order={order} items={items} refunds={refunds} onClose={() => setModal(null)} onDone={done} />}
      {modal === 'cancel' && <CancelModal order={order} onClose={() => setModal(null)} onDone={done} />}
      <ConfirmDialog open={modal === 'resend'} title="重新发送订单确认邮件"
        message={`将重新发送订单确认邮件给 ${order.customer_email}。`} confirmLabel="发送" loading={resending}
        onCancel={() => setModal(null)}
        onConfirm={async () => {
          if (resending) return
          setResending(true)
          try { await api('/api/admin/resend-order-email', { method: 'POST', body: { orderId: order.id } }); toast.success('确认邮件已重新发送'); done() }
          catch (e) { toast.error('发送失败：' + e.message) }
          finally { setResending(false) }
        }} />
      <ConfirmDialog open={modal === 'resend-shipping'} title="重发发货通知"
        message={`将使用订单中保存的物流信息，发送发货通知给 ${order.customer_email}。`} confirmLabel="发送" loading={resending}
        onCancel={() => setModal(null)}
        onConfirm={async () => {
          if (resending) return
          setResending(true)
          try {
            await api('/api/admin/resend-shipping-email', { method: 'POST', body: { orderId: order.id } })
            toast.success('发货通知已重新发送')
            done()
          } catch (e) { toast.error('发送失败：' + e.message) }
          finally { setResending(false) }
        }} />
      <ConfirmDialog open={modal === 'deliver'} title="确认已送达" confirmLabel="确认送达" loading={delivering}
        message="物流没有自动回传签收时，用这个手动把订单标记为已送达。"
        onCancel={() => { if (!delivering) setModal(null) }}
        onConfirm={async () => {
          if (delivering) return
          setDelivering(true)
          try {
            const res = await api('/api/admin/orders', { method: 'PATCH', body: { id: order.id, action: 'deliver' } })
            toast.success('已标记为送达')
            if (res.historySaved === false) toast.error('送达状态已保存，但物流历史记录未保存，请核对；无需重复确认送达')
            done()
          }
          catch (e) { toast.error(e.message) }
          finally { setDelivering(false) }
        }} />
    </div>
  )
}

function Address({ order }) {
  const toast = useToast()
  const lines = [order.shipping_name, order.shipping_line1, order.shipping_line2, [order.shipping_city, order.shipping_state, order.shipping_postcode].filter(Boolean).join(' '), order.shipping_country].filter(Boolean)
  return (
    <div>
      {lines.slice(1).map((l, i) => <div key={i}>{l}</div>)}
      <Button size="sm" variant="ghost" icon="copy" style={{ marginTop: 6, marginLeft: -10 }}
        onClick={async () => {
          try { await navigator.clipboard.writeText(lines.join('\n')); toast.success('地址已复制') }
          catch { toast.error('复制失败，请手动选择') }
        }}>复制地址</Button>
    </div>
  )
}

function Timeline({ order, events, emails, refunds = [], refundRequest = null }) {
  const parcelKey = (number, carrier) => `${String(number || '').trim()}|${carrierKey(carrier)}`
  const currentParcel = parcelKey(order.tracking_number, order.tracking_carrier)
  const refundedAt = refundRequest?.completed_at || refunds.find(r => r.full_refund)?.created_at || refunds[0]?.created_at || null
  const steps = [
    { at: order.created_at, title: '下单' },
    order.paid_at && { at: order.paid_at, title: '付款成功' },
    order.shipped_at && { at: order.shipped_at, title: `已发货${order.tracking_carrier ? ` · ${order.tracking_carrier}` : ''}` },
    // Only the current parcel's dispatch/delivery checkpoints duplicate the
    // order-level steps above. Old parcels keep every checkpoint, with carrier
    // and tracking number in the meta line, so operators can still audit them.
    ...(events || []).filter(e => {
      const sameParcel = !String(e.tracking_number || '').trim() ||
        parcelKey(e.tracking_number, e.carrier) === currentParcel
      return !sameParcel || (e.status !== 'Dispatched' && e.status !== 'Delivered')
    }).map(e => ({
      at: e.event_time,
      title: e.message || e.status,
      meta: [e.carrier, e.tracking_number, e.location].filter(Boolean).join(' · '),
    })),
    order.delivered_at && { at: order.delivered_at, title: '已送达' },
    order.cancelled_at && { at: order.cancelled_at, title: '订单已取消', meta: order.cancel_reason },
    ...(refunds || []).filter(r => !r.full_refund).map(r => ({
      at: r.created_at,
      title: `部分退款 · ${minorCurrencyMoney(r.amount_pence, r.currency || 'GBP', r.provider === 'paypal' ? 'paypal' : 'stripe')}`,
      meta: [r.provider, r.refund_id].filter(Boolean).join(' · '),
    })),
    order.status === 'refunded' && { at: refundedAt, title: '已退款', meta: order.refund_reason },
    ...(emails || []).map(m => ({ at: m.created_at, title: `${EMAIL_KIND[m.kind] || m.kind}${m.status === 'failed' ? '（发送失败）' : ''}`, meta: m.status === 'failed' ? m.error : m.to_email, failed: m.status === 'failed', email: m })),
  ].filter(Boolean).sort((a, b) => (a.at ? new Date(a.at) : Infinity) - (b.at ? new Date(b.at) : Infinity))

  return (
    <ul className={s.timeline}>
      {steps.map((st, i) => (
        <li key={st.email?.id || i} className={cx(!st.email && s.timelineDone)}>
          <div className={cx(s.timelineTitle, st.failed && s.textDanger)}>{st.title}</div>
          <div className={s.timelineMeta}>{st.at ? dateTime(st.at) : ''}{st.meta ? `${st.at ? ' · ' : ''}${st.meta}` : ''}</div>
          {st.email && !st.failed && <EmailDeliveryStatus mail={st.email} />}
        </li>
      ))}
    </ul>
  )
}

function NoteCard({ order, onSaved }) {
  const toast = useToast()
  const [text, setText] = useState(order.notes || '')
  const [saving, setSaving] = useState(false)
  useEffect(() => { setText(order.notes || '') }, [order.notes])
  const dirty = (text || '') !== (order.notes || '')
  useUnsavedWarning(dirty)
  return (
    <Card title="内部备注" subtitle="只有后台能看到，顾客看不到">
      <Textarea disabled={saving} maxLength={4000} value={text} onChange={e => setText(e.target.value)} placeholder="比如：顾客要求周五前寄出、包装加一张卡片…" style={{ minHeight: 80 }} />
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 10 }}>
        <Button size="sm" variant={dirty ? 'primary' : 'secondary'} disabled={!dirty} loading={saving}
          onClick={async () => {
            setSaving(true)
            try { await api('/api/admin/orders', { method: 'PATCH', body: { id: order.id, action: 'note', notes: text } }); toast.success('备注已保存'); onSaved() }
            catch (e) { toast.error('保存失败：' + e.message) }
            setSaving(false)
          }}>保存备注</Button>
      </div>
    </Card>
  )
}

function ShipModal({ order, onClose, onDone }) {
  const toast = useToast()
  const [value, setValue] = useState(() => initialShipValue(order))
  const [saving, setSaving] = useState(false)
  const editing = order.status === 'shipped'
  const [skipEmail, setSkipEmail] = useState(false)
  return (
    <Modal open title={editing ? '修改快递信息' : '发货'} onClose={saving ? undefined : onClose}
      footer={<>
        <Button onClick={onClose} disabled={saving}>取消</Button>
        <Button variant="primary" icon="truck" loading={saving} disabled={!shipValueValid(value)}
          onClick={async () => {
            setSaving(true)
            try {
              const res = await api('/api/admin/ship', { method: 'POST', body: {
                orderNumber: order.order_number, trackingNumber: value.trackingNumber.trim(),
                carrier: carrierName(value), trackingUrl: value.trackingUrl.trim(),
                ...(editing && skipEmail ? { skipEmail: true } : {}),
              } })
              if (res.emailSkipped === 'erased') toast.success(editing ? '快递信息已更新（客户资料已删除，未发送邮件）' : '已发货（客户资料已删除，未发送邮件）')
              else if (res.emailSent === false) toast.error('已标记发货，但通知邮件没发出去。可使用「重发发货通知」重试。')
              else toast.success(editing ? (skipEmail ? '快递信息已更新（未重发邮件）' : '快递信息已更新，已重新通知顾客') : '已发货，已通知顾客')
              if (res.historySaved === false) toast.error('发货信息已保存，但物流历史记录未保存，请核对；无需重复发货')
              onDone()
            } catch (e) { toast.error('发货失败：' + e.message); setSaving(false) }
          }}>{editing ? (skipEmail ? '仅保存修改' : '保存并通知顾客') : '发货并通知顾客'}</Button>
      </>}>
      <p className={s.muted} style={{ marginTop: 0, fontSize: 13 }}>保存后系统会自动给顾客发一封发货通知邮件，里面带快递单号和追踪链接。</p>
      <ShipFields value={value} onChange={setValue} />
      {editing && (
        <div style={{ marginTop: 12 }}>
          <Checkbox checked={skipEmail} onChange={setSkipEmail}>仅更新快递信息，不重新发送发货通知邮件</Checkbox>
        </div>
      )}
    </Modal>
  )
}

function RefundModal({ order, items = [], refunds = [], onClose, onDone }) {
  const toast = useToast()
  const canAuto = order.payment_method === 'stripe'
  const [mode, setMode] = useState(canAuto ? 'auto' : 'manual')
  const [reason, setReason] = useState('')
  const [customerNote, setCustomerNote] = useState('')
  // 还没发货的，货还在手上，默认把库存加回去；已发出的默认不加
  const [restock, setRestock] = useState(order.status === 'paid')
  const [confirmedAuto, setConfirmedAuto] = useState(false)
  const [saving, setSaving] = useState(false)
  const refundAmountLabel = orderDualMoney(order, 'total')
  return (
    <Modal open title="退款" onClose={saving ? undefined : onClose}
      footer={<>
        <Button onClick={onClose} disabled={saving}>取消</Button>
        <Button variant="danger" loading={saving} disabled={mode === 'auto' && !confirmedAuto} onClick={async () => {
          setSaving(true)
          try {
            const res = await api('/api/admin/refund', { method: 'POST', body: { orderId: order.id, reason, customerNote, manual: mode === 'manual', restock } })
            if (res.success === false) { toast.error(res.error); if (res.needsManual) setMode('manual'); setSaving(false); return }
            const restockedCount = Number(res.restocked?.ok)
            const hasFractionalQuantity = items.some(item => isMetreItem(item))
            const unit = hasFractionalQuantity || (Number.isFinite(restockedCount) && !Number.isInteger(restockedCount)) ? '米' : '件'
            toast.success(`已退款${res.restocked ? `，已加回 ${res.restocked.ok} ${unit}库存` : ''}`)
            if (res.restocked?.failed) toast.error(`有 ${res.restocked.failed} 个 SKU 的库存没能加回，请到商品里手动调整`)
            onDone()
          } catch (e) { toast.error('退款失败：' + e.message); setSaving(false) }
        }}>{mode === 'auto' ? `确认退款 ${refundAmountLabel}` : '标记为已退款'}</Button>
      </>}>
      <div className={s.stack}>
        {refunds.length > 0 && (
          <Notice tone="danger">
            注意：该订单在支付平台已有 {refunds.length} 笔退款记录（{refunds.map(r => formatRefundRecord(r)).join('；')}），请先核对剩余金额，避免重复退款。
          </Notice>
        )}
        <Field label="退款方式" group>
          <Segmented value={mode} onChange={next => { setMode(next); setConfirmedAuto(false) }} options={[
            ...(canAuto ? [{ value: 'auto', label: '通过 Stripe 自动退款' }] : []),
            { value: 'manual', label: '我已在支付后台手动退款' },
          ]} />
        </Field>
        {mode === 'auto'
          ? <Notice tone="warning">会立即通过 Stripe 把 {refundAmountLabel} 全额退给顾客，不能撤销。</Notice>
          : <Notice tone="info">
              {order.payment_method === 'paypal' ? 'PayPal 订单需要先在 PayPal 后台退款。' : '请先在支付后台完成退款。'}
              这里只把订单记录为“已退款”，不会再动钱。
            </Notice>}
        <Field label="内部退款原因（可选，仅后台可见，不会发给顾客）">
          <Textarea value={reason} onChange={e => setReason(e.target.value)} placeholder="比如：顾客取消、商品缺货…" style={{ minHeight: 64 }} />
        </Field>
        <Field label="发给顾客的英文说明（可选，会显示在退款通知邮件中）">
          <Textarea value={customerNote} onChange={e => setCustomerNote(e.target.value)} placeholder="Optional English note shown in the customer's refund email…" style={{ minHeight: 64 }} />
        </Field>
        <Checkbox checked={restock} onChange={setRestock}>把这单的商品数量加回库存（货没寄出或已退回时勾选）</Checkbox>
        {mode === 'auto' && (
          <Checkbox checked={confirmedAuto} onChange={setConfirmedAuto}>
            我已核对订单 {order.order_number} 与金额 {refundAmountLabel}，确认立即通过 Stripe 全额退款
          </Checkbox>
        )}
      </div>
    </Modal>
  )
}

function CancelModal({ order, onClose, onDone }) {
  const toast = useToast()
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  return (
    <Modal open title="取消订单" onClose={saving ? undefined : onClose}
      footer={<>
        <Button onClick={onClose} disabled={saving}>返回</Button>
        <Button variant="danger" loading={saving} onClick={async () => {
          setSaving(true)
          try { await api('/api/admin/orders', { method: 'PATCH', body: { id: order.id, action: 'cancel', reason } }); toast.success('订单已取消'); onDone() }
          catch (e) { toast.error(e.message); setSaving(false) }
        }}>确认取消</Button>
      </>}>
      <div className={s.stack}>
        <p style={{ margin: 0, color: 'var(--text-2)' }}>这单还没付款，取消后不会产生任何扣款或退款。</p>
        <Notice tone="warning">如果顾客的付款页面还开着、之后又付了款，这单会保持“已取消”，需要你手动核对。</Notice>
        <Field label="取消原因（可选）">
          <Textarea value={reason} onChange={e => setReason(e.target.value)} style={{ minHeight: 70 }} />
        </Field>
      </div>
    </Modal>
  )
}

function OrderProfit({ order, items }) {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(false)
  const [freight, setFreight] = useState('')
  const [fee, setFee] = useState('')
  const toast = useToast()
  const saved = data?.captured
  const dirty = !!saved && (freight !== String(saved.actual_shipping ?? '') || fee !== String(saved.actual_fee ?? ''))
  useUnsavedWarning(dirty)
  async function calculate(save = false) {
    if (!save && dirty && !window.confirm('放弃未保存的费用？')) return
    setLoading(true)
    try {
      const next = save ? { ...data, ...await api('/api/admin/profit', {
        method: 'PATCH', body: { orderId: order.id, revision: saved.revision, freight, fee },
      }) } : await api('/api/admin/profit?order=' + encodeURIComponent(order.id), { cache: 'no-store' })
      setData(next)
      setFreight(String(next.captured?.actual_shipping ?? ''))
      setFee(String(next.captured?.actual_fee ?? ''))
      if (save) toast.success('本单费用已保存，原始快照保留')
    } catch (err) { toast.error(err.message) }
    finally { setLoading(false) }
  }
  const result = data && orderCostReport(order, items, data.model, saved)
  const display = (a, b, format) => a === b ? format(a) : format(a) + ' 至 ' + format(b)
  return <Card title="预计订单利润" subtitle="按折后含运费总额计算，未计税费、广告、退款和汇兑损益。">
    {result && <Notice>{result.basis}{saved && ' · ' + dateTime(saved.captured_at)}
      {saved?.actual_shipping != null && ' · 已用实际物流费'}{saved?.actual_fee != null && ' · 已用实际手续费'}</Notice>}
    {result?.error && <Notice tone="warning">{result.error}</Notice>}
    {result?.low != null && <div className={s.stack}>
      <div>商品成本 ¥{result.purchase.toFixed(2)} · {result.usa ? '美国物流' : '普通地区物流'}</div>
      <div><Badge tone={result.low < 0 ? 'danger' : 'success'}>{display(result.low, result.high, v => '¥' + v.toFixed(2))}</Badge>
        {'  利润率 ' + display(result.minMargin, result.maxMargin, v => v.toFixed(1) + '%')}</div>
    </div>}
    {saved && <div className={s.grid2} style={{ marginBlock: 12 }}>
      <Field label="实际物流费（元）"><Input disabled={loading} inputMode="decimal" value={freight} placeholder="留空用预估" onChange={e => setFreight(e.target.value)} /></Field>
      <Field label="实际支付手续费合计（元）"><Input disabled={loading} inputMode="decimal" value={fee} placeholder="留空用预估" onChange={e => setFee(e.target.value)} /></Field>
    </div>}
    <div className={s.toolbar}>
      {dirty && <Button variant="primary" disabled={loading} onClick={() => calculate(true)}>保存费用并重算</Button>}
      <Button loading={loading} onClick={() => calculate()}>{result ? '重新载入' : '查看利润'}</Button>
      <ButtonLink href="/admin/profit">商品成本与利润</ButtonLink>
    </div>
  </Card>
}
