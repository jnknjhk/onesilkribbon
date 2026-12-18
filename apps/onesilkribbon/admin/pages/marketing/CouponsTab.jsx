'use client'
import { useEffect, useState } from 'react'
import { useDebouncedQuery } from '../../lib/url-state'
import { api } from '../../lib/api'
import { money, date } from '../../lib/format'
import { useListRequest } from '../../lib/use-list-request'
import {
  SearchInput, Select, ButtonLink, Card, DataTable, Pager, Badge, Button, Field, Input, Segmented, Checkbox, Modal,
  ConfirmDialog, EmptyState, Notice, Stat, useToast, styles as s,
} from '../../ui'

const EMPTY = { code: '', description: '', discount_type: 'percentage', discount_value: '', min_order_gbp: '', max_uses: '', expires_at: '', active: true }
const isExpired = c => c.expires_at && new Date(c.expires_at) < new Date()
const fmtDiscount = c => (c.discount_type === 'percentage' ? `${Number(c.discount_value)}% off` : `减 ${money(c.discount_value)}`)

function couponState(c) {
  if (c.archived) return { tone:'neutral', label:'已归档' }
  if (!c.active) return { tone: 'neutral', label: '已停用' }
  if (isExpired(c)) return { tone: 'warning', label: '已过期' }
  if (c.max_uses && (c.uses_count || 0) >= c.max_uses) return { tone: 'warning', label: '已用完' }
  return { tone: 'success', label: '有效' }
}

