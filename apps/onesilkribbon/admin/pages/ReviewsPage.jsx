'use client'
import { useState } from 'react'
import { api } from '../lib/api'
import { dateTime } from '../lib/format'
import { useListRequest } from '../lib/use-list-request'
import {
  Badge, Button, Card, Checkbox, EmptyState, Field, Input, Modal, Notice, PageHeader,
  Pager, Select, Tabs, TabPanel, Textarea, useToast, styles as s,
} from '../ui'

const STATUS_META = {
  pending: { label: '待审核', tone: 'warning' },
  approved: { label: '已发布', tone: 'success' },
  rejected: { label: '已拒绝', tone: 'neutral' },
}

export default function ReviewsPage() {
  const toast = useToast()
  const [tab, setTab] = useState('pending')
  const [page, setPage] = useState(1)
  const [createOpen, setCreateOpen] = useState(false)
  const [busyId, setBusyId] = useState('')
  const { data, loading, error, reload } = useListRequest(`/api/admin/reviews?status=${tab}&page=${page}`, { keepDataOnReload: true })

  const reviews = data?.reviews || []
  const counts = data?.counts || {}
  const products = data?.products || []

  async function moderate(id, patch) {
    setBusyId(id)
    try {
      await api('/api/admin/reviews', { method: 'PATCH', body: { id, ...patch } })
      toast.success('评价状态已更新')
      reload()
    } catch (err) {
      toast.error('操作失败：' + err.message)
    } finally {
      setBusyId('')
    }
  }

  async function remove(id) {
    if (!window.confirm('确定删除这条评价？删除后不可恢复。')) return
    setBusyId(id)
    try {
      await api(`/api/admin/reviews?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
      toast.success('评价已删除')
      reload()
    } catch (err) {
      toast.error('删除失败：' + err.message)
    } finally {
      setBusyId('')
    }
  }

  const tabs = [
    { key: 'pending', label: '待审核', count: counts.pending },
    { key: 'approved', label: '已发布', count: counts.approved },
    { key: 'rejected', label: '已拒绝', count: counts.rejected },
    { key: 'all', label: '全部', count: counts.all },
  ]

  return (
    <div>
      <PageHeader
        title="商品评价"
        subtitle="顾客提交的新评价会先进入待审核，通过后立即显示在对应商详页并输出 Google 星级评分"
        actions={<Button variant="primary" icon="plus" onClick={() => setCreateOpen(true)}>录入老客评价</Button>}
      />

      <Tabs idPrefix="reviews" tabs={tabs} value={tab} onChange={next => { setTab(next); setPage(1) }} />

      <TabPanel idPrefix="reviews" tabKey={tab}>
        {error && <Notice tone="danger" style={{ marginBottom: 14 }}>{error}</Notice>}

        <Card>
          {loading && !data && <div className={s.muted}>正在读取评价…</div>}
          {!loading && reviews.length === 0 && (
            <EmptyState
              icon="star"
              title={tab === 'pending' ? '没有待审核的评价' : '这里还没有评价'}
              text="可点击右上角「录入老客评价」添加已收到的花艺师实拍或邮件好评"
            />
          )}
          <div className={s.stack}>
            {reviews.map(review => {
              const st = STATUS_META[review.status] || { label: review.status, tone: 'neutral' }
              const busy = busyId === review.id
              return (
                <div key={review.id} style={{ paddingBottom: 16, borderBottom: '1px solid var(--border)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <Badge tone={st.tone}>{st.label}</Badge>
                      <strong style={{ color: '#B89B6A', letterSpacing: 2 }}>{'★'.repeat(review.rating)}{'☆'.repeat(5 - review.rating)}</strong>
                      <span style={{ fontWeight: 500 }}>{review.products?.name || review.product_id}</span>
                      {review.verified_purchase && <Badge tone="info">已核实购买</Badge>}
                    </div>
                    <span className={s.muted} style={{ fontSize: 12 }}>{dateTime(review.created_at)}</span>
                  </div>

                  {review.title && <div style={{ fontWeight: 500, marginTop: 8 }}>{review.title}</div>}
                  <p style={{ margin: '6px 0 8px', lineHeight: 1.7, color: 'var(--text-2)', whiteSpace: 'pre-line' }}>{review.body}</p>

                  {Array.isArray(review.photos) && review.photos.length > 0 && (
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
                      {review.photos.map((url, idx) => (
                        <a key={idx} href={url} target="_blank" rel="noopener noreferrer">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={url} alt="" style={{ width: 64, height: 64, objectFit: 'cover', border: '1px solid var(--border)' }} />
                        </a>
                      ))}
                    </div>
                  )}

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                    <div className={s.cellSub}>
                      {review.author_name}
                      {review.author_location ? ` · ${review.author_location}` : ''}
                      {review.variant_label ? ` · ${review.variant_label}` : ''}
                      {review.order_number ? ` · 订单 ${review.order_number}` : ''}
                    </div>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      {review.status !== 'approved' && (
                        <Button size="sm" variant="primary" disabled={busy} onClick={() => moderate(review.id, { status: 'approved' })}>通过发布</Button>
                      )}
                      {review.status !== 'rejected' && (
                        <Button size="sm" disabled={busy} onClick={() => moderate(review.id, { status: 'rejected' })}>拒绝</Button>
                      )}
                      <Button size="sm" variant="ghost" disabled={busy} onClick={() => moderate(review.id, { verified_purchase: !review.verified_purchase })}>
                        {review.verified_purchase ? '取消核实标记' : '标为已核实'}
                      </Button>
                      <Button size="sm" variant="dangerGhost" disabled={busy} onClick={() => remove(review.id)}>删除</Button>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
          {data && data.totalPages > 1 && (
            <Pager page={data.page || page} totalPages={data.totalPages} total={data.total} unit="条评价" onChange={setPage} />
          )}
        </Card>
      </TabPanel>

      <CreateReviewModal open={createOpen} products={products} onClose={() => setCreateOpen(false)} onCreated={() => { setCreateOpen(false); reload() }} />
    </div>
  )
}

function CreateReviewModal({ open, products, onClose, onCreated }) {
  const toast = useToast()
  const [productId, setProductId] = useState('')
  const [rating, setRating] = useState('5')
  const [authorName, setAuthorName] = useState('')
  const [authorLocation, setAuthorLocation] = useState('')
  const [variantLabel, setVariantLabel] = useState('')
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [photosText, setPhotosText] = useState('')
  const [verifiedPurchase, setVerifiedPurchase] = useState(true)
  const [saving, setSaving] = useState(false)

  async function save() {
    if (!productId || !authorName.trim() || body.trim().length < 3) {
      toast.error('请选择商品并填写顾客姓名和评价正文')
      return
    }
    setSaving(true)
    try {
      const photos = photosText.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
      await api('/api/admin/reviews', {
        method: 'POST',
        body: {
          productId,
          rating: Number(rating),
          authorName: authorName.trim(),
          authorLocation: authorLocation.trim(),
          variantLabel: variantLabel.trim(),
          title: title.trim(),
          body: body.trim(),
          photos,
          verifiedPurchase,
          status: 'approved',
        },
      })
      toast.success('评价已发布到对应商品详情页')
      setAuthorName(''); setAuthorLocation(''); setVariantLabel(''); setTitle(''); setBody(''); setPhotosText('')
      onCreated()
    } catch (err) {
      toast.error('录入失败：' + err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal open={open} title="录入老客评价 / 花艺师实拍" onClose={saving ? undefined : onClose} width={600} footer={
      <>
        <Button onClick={onClose} disabled={saving}>取消</Button>
        <Button variant="primary" loading={saving} onClick={save}>立即发布</Button>
      </>
    }>
      <div className={s.stack}>
        <Field label="所属商品">
          <Select value={productId} onChange={e => setProductId(e.target.value)}>
            <option value="">请选择在售商品…</option>
            {products.map(p => <option key={p.id} value={p.id}>{p.name} ({p.collection})</option>)}
          </Select>
        </Field>
        <div className={s.grid2}>
          <Field label="星级评分">
            <Select value={rating} onChange={e => setRating(e.target.value)}>
              <option value="5">5 星</option>
              <option value="4">4 星</option>
              <option value="3">3 星</option>
              <option value="2">2 星</option>
              <option value="1">1 星</option>
            </Select>
          </Field>
          <Field label="顾客姓名 / 工作室名">
            <Input value={authorName} onChange={e => setAuthorName(e.target.value)} placeholder="如：Claire M. / Atelier Bloom" />
          </Field>
        </div>
        <div className={s.grid2}>
          <Field label="地区（可选）">
            <Input value={authorLocation} onChange={e => setAuthorLocation(e.target.value)} placeholder="如：London, UK" />
          </Field>
          <Field label="所购规格（可选）">
            <Input value={variantLabel} onChange={e => setVariantLabel(e.target.value)} placeholder="如：19 Momme · 114 cm · 1.5&quot;" />
          </Field>
        </div>
        <Field label="评价标题（可选）">
          <Input value={title} onChange={e => setTitle(e.target.value)} placeholder="如：Gorgeous drape for bridal bouquets" />
        </Field>
        <Field label="评价正文">
          <Textarea value={body} onChange={e => setBody(e.target.value)} placeholder="填写顾客真实反馈…" style={{ minHeight: 90 }} />
        </Field>
        <Field label="晒图图片链接（可选，每行一个 https:// 链接，最多 4 张）">
          <Textarea value={photosText} onChange={e => setPhotosText(e.target.value)} placeholder="https://onesilkribbon.com/storage/..." style={{ minHeight: 60 }} />
        </Field>
        <Checkbox checked={verifiedPurchase} onChange={setVerifiedPurchase}>显示「Verified Purchase（已核实购买）」徽章</Checkbox>
      </div>
    </Modal>
  )
}
