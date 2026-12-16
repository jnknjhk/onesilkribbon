'use client'
import { useListRequest } from '../../lib/use-list-request'
import { useUrlState } from '../../lib/url-state'
import { dateTime } from '../../lib/format'
import { Card, DataTable, Pager, Badge, EmptyState, Notice, styles as s } from '../../ui'

const ACTIONS = {
  'auth.login': { label: '管理员登录', tone: 'success' },
  'translations.update': { label: '发布译文', tone: 'warning' },
  'markets.update': { label: '修改全球市场', tone: 'warning' },
  'profit.actual': { label: '修改订单实际费用', tone: 'info' },
  'stock.update': { label: '批量更新库存', tone: 'info' },
  'order.deliver': { label: '确认送达', tone: 'success' },
  'order.cancel': { label: '取消订单', tone: 'warning' },
  'order.note': { label: '修改订单备注', tone: 'info' },
  'order.resend_confirmation': { label: '重发订单确认', tone: 'info' },
  'payment.review': { label: '发起付款核对', tone: 'info' },
  'dispute.retry': { label: '请求重发争议通知', tone: 'warning' },
  'email.send': { label: '发送邮件', tone: 'info' },
  'subscriber.unsubscribe': { label: '标记订阅者退订', tone: 'warning' },
  'subscriber.resubscribe': { label: '恢复订阅者订阅', tone: 'success' },
  'coupon.create': { label: '新建优惠码', tone: 'success' },
  'coupon.update': { label: '修改优惠码', tone: 'info' },
  'coupon.toggle': { label: '启用或停用优惠码', tone: 'info' },
  'coupon.delete': { label: '删除优惠码', tone: 'danger' },
  'journal.create': { label: '新建文章', tone: 'success' },
  'journal.update': { label: '修改文章', tone: 'info' },
  'journal.delete': { label: '删除文章', tone: 'danger' },
  'site-image.set': { label: '更换网站图片', tone: 'info' },
  'site-image.clear': { label: '清空网站图片', tone: 'warning' },
  'product.create':          { label: '新建商品', tone: 'success' },
  'product.update':          { label: '更新商品', tone: 'info' },
  'product.delete':          { label: '删除商品', tone: 'danger' },
  'product.internal_name.update': { label: '修改商品内部名称', tone: 'info' },
  'fabric-category.save':   { label: '保存面料类目', tone: 'info' },
  'fabric-category.assign': { label: '调整面料归类', tone: 'info' },
  'fabric-category.remove': { label: '移除面料类目', tone: 'warning' },
  'fabric-type.create':     { label: '新增布种', tone: 'success' },
  'fabric-type.update':     { label: '修改或停用布种', tone: 'info' },
  'fabric-type.reorder':    { label: '调整布种排序', tone: 'info' },
  'fabric-type.delete':     { label: '删除并替换布种', tone: 'danger' },
  'customer.erase':          { label: '删除客户', tone: 'danger' },
  'order.refund':            { label: '退款',     tone: 'danger' },
  'order.resend_shipping_email': { label: '重发发货通知', tone: 'info' },
  'order.ship':              { label: '发货',     tone: 'info' },
  'profit.update':           { label: '更新成本与利润参数', tone: 'warning' },
  'settings.update':         { label: '修改设置', tone: 'warning' },
  'maintenance.close_orders':{ label: '关闭未付款订单', tone: 'warning' },
  'maintenance.delete_sessions': { label: '清理临时数据', tone: 'danger' },
  'maintenance.prune_operational_data': { label: '清理过期邮件与订阅日志', tone: 'warning' },
  'media.delete':            { label: '删除媒体', tone: 'danger' },
}

function detailText(detail) {
  if (!detail || typeof detail !== 'object') return '—'
  const text = JSON.stringify(detail)
  return text.length > 120 ? text.slice(0, 120) + '…' : text
}

export default function AuditLog() {
  const [get, set] = useUrlState({ page: '1' })
  const page = parseInt(get('page'), 10) || 1
  const { data, loading, error } = useListRequest(`/api/admin/audit-log?page=${page}`)

  if (error) return <Notice tone="danger">操作记录加载失败：{error}</Notice>
  if (data?.unavailable) {
    return (
      <Notice tone="info">
        审计表还没创建。请先执行 Supabase 迁移 `2026-11-08-admin-audit-log.sql`，之后的操作会开始记录。
      </Notice>
    )
  }

  return (
    <Card padded={false}>
      <DataTable
        loading={loading && !data}
        rows={data?.entries || []}
        rowKey="id"
        empty={<EmptyState icon="note" title="还没有操作记录" text="新建商品、退款、删除客户等敏感操作会记录在这里。" />}
        columns={[
          { key: 'time', header: '时间', render: r => <span className={s.muted}>{dateTime(r.created_at)}</span> },
          { key: 'actor', header: '操作人', render: r => r.actor_email },
          { key: 'action', header: '操作', render: r => (
            <Badge tone={ACTIONS[r.action]?.tone || 'neutral'}>{ACTIONS[r.action]?.label || r.action}</Badge>
          ) },
          { key: 'target', header: '对象', hideMobile: true, render: r => (
            <span className={s.muted}>{[r.target_type, r.target_id].filter(Boolean).join(' / ') || '—'}</span>
          ) },
          { key: 'detail', header: '详情', hideMobile: true, render: r => (
            <span className={s.muted} title={detailText(r.detail)}>{detailText(r.detail)}</span>
          ) },
        ]}
      />
      <Pager page={page} totalPages={data?.totalPages} total={data?.total} unit="条" onChange={p => set({ page: p })} />
    </Card>
  )
}
