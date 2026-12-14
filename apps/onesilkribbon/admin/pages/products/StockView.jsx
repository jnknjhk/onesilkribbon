'use client'
import { storefrontCopy } from '@/lib/storefront-copy'
import { useState } from 'react'
import ProductProfit from './ProductProfit'
import QuickProduct from './QuickProduct'
import p from './products.module.css'
import { useListRequest } from '../../lib/use-list-request'
import { api } from '../../lib/api'
import { parseStockQuantity } from '../../lib/stock-quantity'
import { money } from '../../lib/format'
import {
  Card, DataTable, Pager, Badge, Button, Input,
  EmptyState, Notice, useToast, styles as s,
} from '../../ui'

export default function StockView({ data, setData, loading, reload, get, set, edits, setEdits, conflicts, setConflicts, saving, setSaving }) {
  const toast = useToast()
  const page = parseInt(get('page'), 10) || 1
  const [quick,setQuick] = useState(null)
  const [costSku,setCostSku] = useState(null)
  const { data: profit, error: costError, reload:reloadProfit } = useListRequest('/api/admin/profit?view=model')
  const skus = data?.skus || []
  const threshold = data?.lowStockThreshold ?? 3
  const dirtyIds = Object.keys(edits)
  const dirtySet = new Set(dirtyIds)
  function open(k) {
    if (dirtyIds.length) { toast.error('请先保存或撤销库存修改'); return }
    setQuick(k.product_id)
  }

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
      if (ok && page > 1 && (['low','out','warning'].includes(get('status')) || get('filter'))) set({page:1})
      if (ok) toast.success(`已保存 ${ok} 个规格的库存`)
      if (Object.keys(conf).length) toast.error(`${Object.keys(conf).length} 个规格未保存，请核对提示后重试`)
      reload()
    } catch (e) { toast.error('保存失败：' + e.message) }
    setSaving(false)
  }

  return (
    <>
      {dirtyIds.length > 0 && <div className={p.saveStock}>
        <Button disabled={saving} onClick={() => {
          if (window.confirm('放弃所有页尚未保存的库存修改？')) { setEdits({}); setConflicts({}) }
        }}>撤销全部修改</Button>
        <Button variant="primary" icon="check" disabled={!dirtyIds.length || dirtyIds.length > 500 || !!Object.keys(conflicts).length} loading={saving} onClick={save}>
          {dirtyIds.length ? `保存 ${dirtyIds.length} 处修改` : '没有修改'}
        </Button>
      </div>}
      {dirtyIds.length > 500 && <Notice tone="danger">一次最多保存 500 个规格，请减少修改数量。</Notice>}
      {Object.keys(conflicts).map(id => <Notice key={id} tone="danger">{edits[id]?.code} · {conflicts[id]}，请重新核对后编辑，或
        <Button size="sm" disabled={saving} onClick={() => update({ id, stock_qty: edits[id].expected }, String(edits[id].expected ?? 0))}>放弃此项</Button></Notice>)}
      {costSku && <ProductProfit scope={{product:costSku.products,skus:[costSku]}} onSaved={reloadProfit} onClose={()=>setCostSku(null)}/>}
      {quick && <QuickProduct key={quick} id={quick} onCostSaved={reloadProfit} close={() => setQuick(null)} reload={reload}/>}
      <div className={p.hint}>可跨页修改后统一保存。偏低指库存大于 0 且不超过 {threshold}。真丝面料按米计。</div>
      <Card padded={false} className={p.stockTable}>
        <DataTable
          loading={loading && !data}
          rows={skus}
          rowClassName={k => dirtySet.has(k.id) && s.rowSelected}
          empty={<EmptyState icon="layers" title="没有符合条件的规格" />}
          columns={[
            { key: 'name', header: '商品 / 规格', primary: true, render: k => {
              const product = k.products || {}
              return (
                <>
                  <button className={p.name} onClick={() => open(k)}>
                    <strong>{storefrontCopy(product.name) || '—'}</strong>
                    {product.internal?.internal_name && <small>内部 · {product.internal.internal_name}</small>}
                    <small>{k.sku_code}</small>
                  </button>
                  <div className={s.cellSub}>{skuLabel(k)}{product.is_active === false ? ' · 商品已下架' : ''}{k.is_active === false ? ' · 此规格已停用' : ''}</div>
                </>
              )
            } },
            { key: 'price', header: '价格', render: k => money(k.price_gbp) },
            { key: 'cost', header: '成本（元）', render: k => <Button size="sm" variant="ghost" disabled={saving}
              aria-label={'编辑成本 ' + k.sku_code} onClick={()=>setCostSku(k)}>
              {costError ? '重试' : !profit ? '…' : profit.model.costs[k.id] ?? (k.is_active && k.products?.is_active ? '待补' : '已停用')}</Button> },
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
                {k.products?.collection === 'silk-fabric' && <small>米</small>}
                {conflicts[k.id] && <span id={`stock-conflict-${k.id}`} className={s.textDanger} style={{ fontSize: 12, maxWidth: 220, textAlign: 'right', overflowWrap: 'anywhere' }}>{conflicts[k.id]}</span>}
              </span>
            ) },
          ]}
        />
        <Pager page={page} totalPages={data?.totalPages} total={data?.total} unit="个规格" onChange={p => set({ page: p })} />
      </Card>
    </>
  )
}

function skuLabel(k) {
  const attrs = Object.entries(k.attributes || {}).map(([, v]) => v).filter(Boolean)
  return attrs.length ? attrs.join(' · ') : (k.colour && k.colour !== '默认' ? k.colour : '默认规格')
}
