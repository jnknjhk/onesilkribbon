'use client'
// 工作台：打开后台第一眼就知道今天要做什么，而不是一排"全部时间"的统计数字。
import { useState, useSyncExternalStore } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useListRequest } from '../lib/use-list-request'
import { Tasks, Shortcuts } from '../shell/Tools'
import { money, ago } from '../lib/format'
import { ORDER_STATUS } from '../lib/status'
import { PageHeader, Card, Badge, DataTable, EmptyState, Icon, Notice, Button, styles as s, cx } from '../ui'

const periods = { today: '今天', d7: '近 7 天', d30: '近 30 天', all: '累计' }

function Trend({ result, period }) {
  const [focus, setFocus] = useState(null)
  const days = result.data?.days?.slice(period === 'd30' ? -30 : -7) || []
  const max = Math.max(1, ...days.map(d => d.pence))
  const active = days[focus] || days.at(-1)
  return <div className={s.chart}>
    <div className={s.chartHead}><strong>近 {period === 'd30' ? 30 : 7} 天销售趋势</strong>
      {active && <span className={s.num}>{active.day.slice(5)} · {money(active.pence / 100)} · {active.orders} 单</span>}
    </div>
    {result.error ? <Button onClick={result.reload}>趋势加载失败，重试</Button>
      : result.loading ? '正在读取趋势…' : !days.some(d => d.orders) ? '这段时间暂无销售记录' :
      <div className={s.bars} onMouseLeave={() => setFocus(null)}>
        {days.map((d, i) => <button key={d.day} aria-label={d.day + ' ' + money(d.pence / 100) + ' ' + d.orders + ' 单'}
          onFocus={() => setFocus(i)} onClick={() => setFocus(i)} onMouseEnter={() => setFocus(i)}>
          <span data-active={d === active} style={{height: Math.max(0, d.pence / max * 100) + '%'}}/>
          {(days.length === 7 || i % 7 === 0) && <small>{d.day.slice(5).replace('-', '/')}</small>}
        </button>)}
      </div>}
  </div>
}

const subscribeNoop = () => () => {}
const getLondonTodayLabel = () => new Date().toLocaleDateString('zh-CN', { timeZone: 'Europe/London', month: 'long', day: 'numeric', weekday: 'long' }) + ' · 伦敦时间'

export default function Workbench() {
  const router = useRouter()
  const [period, choose] = useState('today')
  const todayLabel = useSyncExternalStore(subscribeNoop, getLondonTodayLabel, () => '')
  const { data, loading, error, reload } = useListRequest('/api/admin/dashboard')
  const trend = useListRequest(data ? '/api/admin/dashboard/trend?basis=' + (data.salesBasis === 'paid' ? 'paid' : 'created') : null)
  const summary = data?.sales?.[period]
  function refreshAll() {
    reload()
    if (data) trend.reload()
  }
  return (
    <div className={s.stack}>
      <PageHeader title="工作台" subtitle={todayLabel || '伦敦时间'}
        actions={<Button icon="refresh" loading={loading || trend.loading} onClick={refreshAll}>刷新</Button>} />
      {error && <Notice tone="danger">工作台数据加载失败：{error}</Notice>}
      <div className={s.overview}>
        <Card padded={false}>
          <div className={s.sales}>
            <svg aria-hidden="true" viewBox="0 0 420 160" preserveAspectRatio="none">
              {Array.from({length: 17}, (_, i) => <path key={i} d={`M0 ${150+i} C170 ${170-i*6} 165 ${-30+i*12} 440 ${30+i*5}`}/>)}
            </svg>
            <div className={s.periods}>{Object.entries(periods).map(([id, label]) =>
              <button key={id} aria-pressed={period === id} onClick={() => choose(id)}>{label}</button>)}</div>
            <div>销售额 · GBP</div>
            <strong className={s.num}>{summary ? money(summary.revenue) : '—'}</strong>
            <div>已付款 {summary?.orders ?? '—'} 单　 ·　客单价 {summary?.orders ? money(summary.revenue / summary.orders) : '—'}</div>
          </div>
          {data && <Trend key={period} result={trend} period={period}/>}
          <div className={s.basis}>含运费，剔除全额退款。{data?.salesBasis === 'paid' ? '按付款日统计，缺失时按下单日。' : '按下单日统计。'}</div>
        </Card>
        <div className={s.stack}>
          <Card title="待办事项" padded={false}><Tasks todo={data?.todo}/></Card>
          <Shortcuts/>
        </div>
      </div>
      <Card title="最近订单" padded={false}
        actions={<Link href="/admin/orders?tab=all" className={cx(s.btn, s.btn_ghost, s.btnSm)}>全部订单<Icon name="chevronRight" size={15} /></Link>}>
        <DataTable
          loading={!data && !error}
          rows={data?.recent || []}
          rowKey="id"
          onRowClick={o => router.push(`/admin/orders/${encodeURIComponent(o.order_number)}`)}
          empty={<EmptyState icon="package" title="还没有订单" />}
          columns={[
            { key: 'order_number', header: '订单号', primary: true, render: o => (
              <><span className={s.mono}>{o.order_number}</span><div className={s.cellSub}>{o.shipping_name || o.customer_email}</div></>
            ) },
            { key: 'status', header: '状态', render: o => <Badge tone={ORDER_STATUS[o.status]?.tone}>{ORDER_STATUS[o.status]?.label || o.status}</Badge> },
            { key: 'total', header: '金额', align: 'right', render: o => <span className={s.num}>{money(o.total_gbp)}</span> },
            { key: 'created_at', header: '下单', align: 'right', render: o => <span className={s.muted}>{ago(o.created_at)}</span> },
          ]}
        />
      </Card>
    </div>
  )
}
