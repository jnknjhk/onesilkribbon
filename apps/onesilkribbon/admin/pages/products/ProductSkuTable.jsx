'use client'
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { displayImageUrl } from '@/lib/display-image-admin'
import { fabricColourDisplayName, fabricSkuColour, normalizeColourName } from '@/lib/fabric'
import { variantImage, skuAttributes } from '@/lib/product-variants'
import MediaPicker from '../../MediaPicker'
import { Card, Input, Checkbox, Button, Modal, ConfirmDialog, Pager, styles as s } from '../../ui'
import { colourField, promote } from './product-presentation'
import { clampPage, planSkuReveal, skuRowKey } from './product-editor-helpers'
import p from './products.module.css'

const PAGE_SIZE = 100

// 与 lib/fabric.js 的 normalizeColourName / product-presentation 共用同一套
// 颜色匹配规则：NFKC、去首尾空白、小写并合并连续空白。
export const normalizeFabricColourName = normalizeColourName

export function skuThumbnail(product, sku, fabricMode) {
  if (!fabricMode) return variantImage(product, sku)
  const shadeKey = normalizeFabricColourName(fabricSkuColour(sku))
  const options = (product.attribute_config || []).find(a => colourField(a.name))?.options || []
  const option = shadeKey && options.find(o =>
    normalizeFabricColourName(o?.value) === shadeKey && String(o?.image ?? '').trim())
  return sku.images?.find(src => src?.trim()) || option?.image
}

export function skuRowLabel(sku, attrs) {
  const shade = fabricSkuColour(sku)
  const values = Object.values(attrs || sku?.attributes || {}).filter(Boolean)
  const parts = [...new Set([shade, ...values].filter(Boolean).map(String))]
  return parts.join(' / ') || sku?.sku_code || '该规格'
}