export default function CouponsTab({ get, set }) {
  const toast = useToast()
  const page = parseInt(get('page'), 10) || 1
  const filter = get('filter') || 'current'
  const q = get('q')
  const [search, setSearch] = useDebouncedQuery(q, set)
  const [detail, setDetail] = useState(null)
  const params = new URLSearchParams({ page, filter, q })
  const { data, loading, error, reload } = useListRequest('/api/admin/coupons?' + params)
  const [editing, setEditing] = useState(null) // null | 'new' | coupon
  const [confirm, setConfirm] = useState(null)
  const [confirmToggle, setConfirmToggle] = useState(null)
  const [toggling, setToggling] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (get('create') === '1') {
      setEditing('new')
      set({ create: '' })
    }
  }, [get, set])
  useEffect(() => {
    if (data && page > data.totalPages) set({ page: data.totalPages })
  }, [data, page, set])

  async function toggle(c) {
    if (!c || toggling) return
    setToggling(true)
    try {
      await api('/api/admin/coupons', { method: 'PATCH', body: { id: c.id, active: !c.active } })
      toast.success(c.active ? `${c.code} 已停用` : `${c.code} 已启用`)
      setConfirmToggle(null)
      reload()
    } catch (e) { toast.error(e.message) }
    finally { setToggling(false) }
  }

  async function remove() {
    setBusy(true)
    try {
      await api('/api/admin/coupons', { method: 'DELETE', body: { id: confirm.id } })
      toast.success(`${confirm.code} 已删除`)
      setConfirm(null); reload()
    } catch (e) { toast.error('删除失败：' + e.message) }
    setBusy(false)
  }

  const list = data?.coupons || []
  const summary = data?.summary || {}
  return (
    <>
      <div className={s.grid3} style={{ marginBottom: 16 }}>
        <Stat label="优惠码" value={summary.total ?? '—'} />
        <Stat label="当前有效" value={summary.valid ?? '—'} />
        <Stat label="累计使用" value={summary.uses ?? '—'} sub="次" />
      </div>
      {error && (
        <Notice tone="danger" style={{ marginBottom: 14 }}>
          优惠码加载失败：{error} <Button size="sm" onClick={reload}>重试</Button>
        </Notice>
      )}
      <Card title="优惠码" padded={false} actions={<Button variant="primary" size="sm" icon="plus" onClick={() => setEditing('new')}>新建优惠码</Button>}>
        <div style={{display:'flex',flexWrap:'wrap',alignItems:'center',gap:10,padding:'12px 16px'}}>
          <SearchInput value={search} onChange={setSearch} placeholder="搜索优惠码或领取邮箱" style={{flex:'1 1 220px',minWidth:0}} />
          <Select aria-label="筛选优惠码" style={{width:'auto'}} options={filters} value={filter} onChange={e => set({ filter:e.target.value, page:1 })} />
          <Button size="sm" variant="ghost" onClick={() => set({filter:'archived', page:1, q:''})}>已归档 {summary.archived ?? '—'}</Button>
        </div>
        {filter === 'current' && <div className={s.fieldHint} style={{padding:'0 16px 12px'}}>日常管理隐藏已用完的欢迎码，搜索时包含归档记录。</div>}
        <DataTable loading={loading && !data} rows={list} onRowClick={setDetail}
          empty={<EmptyState icon="ticket" title="没有符合条件的优惠码" />}
          columns={[
            { key: 'code', header: '优惠码', primary: true, render: c => (
              <>
                <div className={s.cellMain}><Code code={c.code} compact /></div>
                {(c.maskedEmail || c.description) && <div className={s.cellSub}>{c.maskedEmail || c.description}</div>}
              </>
            ) },
            { key: 'type', header: '类型', render: c => c.automatic ? '自动生成' : '营销' },
            { key: 'd', header: '折扣', render: fmtDiscount },
            { key: 'min', header: '最低消费', hideMobile: true, render: c => (Number(c.min_order_gbp) > 0 ? money(c.min_order_gbp) : '不限') },
            { key: 'uses', header: '已使用', align: 'right', render: c => <span className={s.num}>{c.uses_count || 0}{c.max_uses ? ` / ${c.max_uses}` : ''}</span> },
            { key: 'exp', header: '有效期至', hideMobile: true, render: c => (c.expires_at ? date(c.expires_at) : '长期') },
            { key: 'st', header: '状态', render: c => { const st = couponState(c); return <Badge tone={st.tone}>{st.label}</Badge> } },
            { key: 'act', header: '', align: 'right', render: c => (
              <span style={{ display: 'inline-flex', gap: 4 }}>
                <Copy code={c.code} />
                <Button size="sm" variant="ghost" onClick={() => setDetail(c)}>详情</Button>
                {!c.archived && <Button size="sm" variant="ghost" onClick={() => setConfirmToggle(c)}>{c.active ? '停用' : '启用'}</Button>}
                {!c.automatic && !c.uses_count && <Button size="sm" variant="ghost" iconOnly icon="trash" aria-label="删除" onClick={() => setConfirm(c)} />}
              </span>
            ) },
          ]} />
        {data && <Pager page={page} totalPages={data.totalPages} total={data.total} unit="个" onChange={p => set({ page: p })} />}
      </Card>
      {detail && <CouponDetails coupon={detail} onClose={() => setDetail(null)} onEdit={() => { setEditing(detail); setDetail(null) }} />}
      {editing && <CouponForm coupon={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload() }} />}
      <ConfirmDialog open={!!confirm} title="删除优惠码" danger confirmLabel="删除" loading={busy}
        message={`确定删除 ${confirm?.code} 吗？已经用过它的订单不受影响；如果只是暂时不想让人用，可以"停用"。`}
        onCancel={() => setConfirm(null)} onConfirm={remove} />
      <ConfirmDialog open={!!confirmToggle}
        title={confirmToggle?.active ? '确认停用优惠码' : '确认启用优惠码'}
        confirmLabel={confirmToggle?.active ? '停用' : '启用'}
        loading={toggling}
        message={confirmToggle?.active
          ? `停用后，顾客在结账页将无法再使用 ${confirmToggle?.code}。`
          : `启用后，符合条件的顾客可立即在结账页使用 ${confirmToggle?.code}（${confirmToggle ? fmtDiscount(confirmToggle) : ''}）。`}
        onCancel={() => { if (!toggling) setConfirmToggle(null) }}
        onConfirm={() => toggle(confirmToggle)} />
    </>
  )
}

