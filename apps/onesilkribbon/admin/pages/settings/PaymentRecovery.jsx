'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { api } from '../../lib/api'
import { date, minorCurrencyMoney, orderDualMoney } from '../../lib/format'
import { Card, Button, ButtonLink, Checkbox, ConfirmDialog, EmptyState, Notice, SkeletonRows, styles as s } from '../../ui'

const ROW = {
  display: 'flex', flexWrap: 'wrap', alignItems: 'center',
  justifyContent: 'space-between', gap: 12, padding: '12px 0',
  borderBottom: '1px solid var(--border)',
}

export default function PaymentRecovery() {
  const [data, setData] = useState(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [failed, setFailed] = useState(false)
  const [confirmRefund, setConfirmRefund] = useState(null)
  const [onlyPending, setOnlyPending] = useState(false)

  async function load() {
    setData(await api('/api/admin/payment-recovery', { cache: 'no-store' }))
  }
  useEffect(() => { load().catch(err => { setFailed(true); setMessage(err.message) }) }, [])

  async function refresh() {
    setRefreshing(true); setMessage(''); setFailed(false)
    try { await load() }
    catch (err) { setFailed(true); setMessage(err.message) }
    finally { setRefreshing(false) }
  }

  async function recover(orderNumber) {
    setBusy(true); setFailed(false); setMessage('正在核对付款记录…')
    try {
      const result = await api('/api/admin/payment-recovery', { method: 'POST', body: { orderNumber } })
      setMessage((result.pending ? '付款链接仍有效，库存预留已保留：' : '处理完成：') + orderNumber)
      await load()
    } catch (err) { setFailed(true); setMessage(err.message) }
    finally { setBusy(false) }
  }

  async function retryAlert(row) {
    setBusy(true); setFailed(false); setMessage('正在重发争议通知…')
    try {
      const result = await api('/api/admin/payment-recovery', {
        method: 'POST',
        body: { provider: row.provider, disputeId: row.dispute_id },
      })
      if (result.sent) setMessage('争议通知已发送：' + row.dispute_id)
      else if (result.already) setMessage('这条争议状态的通知已经发送过：' + row.dispute_id)
      else { setFailed(true); setMessage(result.error || '争议通知仍未发送成功') }
      await load()
    } catch (err) {
      setFailed(true)
      setMessage(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function retryRefund(row) {
    if (!row) return
    setBusy(true); setFailed(false); setMessage('正在处理退款…')
    try {
      const result = await api('/api/admin/refund', {
        method: 'POST',
        body: {
          orderId: row.order_id,
          reason: row.reason || '后台重试退款',
          manual: !!row.manual,
          restock: !!row.restock,
        },
      })
      if (result?.success === false) {
        setFailed(true)
        setMessage(result.error || '退款尚未完成，请稍后重试')
      } else {
        setMessage('退款处理完成：' + (row.orders?.order_number || row.order_id))
      }
      await load()
    } catch (err) {
      setFailed(true)
      setMessage(err.message)
    } finally {
      setBusy(false)
      setConfirmRefund(null)
    }
  }

  const groups = [
    ['待恢复付款', data?.receipts],
    ['待发送通知', data?.notifications],
    ['PayPal 待核对（可能尚未付款）', data?.pendingPayPal],
    ['Stripe 待核对（含链接创建异常）', data?.pendingStripe],
  ]
  const pendingRefunds = data?.pendingRefunds || []
  const unprocessedRefunds = data?.unprocessedRefunds || []
  const refundedWithoutRecord = data?.refundedWithoutRecord || []
  const refundStateMismatches = data?.refundStateMismatches || []
  const disputes = data?.disputes || []
  const totalIssues = [
    ...(data?.receipts || []), ...(data?.notifications || []), ...(data?.pendingPayPal || []), ...(data?.pendingStripe || []),
    ...pendingRefunds, ...unprocessedRefunds, ...refundedWithoutRecord, ...refundStateMismatches, ...disputes,
  ].length
  const showCard = rows => !onlyPending || !data || (rows && rows.length > 0)

  return <div className="payment-recovery">
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 16 }}>
      <p style={{ margin: 0 }}>核对已有付款并补齐订单、库存和通知；不会发起新的扣款。</p>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        {data && <Checkbox checked={onlyPending} onChange={setOnlyPending}>只看有待处理项（共 {totalIssues} 条）</Checkbox>}
        <Button icon="refresh" loading={refreshing} disabled={busy} onClick={refresh}>刷新记录</Button>
      </div>
    </div>
    <Notice>待处理类每组最多显示最早的 100 条。暂无记录表示当前列表没有待处理项，不代表已经核对所有历史付款。</Notice>
    {message && <div role="status" style={{ marginTop: 16 }}><Notice tone={failed ? 'danger' : 'info'}>{message}</Notice></div>}
    {data && onlyPending && totalIssues === 0 && (
      <Card style={{ marginTop: 20 }}>
        <EmptyState icon="check" title="当前所有分组均无待处理记录" text="取消勾选「只看有待处理项」可查看全部分组。" />
      </Card>
    )}

    {groups.map(([title, rows]) => showCard(rows) && <Card key={title} title={title}
      subtitle={rows ? `${rows.length} 条记录` : '正在读取…'} style={{ marginTop: 20 }}>
      {!data && !message && <SkeletonRows rows={2} />}
      {rows?.length === 0 && <EmptyState icon="check" title="暂无待处理记录" text="无需操作，有新记录时可在这里核对。" />}
      {rows?.map(row => <div key={row.payment_id || row.order_number} style={ROW}>
        <Link className={s.mono} style={{ overflowWrap: 'anywhere', minWidth: 0 }} href={`/admin/orders/${encodeURIComponent(row.order_number)}`}>{row.order_number}</Link>
        <Button disabled={busy || refreshing} onClick={() => recover(row.order_number)}>核对并恢复</Button>
      </div>)}
    </Card>)}

    {showCard(pendingRefunds) && <Card title="待处理退款" subtitle="后台发起但还没完成的退款；自动退款可以重试，手动退款可以补记" style={{ marginTop: 20 }}>
      {!data && !message && <SkeletonRows rows={2} />}
      {data && pendingRefunds.length === 0 && <EmptyState icon="check" title="没有待处理退款" />}
      {pendingRefunds.map(row => <div key={row.order_id} style={ROW}>
        <div style={{ minWidth: 0 }}>
          {row.orders?.order_number
            ? <Link className={s.mono} href={`/admin/orders/${encodeURIComponent(row.orders.order_number)}`}>{row.orders.order_number}</Link>
            : <span className={s.mono}>{row.order_id}</span>}
          <div style={{ color: 'var(--text-2)', fontSize: 13, marginTop: 4 }}>
            {row.manual ? '手动退款' : '自动退款'} · {row.provider_status || '处理中'}
            {row.orders?.total_gbp != null && ` · ${orderDualMoney(row.orders, 'total')}`}
            {` · ${date(row.created_at)}`}
          </div>
          {row.reason && <div style={{ color: 'var(--text-3)', fontSize: 12, marginTop: 2 }}>{row.reason}</div>}
        </div>
        <Button disabled={busy || refreshing} onClick={() => setConfirmRefund(row)}>
          {row.manual ? '补记退款' : '重试退款'}
        </Button>
      </div>)}
    </Card>}

    {showCard(unprocessedRefunds) && <Card title="支付平台退款待入账" subtitle="支付平台已经退款，本地还没确认处理；请先到支付平台核对" style={{ marginTop: 20 }}>
      {!data && !message && <SkeletonRows rows={2} />}
      {data && unprocessedRefunds.length === 0 && <EmptyState icon="check" title="没有待入账的退款" />}
      {unprocessedRefunds.map(row => <div key={`${row.provider}:${row.refund_id}`} style={ROW}>
        <div style={{ minWidth: 0 }}>
          <Link className={s.mono} href={`/admin/orders/${encodeURIComponent(row.order_number)}`}>{row.order_number}</Link>
          <div style={{ color: 'var(--text-2)', fontSize: 13, marginTop: 4 }}>
            {row.provider} · {minorCurrencyMoney(row.amount_pence, row.currency || 'GBP', row.provider)}
            {row.full_refund ? ' · 全额' : ' · 部分'} · {date(row.created_at)}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Button size="sm" disabled={busy || refreshing} onClick={() => recover(row.order_number)}>核对付款记录</Button>
          <ButtonLink size="sm" href={`/admin/orders/${encodeURIComponent(row.order_number)}`}>前往订单核对</ButtonLink>
        </div>
      </div>)}
    </Card>}

    {showCard(refundedWithoutRecord) && <Card title="已退款但无退款记录" subtitle="订单状态是已退款，但没有对应的退款记录；建议到支付平台核对" style={{ marginTop: 20 }}>
      {!data && !message && <SkeletonRows rows={2} />}
      {data && refundedWithoutRecord.length === 0 && <EmptyState icon="check" title="退款记录完整" />}
      {refundedWithoutRecord.map(row => <div key={row.id} style={ROW}>
        <div style={{ minWidth: 0 }}>
          <Link className={s.mono} href={`/admin/orders/${encodeURIComponent(row.order_number)}`}>{row.order_number}</Link>
          <div style={{ color: 'var(--text-2)', fontSize: 13, marginTop: 4 }}>
            {orderDualMoney(row, 'total')} · {row.payment_method || '未知支付方式'}
            {row.refund_reason ? ` · ${row.refund_reason}` : ''} · {date(row.created_at)}
          </div>
        </div>
        <ButtonLink size="sm" href={`/admin/orders/${encodeURIComponent(row.order_number)}`}>前往订单核对</ButtonLink>
      </div>)}
    </Card>}

    {showCard(refundStateMismatches) && <Card title="退款金额与订单状态不一致" subtitle="订单已标记退款，但本地退款证据未达到订单金额；请到支付平台核对，不要直接改回已付款" style={{ marginTop: 20 }}>
      {!data && !message && <SkeletonRows rows={2} />}
      {data && refundStateMismatches.length === 0 && <EmptyState icon="check" title="退款记录与订单状态一致" />}
      {refundStateMismatches.map(row => <div key={row.order_number} style={ROW}>
        <div style={{ minWidth: 0 }}>
          <Link className={s.mono} href={`/admin/orders/${encodeURIComponent(row.order_number)}`}>{row.order_number}</Link>
          <div style={{ color: 'var(--text-2)', fontSize: 13, marginTop: 4 }}>
            {orderDualMoney(row, 'total')} · {row.payment_method}
            {` · 已记录退款 ${minorCurrencyMoney(row.effective_refund_pence, row.settlement_currency || 'GBP', row.payment_method)}`}
            {row.refund_reason ? ` · ${row.refund_reason}` : ''} · {date(row.created_at)}
          </div>
        </div>
        <ButtonLink size="sm" href={`/admin/orders/${encodeURIComponent(row.order_number)}`}>前往订单核对</ButtonLink>
      </div>)}
    </Card>}

    {showCard(disputes) && <Card title="支付争议 / 拒付" subtitle="支付平台已发起争议；资金可能已被划走，请到支付平台提交证据" style={{ marginTop: 20 }}>
      {!data && !message && <SkeletonRows rows={2} />}
      {data && disputes.length === 0 && <EmptyState icon="check" title="没有支付争议" />}
      {disputes.map(row => <div key={`${row.provider}:${row.dispute_id}`} style={ROW}>
        <div style={{ minWidth: 0 }}>
          {row.order_number
            ? <Link className={s.mono} href={`/admin/orders/${encodeURIComponent(row.order_number)}`}>{row.order_number}</Link>
            : <span className={s.mono}>{row.dispute_id}</span>}
          <div style={{ color: 'var(--text-2)', fontSize: 13, marginTop: 4 }}>
            {row.provider} · {row.status}
            {row.amount_pence != null && ` · ${minorCurrencyMoney(row.amount_pence, row.currency || 'GBP', row.provider)}`}
            {row.evidence_due_by && ` · 举证截止 ${date(row.evidence_due_by)}`}
            {row.resolved_at && ` · 已结案 ${date(row.resolved_at)}`}
          </div>
          {row.reason && <div style={{ color: 'var(--text-3)', fontSize: 12, marginTop: 2 }}>{row.reason}</div>}
          <div style={{ fontSize: 12, marginTop: 2, color: row.alert_state === 'failed' ? '#B91C1C' : 'var(--text-3)' }}>
            {row.alert_state === 'failed'
              ? `店主通知发送失败${row.alert_error ? `：${row.alert_error}` : ''}`
              : row.alert_state === 'sent'
                ? `店主通知已发送${row.alert_sent_at ? ` · ${date(row.alert_sent_at)}` : ''}`
                : row.alert_state === 'sending'
                  ? '店主通知发送中'
                  : row.alert_state === 'timed_out'
                    ? '店主通知发送超时，可重试'
                    : '店主通知待发送'}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {row.order_number && <ButtonLink size="sm" href={`/admin/orders/${encodeURIComponent(row.order_number)}`}>查看订单</ButtonLink>}
          {row.alert_retryable && (
            <Button disabled={busy || refreshing} onClick={() => retryAlert(row)}>重试通知</Button>
          )}
        </div>
      </div>)}
    </Card>}

    <ConfirmDialog open={!!confirmRefund}
      title={confirmRefund?.manual ? '确认补记退款' : '确认重试退款'}
      danger confirmLabel={confirmRefund?.manual ? '补记退款' : '重试退款'} loading={busy}
      message={confirmRefund?.manual
        ? `仅在你已确认支付平台完成退款后使用：这里只会把订单 ${confirmRefund.orders?.order_number || confirmRefund.order_id}${confirmRefund.orders?.total_gbp != null ? `（${orderDualMoney(confirmRefund.orders, 'total')}）` : ''} 标记为已退款${confirmRefund.restock ? '，并把商品数量加回库存' : '，不会回补库存'}，不会向支付平台发起退款。`
        : `将通过 Stripe 再次尝试自动退款订单 ${confirmRefund?.orders?.order_number || confirmRefund?.order_id || ''}${confirmRefund?.orders?.total_gbp != null ? `（${orderDualMoney(confirmRefund.orders, 'total')}）` : ''}${confirmRefund?.restock ? '，成功后回补库存' : ''}。如果上次退款其实已成功，只会核对记录，不会重复退款。`}
      onCancel={() => { if (!busy) setConfirmRefund(null) }}
      onConfirm={() => retryRefund(confirmRefund)} />
  </div>
}
