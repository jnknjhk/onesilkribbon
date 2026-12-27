'use client'
import { useState } from 'react'
import Link from 'next/link'
import { api } from '../../lib/api'
import { dateTime, orderDualMoney } from '../../lib/format'
import { ORDER_STATUS } from '../../lib/status'
import { useListRequest } from '../../lib/use-list-request'
import { Badge, Button, Card, DataTable, EmptyState, Notice, useToast, styles as s } from '../../ui'

export default function AbandonedTab() {
  const toast = useToast()
  const { data, loading, error, reload } = useListRequest('/api/admin/abandoned-checkouts', { keepDataOnReload: true })
  const [sendingId, setSendingId] = useState('')
  const [sendingAll, setSendingAll] = useState(false)

  const eligible = data?.eligible || []
  const recent = data?.recent || []
  const recovered = data?.recovered || 0

  async function triggerSend(orderId = null) {
    if (orderId) setSendingId(orderId)
    else setSendingAll(true)
    try {
      const res = await api('/api/admin/abandoned-checkouts', {
        method: 'POST',
        body: orderId ? { orderId } : {},
      })
      toast.success(`已发送 ${res.sent || 0} 封弃单提醒${res.failed ? `，失败 ${res.failed} 封` : ''}`)
      reload()
    } catch (err) {
      toast.error('发送失败：' + err.message)
    } finally {
      setSendingId('')
      setSendingAll(false)
    }
  }

  return (
    <div className={s.stack}>
      <Notice tone="info">
        系统每 30 分钟自动检查一次下单 <strong>2–48 小时内未付款</strong> 的订单，自动排除已改下新单、72 小时内已提醒或已退订的顾客，每笔订单最多发送 1 封温和提醒邮件。
      </Notice>

      {error && <Notice tone="danger">{error}</Notice>}

      <Card
        title={`当前待提醒弃单（${eligible.length} 单）`}
        subtitle="也可在这里立即手动补发，无需等待下一轮定时任务"
        actions={
          <div style={{ display: 'flex', gap: 8 }}>
            <Button icon="refresh" onClick={reload} loading={loading && !!data}>刷新</Button>
            <Button variant="primary" icon="send" disabled={eligible.length === 0 || sendingAll} loading={sendingAll} onClick={() => triggerSend(null)}>
              立即发送全部（{eligible.length}）
            </Button>
          </div>
        }
        padded={false}
      >
        <DataTable
          loading={loading && !data}
          rows={eligible}
          rowKey="id"
          empty={<EmptyState icon="check" title="当前没有待发送的弃单" text="有 2–48 小时未付款且符合防打扰条件的订单时会自动显示在这里" />}
          columns={[
            { key: 'order', header: '订单', primary: true, render: o => (
              <>
                <Link className={s.mono} href={`/admin/orders/${encodeURIComponent(o.order_number)}`}>{o.order_number}</Link>
                <div className={s.cellSub}>{o.shipping_name || '—'} · {o.customer_email}</div>
              </>
            ) },
            { key: 'total', header: '金额', align: 'right', render: o => <span className={s.num}>{orderDualMoney(o, 'total')}</span> },
            { key: 'created', header: '下单时间', align: 'right', render: o => <span className={s.muted}>{dateTime(o.created_at)}</span> },
            { key: 'act', header: '', align: 'right', render: o => (
              <Button size="sm" loading={sendingId === o.id} disabled={sendingAll || !!sendingId} onClick={() => triggerSend(o.id)}>立即提醒</Button>
            ) },
          ]}
        />
      </Card>

      <Card
        title={`近 30 天已发送提醒（${recent.length} 单 · 已挽回付款 ${recovered} 单）`}
        padded={false}
      >
        <DataTable
          loading={loading && !data}
          rows={recent}
          rowKey="id"
          empty={<EmptyState icon="mail" title="近 30 天还没有发过弃单提醒" />}
          columns={[
            { key: 'order', header: '订单', primary: true, render: o => (
              <>
                <Link className={s.mono} href={`/admin/orders/${encodeURIComponent(o.order_number)}`}>{o.order_number}</Link>
                <div className={s.cellSub}>{o.shipping_name || '—'} · {o.customer_email}</div>
              </>
            ) },
            { key: 'total', header: '金额', align: 'right', render: o => <span className={s.num}>{orderDualMoney(o, 'total')}</span> },
            { key: 'status', header: '当前状态', render: o => <Badge tone={ORDER_STATUS[o.status]?.tone}>{ORDER_STATUS[o.status]?.label || o.status}</Badge> },
            { key: 'sent', header: '提醒时间', align: 'right', render: o => <span className={s.muted}>{dateTime(o.abandoned_reminder_sent_at)}</span> },
          ]}
        />
      </Card>
    </div>
  )
}