function CouponForm({ coupon, onClose, onSaved }) {
  const toast = useToast()
  const isNew = coupon === 'new'
  const [form, setForm] = useState(() => (isNew ? EMPTY : {
    ...coupon,
    description: coupon.description || '',
    expires_at: coupon.expires_at ? coupon.expires_at.slice(0, 10) : '',
    max_uses: coupon.max_uses || '',
    min_order_gbp: coupon.min_order_gbp || '',
  }))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const setF = patch => setForm(p => ({ ...p, ...patch }))

  async function save() {
    setError('')
    if (!form.code.trim() || !form.discount_value) { setError('请填写优惠码和折扣'); return }
    const value = parseFloat(form.discount_value)
    if (!(value > 0)) { setError('折扣要大于 0'); return }
    if (form.discount_type === 'percentage' && value > 100) { setError('百分比折扣不能超过 100%'); return }
    if ((form.discount_type === 'percentage' && value > 50) || (form.discount_type === 'fixed' && value >= 50)) {
      const desc = form.discount_type === 'percentage' ? `${value}% off` : `立减 ${money(value)}`
      if (!window.confirm(`当前设置的优惠力度较大（${desc}），确认保存优惠码 ${form.code.toUpperCase().trim()} 吗？`)) return
    }
    setSaving(true)
    // 和旧版提交的字段完全一样
    const payload = {
      code: form.code.toUpperCase().trim(),
      description: form.description || null,
      discount_type: form.discount_type,
      discount_value: value,
      min_order_gbp: parseFloat(form.min_order_gbp) || 0,
      max_uses: form.max_uses ? parseInt(form.max_uses) : null,
      // A date input only supplies YYYY-MM-DD; expiry is inclusive of that day,
      // so store the end of the selected UTC day instead of its 00:00 start.
      expires_at: form.expires_at ? `${form.expires_at}T23:59:59.999Z` : null,
      active: form.active,
    }
    try {
      await api('/api/admin/coupons', { method: 'POST', body: isNew ? { action: 'create', payload } : { action: 'update', id: coupon.id, payload } })
      toast.success(isNew ? `${payload.code} 已创建` : `${payload.code} 已更新`)
      onSaved()
    } catch (e) { setError(e.message); setSaving(false) }
  }

  return (
    <Modal open title={isNew ? '新建优惠码' : '编辑营销优惠码'} onClose={onClose} width={520}
      footer={<><Button onClick={onClose}>取消</Button><Button variant="primary" loading={saving} onClick={save}>保存</Button></>}>
      <div className={s.stack}>
        {error && <Notice tone="danger">{error}</Notice>}
        <div className={s.grid2}>
          <Field label="优惠码" required hint="顾客结账时输入，自动转成大写">
            <Input translate="no" readOnly={!isNew && !!coupon.uses_count} value={form.code} className={s.mono + ' notranslate'} placeholder="SUMMER20" onChange={e => setF({ code: e.target.value.toUpperCase() })} />
          </Field>
          <Field label="说明（只有你能看到）">
            <Input value={form.description} placeholder="夏季活动" onChange={e => setF({ description: e.target.value })} />
          </Field>
        </div>
        {isNew && <div><Button size="sm" onClick={() => setF({ code:generateCode() })}>随机生成优惠码</Button></div>}
        <Field label="折扣方式" group>
          <Segmented value={form.discount_type} onChange={v => setF({ discount_type: v })}
            options={[{ value: 'percentage', label: '按百分比' }, { value: 'fixed', label: '减固定金额' }]} />
        </Field>
        <div className={s.grid2}>
          <Field label={form.discount_type === 'percentage' ? '折扣 (%)' : '减免金额 (£)'} required>
            <Input type="number" step="0.01" min="0" value={form.discount_value} onChange={e => setF({ discount_value: e.target.value })} placeholder={form.discount_type === 'percentage' ? '20' : '5.00'} />
          </Field>
          <Field label="最低消费 (£)" hint="不填 = 不限">
            <Input type="number" step="0.01" min="0" value={form.min_order_gbp} onChange={e => setF({ min_order_gbp: e.target.value })} />
          </Field>
          <Field label="最多使用次数" hint="不填 = 不限">
            <Input type="number" min="1" value={form.max_uses} onChange={e => setF({ max_uses: e.target.value })} />
          </Field>
          <Field label="有效期至" hint="不填 = 长期有效；所选日期按 UTC 当天 23:59 截止">
            <Input type="date" value={form.expires_at} onChange={e => setF({ expires_at: e.target.value })} />
          </Field>
        </div>
        <Checkbox checked={form.active} onChange={v => setF({ active: v })}>启用（顾客现在就能用）</Checkbox>
        {!isNew && <div className={s.fieldHint}>已经使用 {coupon.uses_count || 0} 次</div>}
      </div>
    </Modal>
  )
}