const SkuRow = memo(function SkuRow({ sku: k, rowKey, index: i, product, ribbon, fabricMode, names, updateSku, updateAttr, commitAttr, requestRemove, select }) {
  const src = skuThumbnail(product, k, fabricMode)
  const shade = fabricSkuColour(k)
  const attrs = ribbon ? skuAttributes(product, k) : (k.attributes || {})
  const rowLabel = skuRowLabel(k, attrs)
  const changed = k.id && (Number(k.stock_qty) || 0) !== (Number(k._loaded_stock_qty) || 0)
  return <div data-variant="" data-variant-key={rowKey} role="group" aria-label={'规格 ' + rowLabel} className={p.variant}>
    <button type="button" className={p.skuPhoto} aria-label={'管理规格图片 ' + rowLabel} onClick={() => select(i)}>
      {src ? <img loading="lazy" alt="" src={displayImageUrl(src, 160)} /> : '＋图'}
    </button>
    <div className={p.attrs}>
      {names.map((n, j) => {
        const attrLabel = colourField(n) ? '颜色 / 色号' : ({ Width: '宽度', Length: '长度' })[n] || n
        return <label key={j}>{attrLabel}
          <Input size="sm" aria-label={attrLabel + ' ' + rowLabel} value={k.attributes?.[n] ?? attrs?.[n] ?? (colourField(n) ? shade : '')}
            onFocus={e => { e.currentTarget.dataset.original = e.currentTarget.value }}
            onChange={e => updateAttr(i, n, e.target.value)}
            onBlur={e => commitAttr(i, n, e.target.value, e.currentTarget.dataset.original)} />
        </label>
      })}
      {!names.length && <strong>{k.sku_code || shade || '规格 ' + (i + 1)}</strong>}
      {fabricMode && <div className={p.swatch}>
        <input type="color" aria-label={'选择色值 ' + rowLabel} value={/^#[a-f\d]{6}$/i.test(k.colour_hex) ? k.colour_hex : '#D4C5B0'}
          onChange={e => updateSku(i, { colour_hex: e.target.value })} />
        <span>{fabricColourDisplayName(shade) || '未命名'}</span>
        <input aria-label={'色值 ' + rowLabel} placeholder="#D4C5B0" maxLength={7} value={k.colour_hex || ''} onChange={e => updateSku(i, { colour_hex: e.target.value })} />
      </div>}
    </div>
    <label>{fabricMode ? '价格 (£/米)' : '价格 (£)'}
      <Input size="sm" type="number" min="0" step="0.01" value={k.price_gbp ?? ''} placeholder="未定价"
        aria-label={[fabricMode ? '价格 (£/米)' : '价格 (£)', rowLabel].join(' ')}
        onChange={e => updateSku(i, { price_gbp: e.target.value })} />
    </label>
    <label>{fabricMode ? '库存（米）' : '库存'}
      <Input size="sm" type="number" min="0" step={fabricMode ? 0.1 : 1} value={k.stock_qty ?? ''}
        aria-label={[fabricMode ? '库存（米）' : '库存', rowLabel].join(' ')}
        onChange={e => updateSku(i, { stock_qty: e.target.value })} />
      {changed && <small>原来 {k._loaded_stock_qty ?? 0}</small>}
    </label>
    <div className={p.skuState}>
      <Checkbox checked={k.is_active !== false} onChange={v => updateSku(i, { is_active: v })}>{k.is_active === false ? '停用' : '启用'}</Checkbox>
      <Button iconOnly size="sm" variant="ghost" icon="trash" aria-label={'删除规格 ' + rowLabel} onClick={() => requestRemove(i)} />
    </div>
  </div>
})

export default function ProductSkuTable({ product, skus, attrNames, fabricMode, deletedSkuIds, reveal, onUpdate, onUpdateAttr, onCommitAttr, onRemove, onAdd, onBatch }) {
  const [selected, select] = useState(null)
  const [picking, pick] = useState(false)
  const [query, search] = useState('')
  const [page, setPage] = useState(1)
  const [pendingDelete, setPendingDelete] = useState(null)
  const [pendingReveal, setPendingReveal] = useState(null)
  const containerRef = useRef(null)
  const latest = useRef({})
  useEffect(() => {
    latest.current = { skus, onUpdate, onUpdateAttr, onCommitAttr, onRemove }
  }, [skus, onUpdate, onUpdateAttr, onCommitAttr, onRemove])
  const updateSku = useCallback((i, patch) => latest.current.onUpdate(i, patch), [])
  const updateAttr = useCallback((i, n, value) => latest.current.onUpdateAttr(i, n, value), [])
  const commitAttr = useCallback((i, n, value, original) => latest.current.onCommitAttr?.(i, n, value, original), [])
  const requestRemove = useCallback(i => {
    const sku = latest.current.skus[i]
    if (!sku) return
    if (sku.id) setPendingDelete(sku)
    else latest.current.onRemove(i)
  }, [])

  const ribbon = product.collection.includes('ribbon')
  const namesKey = (attrNames.length ? attrNames : ribbon ? ['Colour', 'Width', 'Length'] : []).join('\u0001')
  const names = useMemo(() => namesKey ? namesKey.split('\u0001') : [], [namesKey])
  const current = selected == null ? null : skus[selected]
  const images = current?.images || []
  const title = fabricMode ? '颜色与库存' : product.collection.includes('ribbon') ? '丝带规格与库存' : '价格与库存'
  function editImages(next) { onUpdate(selected, { images: next }) }
  const deferredQuery = useDeferredValue(query)
  const term = deferredQuery.trim().toLowerCase()
  const matchesQuery = useCallback((k, searchTerm) => !searchTerm ||
    [k.colour, k.sku_code, ...Object.values(k.attributes || {}), fabricColourDisplayName(fabricSkuColour(k))]
      .join(' ').toLowerCase().includes(searchTerm), [])
  const rows = skus.map((k, i) => ({ k, i, key: skuRowKey(k, i) }))
    .filter(({ k }) => matchesQuery(k, term))
  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE))
  const currentPage = clampPage(page, pageCount)
  const pageRows = rows.length > PAGE_SIZE ? rows.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE) : rows

  // Keep the stored page in range when search/delete/batch shrinks the list,
  // but never overwrite a reveal that is waiting for useDeferredValue(query)
  // to catch up with the cleared search.
  useEffect(() => {
    if (pendingReveal) return
    const next = clampPage(page, pageCount)
    if (next !== page) setPage(next)
  }, [page, pageCount, pendingReveal])

  // ProductEditor asks the table to reveal/focus a SKU by its stable key
  // (validation errors, newly added row). Clear the search if it hides the
  // row and move to the page that contains it instead of indexing the DOM.
  const revealKey = reveal?.key || ''
  const revealNonce = reveal?.nonce ?? null
  useEffect(() => {
    if (!revealKey) return
    const plan = planSkuReveal({
      skus, query, key: revealKey, pageSize: PAGE_SIZE,
      matches: k => matchesQuery(k, query.trim().toLowerCase()),
    })
    if (!plan.found) { setPendingReveal(null); return }
    if (plan.query !== query) search(plan.query)
    if (plan.page !== page) setPage(plan.page)
    setPendingReveal({ key: plan.key, nonce: revealNonce })
  }, [revealKey, revealNonce]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!pendingReveal) return
    const key = pendingReveal.key
    if (!skus.some((k, i) => skuRowKey(k, i) === key)) { setPendingReveal(null); return }
    // While the deferred search still holds the old filtered rows, pageCount
    // can be smaller than the target page; wait for it to settle and recompute
    // the page from the settled rows before scrolling/focusing.
    if (deferredQuery !== query) return
    const targetIndex = rows.findIndex(row => row.key === key)
    if (targetIndex < 0) { setPendingReveal(null); return }
    const targetPage = Math.floor(targetIndex / PAGE_SIZE) + 1
    if (page !== targetPage) { setPage(targetPage); return }
    if (!pageRows.some(row => row.key === key)) return
    const frame = requestAnimationFrame(() => {
      const nodes = containerRef.current?.querySelectorAll?.('[data-variant-key]') || []
      let row = null
      for (const node of nodes) {
        if (node.getAttribute?.('data-variant-key') === key) { row = node; break }
      }
      row?.scrollIntoView?.({ block: 'center' })
      row?.querySelector?.('input')?.focus?.()
      setPendingReveal(null)
    })
    return () => cancelAnimationFrame(frame)
  }, [pendingReveal, deferredQuery, query, rows, page, pageRows, skus])

  function confirmRemove() {
    const sku = pendingDelete
    setPendingDelete(null)
    if (!sku) return
    const index = latest.current.skus.indexOf(sku)
    if (index !== -1) latest.current.onRemove(index)
  }

  return <Card title={title + ' · ' + skus.length} subtitle={fabricMode ? '按米计价，库存可填至 0.1 米。' : '每行对应一种可单独销售的规格。'}
    actions={<>{skus.length > 0 && <Button size="sm" disabled={!!query} title={query ? '清除规格搜索后可批量操作' : undefined} onClick={onBatch}>批量调整</Button>}
      <Button size="sm" icon="plus" onClick={onAdd}>{fabricMode ? '添加颜色' : '添加规格'}</Button></>}>
    {(skus.length > 8 || query) && <Input value={query} type="search" aria-label="搜索规格" placeholder="搜索色号、名称或规格" onChange={e => { search(e.target.value); setPage(1) }} />}
    {!rows.length && <div className={s.fieldHint}>{skus.length ? '没有匹配的规格' : '添加单个规格，或展开规格选项批量生成。'}</div>}
    <div className={p.variants} ref={containerRef} style={{ maxHeight: 'min(60dvh, 720px)', overflowY: 'auto', overscrollBehavior: 'contain' }}>
      {pageRows.map(({ k, i, key }) => <SkuRow key={key} rowKey={key} sku={k} index={i} product={product} ribbon={ribbon}
        fabricMode={fabricMode} names={names} updateSku={updateSku} updateAttr={updateAttr} commitAttr={commitAttr}
        requestRemove={requestRemove} select={select} />)}
    </div>
    {pageCount > 1 && <Pager page={currentPage} totalPages={pageCount} total={rows.length} onChange={setPage} unit="个规格" />}
    {!!deletedSkuIds.length && <span className={s.muted}>保存后删除 {new Set(deletedSkuIds).size} 个规格，有订单记录的改为停用。</span>}
    <Modal open={!!current} title="规格图片" onClose={() => select(null)} width={470}>
      {current && <div className={s.stack}>
        <strong>{Object.values(current.attributes || {}).filter(Boolean).join(' / ') || current.colour}</strong>
        <div className={s.fieldHint}>优先显示第一张规格图。上传只影响当前规格，移除后会重新使用匹配的选项图。</div>
        {!images.length && skuThumbnail(product, current, fabricMode) && <div className={p.binding}>
          <img width="70" src={displayImageUrl(skuThumbnail(product, current, fabricMode), 160)} alt="继承图片" />沿用选项或商品图
        </div>}
        {images.map((url, i) => <div key={i} className={p.binding}>
          <img width="70" src={displayImageUrl(url, 160)} alt={'规格图 ' + (i + 1)} />
          {i === 0 ? '首图' : <Button size="sm" onClick={() => editImages(promote(images, url))}>设为首图</Button>}
          <Button size="sm" onClick={() => editImages(images.filter((_, j) => i !== j))}>移除</Button>
        </div>)}
        <Button onClick={() => pick(true)}>上传或从媒体库选择</Button>
      </div>}
    </Modal>
    <MediaPicker open={picking} multiple namespace="product" onClose={() => pick(false)}
      onSelect={urls => editImages([...new Set([...images, ...urls])])} />
    <ConfirmDialog open={!!pendingDelete} title="删除规格" danger confirmLabel="删除"
      message={pendingDelete ? `确定删除规格「${skuRowLabel(pendingDelete)}」吗？保存后，没有订单记录的规格会被永久删除；有订单记录的只会停用。` : ''}
      onCancel={() => setPendingDelete(null)} onConfirm={confirmRemove} />
  </Card>
}
