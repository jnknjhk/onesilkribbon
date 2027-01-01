'use client'
import { useEffect, useRef, useState } from 'react'
import { FABRIC_COLLECTION } from '@/lib/fabric'
import { useListRequest } from '../../lib/use-list-request'
import { money } from '../../lib/format'
import ProductProfit from './ProductProfit'
import p from './products.module.css'
import { Badge, Button, Input, Notice, SkeletonRows } from '../../ui'

export default function ProductStockEditor({ product, threshold, edits, conflicts, onEdit, saving, profit, profitError, reloadProfit, saved, refreshKey, onClose }) {
  const { data, error, loading, reload } = useListRequest('/api/admin/products?id=' + encodeURIComponent(product.id), { keepDataOnReload: true })
  const [costSku, setCostSku] = useState(null)
  const seenRefresh = useRef(refreshKey)
  useEffect(() => {
    if (seenRefresh.current === refreshKey) return
    seenRefresh.current = refreshKey
    reload()
  }, [refreshKey, reload])

  const detail = data?.product?.id === product.id ? data.product : null
  const skus = detail && Array.isArray(data.skus) ? data.skus : null
  const fabric = (detail || product).collection === FABRIC_COLLECTION
  const productActive = detail?.is_active !== false && product.is_active !== false

  return <div id={`stock-editor-${product.id}`} className={p.skuEditor}>
    <div className={p.skuEditorHead}>
      <div>
        <strong>规格库存</strong>
        <small>{skus ? '共 ' + skus.length + ' 个规格 · ' : ''}偏低 ≤ {threshold} · {fabric ? '真丝面料按米计（0.1 米）' : '按件计'} · 可跨页修改后统一保存</small>
      </div>
      {onClose && <Button size="sm" variant="ghost" onClick={onClose}>收起</Button>}
    </div>
    {error && skus && <Notice tone="danger">刷新规格失败：{error} <Button size="sm" onClick={reload}>重试</Button></Notice>}
    {loading && !skus ? <SkeletonRows rows={3}/> : error && !skus ? <Notice tone="danger">规格加载失败：{error} <Button size="sm" onClick={reload}>重试</Button></Notice>
      : !skus ? <SkeletonRows rows={3}/> : skus.length === 0 ? <div className={p.hint}>这个商品还没有规格。</div> : <>
        <div className={p.skuHead} aria-hidden="true"><span>商品 / 规格</span><span>价格</span><span>成本（元）</span><span>状态</span><span>库存</span></div>
        <div className={p.skuRows}>
          {skus.map(k => {
            const base = saved?.[k.id] ?? k.stock_qty
            const value = edits[k.id]?.value ?? String(base ?? 0)
            const conflict = conflicts[k.id]
            const qty = Number(base ?? 0)
            const active = k.is_active !== false && productActive
            const soldOut = fabric ? qty < 1 : qty <= 0
            const state = k.is_active === false ? <Badge>停用</Badge>
              : soldOut ? <Badge tone="danger">售罄</Badge>
              : qty <= threshold ? <Badge tone="warning">偏低</Badge>
              : <Badge tone="success">充足</Badge>
            return <div className={p.skuRow + (conflict ? ' ' + p.skuConflict : '')} key={k.id}>
              <div className={p.skuInfo}>
                <strong>{skuLabel(k)}</strong>
                <small>{k.sku_code}{detail?.is_active === false ? ' · 商品已下架' : ''}{k.is_active === false ? ' · 此规格已停用' : ''}</small>
              </div>
              <div className={p.skuCell} data-label="价格">{money(k.price_gbp)}{fabric && ' /米'}</div>
              <div className={p.skuCell} data-label="成本（元）">
                {profitError
                  ? <Button size="sm" variant="ghost" disabled={saving} aria-label={'重试加载成本 ' + k.sku_code} onClick={() => reloadProfit?.()}>重试</Button>
                  : <Button size="sm" variant="ghost" disabled={saving} aria-label={'编辑成本 ' + k.sku_code} onClick={() => setCostSku(k)}>
                      {!profit ? '…' : profit.model.costs[k.id] ?? (active ? '待补' : '已停用')}
                    </Button>}
              </div>
              <div className={p.skuCell} data-label="状态">{state}</div>
              <div className={p.skuQty}>
                <span className={p.skuQtyLabel}>库存</span>
                <Input size="sm" type="number" min={0} step={fabric ? 0.1 : 1} className={p.qtyInput}
                  aria-label={['库存', detail?.name || product.name, skuLabel(k)].filter(Boolean).join(' ')}
                  aria-invalid={!!conflict}
                  aria-describedby={conflict ? `stock-conflict-${k.id}` : undefined}
                  disabled={saving} value={value}
                  onChange={e => onEdit(k, e.target.value, base, fabric, product.id)} />
                {fabric && <small>米</small>}
                {conflict && <span id={`stock-conflict-${k.id}`} className={p.skuError}>{conflict}</span>}
              </div>
            </div>
          })}
        </div>
      </>}
    {costSku && detail && <ProductProfit scope={{product:detail, skus:[costSku]}} onSaved={reloadProfit} onClose={()=>setCostSku(null)}/>}
  </div>
}

function skuLabel(k) {
  const attrs = Object.entries(k.attributes || {}).map(([, v]) => v).filter(Boolean)
  return attrs.length ? attrs.join(' · ') : (k.colour && k.colour !== '默认' ? k.colour : '默认规格')
}
