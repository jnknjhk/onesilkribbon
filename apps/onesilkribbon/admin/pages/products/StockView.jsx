'use client'
import { useEffect, useState } from 'react'
import { useDebouncedQuery } from '../../lib/url-state'
import { useListRequest } from '../../lib/use-list-request'
import { api } from '../../lib/api'
import { parseStockQuantity } from '../../lib/stock-quantity'
import { money } from '../../lib/format'
import {
  Card, SearchInput, Select, DataTable, Pager, Badge, Button, ButtonLink, Input,
  EmptyState, Notice, useUnsavedWarning, useToast, styles as s,
} from '../../ui'

export default function StockView({ data, setData, loading, reload, get, set, onDirty }) {
  const toast = useToast()
  const filter = get('filter') // '' | 'low' | 'out'
  const q = get('q')
  const page = parseInt(get('page'), 10) || 1
  const [search, setSearch] = useDebouncedQuery(q, set)
  const [edits, setEdits] = useState({})        // skuId -> 新数字（字符串）
  const [conflicts, setConflicts] = useState({}) // skuId -> 提示
  const [saving, setSaving] = useState(false)

  const { data: profit, error: costError } = useListRequest('/api/admin/profit?view=model')
  const skus = data?.skus || []
  const threshold = data?.lowStockThreshold ?? 3
  const dirtyIds = Object.keys(edits)
  const dirtySet = new Set(dirtyIds)
  useUnsavedWarning(dirtyIds.length > 0)
  useEffect(() => { onDirty(dirtyIds.length > 0) }, [onDirty, dirtyIds.length])

  function update(k, value) {
    const fresh = conflicts[k.id]
    setEdits(prev => {
      const next = { ...prev }
      if (value === String(k.stock_qty ?? 0)) delete next[k.id]
      else next[k.id] = { value, expected: !fresh && prev[k.id] ? prev[k.id].expected : k.stock_qty,
        fabric: k.products?.collection === 'silk-fabric', code: k.sku_code }
      return next
    })
    setConflicts(prev => { const next = { ...prev }; delete next[k.id]; return next })
  }

  async function save() {
    const updates = dirtyIds.map(id => ({
      id, stock_qty: parseStockQuantity(edits[id].value, { allowFraction: edits[id].fabric }), expected: edits[id].expected,
    }))
    if (updates.some(u => u.stock_qty === null)) { toast.error('库存须为非负数。真丝面料可按 0.1 米填写。'); return }
    const outside = updates.filter(u => !skus.some(k => k.id === u.id)).length
    if (outside && !window.confirm('包含当前列表外的 ' + outside + ' 项库存，确认保存全部 ' + updates.length + ' 项？')) return
    setSaving(true)
    try {
      const { results } = await api('/api/admin/stock', { method: 'PATCH', body: { updates } })
      const saved = {}
      const conf = {}
      for (const r of results) {
        if (r.ok) saved[r.id] = r.stock_qty
        else if (r.conflict) { saved[r.id] = r.current; conf[r.id] = r.error }
        else conf[r.id] = r.error
      }
      setData(d => d ? {
        ...d,
        skus: d.skus.map(k => (saved[k.id] !== undefined ? { ...k, stock_qty: saved[k.id] } : k)),
      } : d)
      setEdits(prev => {
        const next = { ...prev }
        for (const r of results) {
          if (r.ok) delete next[r.id]
          else if (r.conflict) next[r.id] = { ...next[r.id], expected: r.current }
        }
        return next
      })
      setConflicts(conf)
      const ok = results.filter(r => r.ok).length
      if (ok) toast.success(`已保存 ${ok} 个 SKU 的库存`)
      if (Object.keys(conf).length) toast.error(`${Object.keys(conf).length} 个 SKU 没保存：库存在你编辑期间被订单改过，请看红字里的最新数字，确认后再保存`)
      reload()
    } catch (e) { toast.error('保存失败：' + e.message) }
    setSaving(false)
  }

  return (
    <>
      <div className={s.toolbar}>
        <SearchInput value={search} onChange={setSearch} placeholder="搜索商品、颜色或 SKU 编号" style={{ flex: 1, minWidth: 220 }} />
        <Select aria-label="库存状态" value={filter} onChange={e => set({ filter: e.target.value, page: 1 })} style={{ width: 170 }}>
          <option value="">全部 SKU</option>
          <option value="low">库存 ≤ {threshold}（在售）</option>
          <option value="out">已售罄（在售）</option>
        </Select>
        {dirtyIds.length > 0 && <Button disabled={saving} onClick={() => {
          if (window.confirm('放弃所有页尚未保存的库存修改？')) { setEdits({}); setConflicts({}) }
        }}>撤销全部修改</Button>}
        <Button variant="primary" icon="check" disabled={!dirtyIds.length || dirtyIds.length > 500 || !!Object.keys(conflicts).length} loading={saving} onClick={save}>
          {dirtyIds.length ? `保存 ${dirtyIds.length} 处修改` : '没有修改'}
        </Button>
      </div>
      {skus.length > 0 && <div className={s.summaryLine}>
        <strong>本页 {skus.length} 个规格</strong>
        <span>库存为零 {skus.filter(k => Number(k.stock_qty) === 0).length}</span>
        <span>库存偏低 {skus.filter(k => k.stock_qty > 0 && k.stock_qty <= threshold).length}</span>
        {!!dirtyIds.length && <span>全部页面待保存 {dirtyIds.length}</span>}
      </div>}
      {dirtyIds.length > 500 && <Notice tone="danger">一次最多保存 500 个规格，请减少修改数量。</Notice>}
      {Object.keys(conflicts).map(id => <Notice key={id} tone="danger">{edits[id]?.code} · {conflicts[id]}，请重新核对后编辑，或
        <Button size="sm" disabled={saving} onClick={() => update({ id, stock_qty: edits[id].expected }, String(edits[id].expected ?? 0))}>放弃此项</Button></Notice>)}
      <Notice tone="info" style={{ marginBottom: 14 }}>
        保存会包含跨页及筛选外的所有修改。整批修改在同一个数据库事务里提交。保存时如果某个 SKU 的库存在你打开页面之后被订单改过，那一行不会写入，会显示最新数字让你确认；其余行照常保存。请求超时后重试是安全的：已经写入的条目会按成功返回。
      </Notice>
      <Card padded={false}>
        <DataTable
          loading={loading && !data}
          rows={skus}
          rowClassName={k => dirtySet.has(k.id) && s.rowSelected}
          empty={<EmptyState icon="layers" title={filter || q ? '没有符合条件的 SKU' : '没有 SKU'} />}
          columns={[
            { key: 'name', header: '商品 / 规格', primary: true, render: k => {
              const p = k.products || {}
              return (
                <>
                  <div className={s.cellMain}>{p.name || '—'}</div>
                  <div className={s.cellSub}>{skuLabel(k)}{p.is_active === false ? ' · 商品已下架' : ''}{k.is_active === false ? ' · 此规格已停用' : ''}</div>
                </>
              )
            } },
            { key: 'price', header: '价格', render: k => <span className={s.num}>{money(k.price_gbp)}</span> },
            { key: 'cost', header: '成本（元）', render: k => <ButtonLink size="sm" variant="ghost"
              href={'/admin/products?view=cost&q=' + encodeURIComponent(k.sku_code)}>
              {costError ? '重试' : !profit ? '…' : profit.model.costs[k.id] ?? (k.is_active && k.products?.is_active ? '待补' : '已停用')}</ButtonLink> },
            { key: 'state', header: '状态', render: k => {
              const qty = k.stock_qty || 0
              if (k.is_active === false) return <Badge>停用</Badge>
              if (qty <= 0) return <Badge tone="danger">售罄</Badge>
              if (qty <= threshold) return <Badge tone="warning">偏低</Badge>
              return <Badge tone="success">充足</Badge>
            } },
            { key: 'qty', header: '库存', align: 'right', render: k => (
              <span style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'flex-end', gap: 2 }}>
                <Input size="sm" type="number" min={0} step={k.products?.collection === 'silk-fabric' ? 0.1 : 1} className={s.num}
                  style={{ width: 96, textAlign: 'right' }}
                  aria-label={['库存', k.products?.name, skuLabel(k)].filter(Boolean).join(' ')}
                  aria-invalid={!!conflicts[k.id]}
                  aria-describedby={conflicts[k.id] ? `stock-conflict-${k.id}` : undefined}
                  disabled={saving} value={edits[k.id]?.value ?? String(k.stock_qty ?? 0)}
                  onChange={e => update(k, e.target.value)} />
                {conflicts[k.id] && <span id={`stock-conflict-${k.id}`} className={s.textDanger} style={{ fontSize: 12, maxWidth: 220, textAlign: 'right', overflowWrap: 'anywhere' }}>{conflicts[k.id]}</span>}
              </span>
            ) },
            { key: 'open', header: '', align: 'right', render: k => (
              <ButtonLink size="sm" variant="ghost" href={`/admin/products/${k.product_id}`}>编辑商品</ButtonLink>
            ) },
          ]}
        />
        <Pager page={page} totalPages={data?.totalPages} total={data?.total} unit="个 SKU" onChange={p => set({ page: p })} />
      </Card>
    </>
  )
}

function skuLabel(k) {
  const attrs = Object.entries(k.attributes || {}).map(([, v]) => v).filter(Boolean)
  return attrs.length ? attrs.join(' · ') : (k.colour && k.colour !== '默认' ? k.colour : '默认规格')
}