const filters = [
  ['current','日常管理'], ['all','全部优惠码'], ['marketing','营销优惠码'], ['auto','自动生成'],
  ['used','已使用'], ['expired','已过期'], ['archived','已归档'],
].map(([value,label]) => ({ value, label }))

function generateCode() {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
  let code = ''
  while (code.length < 8) {
    const [n] = crypto.getRandomValues(new Uint8Array(1))
    if (n < 248) code += alphabet[n % alphabet.length]
  }
  return code
}

function Code({ code, compact }) {
  const text = compact && code.length > 18 ? code.slice(0,10) + '…' + code.slice(-4) : code
  return <bdi className={s.mono + ' notranslate'} translate="no" style={{ overflowWrap: 'anywhere', whiteSpace:'normal' }}>{text}</bdi>
}

function Copy({ code }) {
  const toast = useToast()
  async function copy() {
    try { await navigator.clipboard.writeText(code); toast.success('已复制完整优惠码') }
    catch { toast.error('复制失败，请在详情中手动复制') }
  }
  return <Button size="sm" variant="ghost" onClick={copy}>复制</Button>
}

const statuses = { paid:'已付款', shipped:'已发货', delivered:'已送达', pending:'待付款', refunded:'已退款', cancelled:'已取消' }

function CouponDetails({ coupon: c, onClose, onEdit }) {
  const [page, setPage] = useState(1)
  const { data, error, reload } = useListRequest('/api/admin/coupons?id=' + encodeURIComponent(c.id) + '&pageSize=10&page=' + page)
  const state = couponState(c)
  return <Modal open drawer width={570} title={c.automatic ? '自动生成 · 欢迎优惠码' : '营销优惠码'} onClose={onClose}
    footer={<><Button onClick={onClose}>关闭</Button>{!c.automatic && <Button variant="primary" onClick={onEdit}>编辑优惠码</Button>}</>}>
    <div className={s.stack}>
      <div><Code code={c.code} /> <Copy code={c.code} /> <Badge tone={state.tone}>{state.label}</Badge></div>
      <div>{fmtDiscount(c)} · {Number(c.min_order_gbp) ? '满 ' + money(c.min_order_gbp) : '无门槛'} · {c.expires_at ? date(c.expires_at) + ' 到期' : '长期有效'}</div>
      <div>创建于 {date(c.created_at)} · 已使用 {c.uses_count || 0} / {c.max_uses || '不限'} 次</div>
      {c.description && <div style={{overflowWrap:'anywhere'}}>{c.description}</div>}
      {error && <Notice tone="danger">详情加载失败 <Button size="sm" onClick={reload}>重试</Button></Notice>}
      {!data && !error && <div role="status">正在查询关联订单…</div>}
      {data && <>
        {data.email && <div style={{overflowWrap:'anywhere'}}>领取邮箱 <bdi translate="no">{data.email}</bdi></div>}
        <div className={s.grid3}>
          <Stat label="成交订单" value={data.stats.paid} />
          <Stat label="订单总额" value={money(data.stats.sales)} />
          <Stat label="优惠总额" value={money(data.stats.discounts)} />
        </div>
        <div className={s.fieldHint}>仅汇总已付款、已发货和已送达的关联订单，订单总额含运费。历史订单缺少关联记录时不计入。</div>
        <strong>关联订单（{data.total}）</strong>
        {data.orders.map(o => <div key={o.order_number} style={{display:'flex',alignItems:'center',flexWrap:'wrap',gap:8}}>
          <ButtonLink size="sm" href={'/admin/orders/' + encodeURIComponent(o.order_number)}>{o.order_number}</ButtonLink>
          <span>{date(o.created_at)} · {statuses[o.status] || o.status}</span>
          <span>{money(o.total_gbp)}（优惠 {money(o.discount_gbp)}）</span>
        </div>)}
        {data.total > 10 && <Pager page={page} totalPages={Math.ceil(data.total / 10)} total={data.total} unit="单" onChange={setPage} />}
      </>}
    </div>
  </Modal>
}
