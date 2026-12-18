'use client'
import { storefrontCopy } from '@/lib/storefront-copy'
import { displayImageUrl } from '@/lib/display-image-admin'
import { Fragment, useEffect, useState } from 'react'
import { FABRIC_COLLECTION } from '@/lib/fabric'
import { useAdminConfig, collectionLabel } from '../../config'
import { api } from '../../lib/api'
import { useListRequest } from '../../lib/use-list-request'
import { money } from '../../lib/format'
import { parseStockQuantity } from '../../lib/stock-quantity'
import QuickProduct from './QuickProduct'
import FabricTypeManager from './FabricTypeManager'
import ProductStockEditor from './ProductStockEditor'
import { activeProductQuery, productSearchPatch } from './product-editor-helpers'
import p from './products.module.css'
import {
  Card, Modal, SearchInput, Select, DataTable, Pager, Badge, Button,
  EmptyState, Icon, Notice, useToast, useUnsavedWarning, styles as s,
} from '../../ui'

export default function ProductList({ data, loading, reload, get, set, grid, status, counts }) {
  const cfg = useAdminConfig()
  const toast = useToast()
  const rawQ = get('q')
  const q = activeProductQuery(rawQ).toLowerCase()
  const collection = get('collection')
  const focused = get('productId')
  const sortKey = 'sort'
  const isFabric = collection === FABRIC_COLLECTION
  const catalog = isFabric ? data?.fabricCatalog : null
  const fabricType = loading ? get('fabricType') : catalog?.type || ''
  const typeFilter = get('fabricType')
  const page = (catalog || status === 'attention') && data && !loading ? data.page : parseInt(get('page'), 10) || 1
  const [search, setSearch] = useState(get('q'))
  const [quick, setQuick] = useState(null)
  const [zoom, show] = useState('')
  const [managing, setManaging] = useState(false)
  const [openIds, setOpenIds] = useState({})
  const [edits, setEdits] = useState({})
  const [conflicts, setConflicts] = useState({})
  const [saving, setSaving] = useState(false)
  const [savedStocks, setSavedStocks] = useState({})
  const [refreshKey, setRefreshKey] = useState(0)
  const dirtyIds = Object.keys(edits)
  const dirty = dirtyIds.length > 0
  useUnsavedWarning(dirty)

  const products = data?.products || []
  const anyOpen = products.some(item => isStockOpen(item.id))
  const { data: profit, error: profitError, reload: reloadProfit } = useListRequest(anyOpen ? '/api/admin/profit?view=model' : null)

  const queryText = rawQ
  useEffect(() => {
    setSearch(prev => activeProductQuery(prev) === activeProductQuery(queryText) ? prev : queryText)
  }, [queryText])
  useEffect(() => {
    const patch = productSearchPatch(search, get('q'))
    if (!patch) return
    const t = setTimeout(() => {
      if (productSearchPatch(search, get('q'))) set(patch)
    }, 250)
    return () => clearTimeout(t)
  }, [search]) // eslint-disable-line react-hooks/exhaustive-deps

  const hasFilters = !!(q || collection || status || typeFilter || focused)
  const dirtyProducts = new Set(Object.values(edits).map(entry => entry.productId).filter(Boolean))

  function isStockOpen(id) {
    return focused === id ? openIds[id] !== false : openIds[id] === true
  }
  function openStock(id) {
    if (isStockOpen(id)) return
    setOpenIds(prev => ({ ...prev, [id]: true }))
    setSavedStocks(prev => {
      if (!(id in prev)) return prev
      const next = { ...prev }
      delete next[id]
      return next
    })
  }
  function toggleStock(id) {
    if (isStockOpen(id)) {
      setOpenIds(prev => ({ ...prev, [id]: false }))
      return
    }
    openStock(id)
  }
  function editStock(k, value, base, fabric, productId) {
    const fresh = conflicts[k.id]
    setEdits(prev => {
      const next = { ...prev }
      if (value === String(base ?? 0)) delete next[k.id]
      else next[k.id] = { value, expected: !fresh && prev[k.id] ? prev[k.id].expected : base, fabric, productId, code: k.sku_code }
      return next
    })
    setConflicts(prev => {
      if (!(k.id in prev)) return prev
      const next = { ...prev }
      delete next[k.id]
      return next
    })
  }
  function discardConflict(id) {
    setEdits(prev => {
      if (!(id in prev)) return prev
      const next = { ...prev }
      delete next[id]
      return next
    })
    setConflicts(prev => {
      if (!(id in prev)) return prev
      const next = { ...prev }
      delete next[id]
      return next
    })
  }
  async function saveStock() {
    if (saving || !dirtyIds.length) return
    const updates = dirtyIds.map(id => ({
      id, stock_qty: parseStockQuantity(edits[id].value, { allowFraction: edits[id].fabric }), expected: edits[id].expected,
    }))
    if (updates.some(u => u.stock_qty === null)) { toast.error('库存须为非负数。真丝面料可按 0.1 米填写。'); return }
    const openProductIds = new Set(products.filter(item => isStockOpen(item.id)).map(item => item.id))
    const outside = dirtyIds.filter(id => !openProductIds.has(edits[id].productId)).length
    if (outside && !window.confirm('包含当前展开商品外的 ' + outside + ' 项库存，确认保存全部 ' + updates.length + ' 项？')) return
    setSaving(true)
    try {
      const { results } = await api('/api/admin/stock', { method: 'PATCH', body: { updates } })
      const conf = {}
      const savedByProduct = {}
      for (const r of results) {
        const entry = edits[r.id]
        if (r.ok || r.conflict) {
          if (entry?.productId) (savedByProduct[entry.productId] ||= {})[r.id] = r.ok ? r.stock_qty : r.current
        }
        if (!r.ok) conf[r.id] = r.error
      }
      for (const [productId, values] of Object.entries(savedByProduct)) {
        setSavedStocks(prev => ({ ...prev, [productId]: { ...(prev[productId] || {}), ...values } }))
      }
      setEdits(prev => {
        const next = { ...prev }
        for (const r of results) {
          if (r.ok) delete next[r.id]
          else if (r.conflict && next[r.id]) next[r.id] = { ...next[r.id], expected: r.current }
        }
        return next
      })
      setConflicts(conf)
      const ok = results.filter(r => r.ok).length
      if (ok) toast.success(`已保存 ${ok} 个规格的库存`)
      if (Object.keys(conf).length) toast.error(`${Object.keys(conf).length} 个规格未保存，请核对提示后重试`)
      reload()
      if (ok && page > 1 && ['low', 'out', 'warning'].includes(get('status'))) set({ page: 1 })
      setRefreshKey(key => key + 1)
    } catch (e) { toast.error('保存失败：' + e.message) }
    setSaving(false)
  }

  const edit = product => <Button size="sm" onClick={() => {
    if (dirty) { toast.error('请先保存或撤销库存修改'); return }
    setQuick(product.id)
  }}>编辑</Button>
  function thumb(product) {
    const url = product.images?.[0]
    return url ? <button className={p.zoom} aria-label={'放大 ' + product.name} onClick={() => show(url)}>
      <img loading="lazy" src={displayImageUrl(url, grid ? 480 : 160)} alt=""/>
    </button> : <span className={p.blank}><Icon name="image"/></span>
  }
  function name(product) {
    return <div className={p.name}>
      <strong>{product.storefrontName || product.name} {product.is_featured && <Icon name="star" size={14}/>}</strong>
      {product.internal_name && <small>内部 · {product.internal_name}</small>}
      {!!product.issues?.length && <small className={p.issue} title={product.issues.join(' · ')}>{product.issues[0]}{product.issues.length>1 ? ' 等 ' + product.issues.length + ' 项' : ''}</small>}
      <small>{collectionLabel(cfg,product.collection)} · {product.sku_count} {product.collection === FABRIC_COLLECTION ? '种颜色' : '个规格'}</small>
      {product.fabric && <small>{[product.fabric.type,product.fabric.momme && product.fabric.momme + ' 姆米'].filter(Boolean).join(' · ')}</small>}
    </div>
  }
  function price(product) {
    return <span>
      {product.min_price == null ? (product.catalogueOnly ? '—' : '未定价') : money(product.min_price) + (product.min_price === product.max_price ? '' : ' – ' + money(product.max_price))}
      {product.min_price != null && product.collection === FABRIC_COLLECTION && ' /米'}
    </span>
  }
  function stock(product) {
    if (product.catalogueOnly) return '仅展示'
    const open = isStockOpen(product.id)
    return <div className={p.stockLinks}>
      <button type="button" className={p.stockEdit} aria-expanded={open} aria-controls={`stock-editor-${product.id}`} onClick={() => toggleStock(product.id)}>
        <strong>{product.stock_total}{product.collection === FABRIC_COLLECTION ? ' 米' : ' 件'}</strong>
        <span>{open ? '收起' : '改库存'}</span>
      </button>
      {product.is_active !== false && product.out_count > 0 && <button type="button" className={p.out} onClick={() => openStock(product.id)}>{product.out_count} 售罄</button>}
      {product.is_active !== false && product.low_count > 0 && <button type="button" className={p.low} onClick={() => openStock(product.id)}>{product.low_count} 偏低</button>}
    </div>
  }
  function state(product) {
    const active = product.is_active !== false
    return <Badge tone={active ? 'success' : 'neutral'}>{active ? '上架中' : '已下架'}</Badge>
  }
  function stockEditor(product) {
    return <ProductStockEditor key={product.id} product={product} threshold={data?.lowStockThreshold ?? 3}
      edits={edits} conflicts={conflicts} onEdit={editStock} saving={saving}
      profit={profit} profitError={profitError} reloadProfit={reloadProfit}
      saved={savedStocks[product.id]} refreshKey={refreshKey}
      onClose={() => setOpenIds(prev => ({ ...prev, [product.id]: false }))}/>
  }

  function exportCurrentPageCsv() {
    if (!products.length) return
    const esc = v => {
      let str = v == null ? '' : String(v)
      if (/^[=+\-@\t\r]/.test(str)) str = "'" + str
      str = str.replace(/[\u0000-\u001f\u007f]/g, ' ')
      return /[",\r\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str
    }
    const header = ['Name', 'Internal Name', 'Collection', 'Status', 'SKUs', 'Min Price GBP', 'Max Price GBP', 'Total Stock', 'Issues']
    const lines = [header.map(esc).join(',')]
    for (const item of products) {
      lines.push([
        item.storefrontName || item.name,
        item.internal_name || '',
        collectionLabel(cfg, item.collection),
        item.is_active !== false ? 'Active' : 'Inactive',
        item.sku_count ?? 0,
        item.min_price ?? '',
        item.max_price ?? '',
        item.stock_total ?? '',
        (item.issues || []).join('; '),
      ].map(esc).join(','))
    }
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `products-page-${page}-${new Date().toISOString().slice(0, 10)}.csv`
    document.body.appendChild(a); a.click(); a.remove()
    URL.revokeObjectURL(url)
    toast.success(`已导出当前页 ${products.length} 个商品`)
  }

  return (
    <>
      <div className={s.toolbar + ' ' + p.controls}>
        <SearchInput value={search} onChange={setSearch} placeholder="名称、颜色、规格" minLength={2} style={{ flex: '1 1 245px', minWidth: 0 }} />
        <Select aria-label="商品系列" value={collection} style={{flex:'1 1 150px',maxWidth:240}}
          onChange={e => set({ productId:'', collection: e.target.value, fabricType: '', page: 1 })}>
          <option value="">全部系列</option>
          {cfg.collections.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
        </Select>
        <Select aria-label="商品排序" value={get(sortKey)} style={{width:160}} onChange={e => set({[sortKey]:e.target.value,page:1})}>
          <option value="">最新添加</option><option value="old">最早添加</option>
          <option value="name">名称排序</option><option value="position">店铺顺序</option>
        </Select>
        <Button size="sm" icon="download" disabled={!products.length} onClick={exportCurrentPageCsv}>导出 CSV</Button>
      </div>
      <div className={p.filters}>
        {[['','全部商品'],['active','上架中'],['inactive','已下架'],['low','库存偏低'],['out','已售罄'],['attention','待完善']].map(([value,label]) =>
          <button key={value} aria-pressed={status === value} onClick={() => set({status:value,filter:'',page:1})}>
            {label}{!q && !collection && !focused && !typeFilter && counts?.[value || 'all'] != null && <span className={p.number}>{counts[value || 'all']}</span>}
          </button>)}
      </div>
      {status === 'attention' && <div className={p.hint}>按商品资料检查。打开商品时检查图片加载，提示不会影响上架。</div>}
      {focused && <div className={s.summaryLine}>仅看此商品 {storefrontCopy(data?.products?.[0]?.name) || '…'}
        <Button size="sm" onClick={() => set({productId:'',page:1})}>取消限定</Button>
      </div>}
      {status === 'warning' && <div className={s.summaryLine}>库存预警 · 含偏低与售罄的在售规格
        <Button size="sm" onClick={() => set({status:'',filter:'',page:1})}>清除预警筛选</Button>
      </div>}
      {(status === 'low' || status === 'out') && <div className={p.hint}>
        至少一个在售规格{status === 'low' ? '库存偏低' : '已售罄'}，点库存列可展开直接补货。
      </div>}
      {isFabric && data?.fabricCatalog === null && <Notice>布种管理尚未启用，请先执行数据库迁移。</Notice>}
      {catalog && <div className={s.toolbar}>
        <Select aria-label="布种" value={fabricType} style={{width:260}}
          onChange={e => set({fabricType:e.target.value,page:1})}>
          <option value="">全部布种</option>
          {catalog.types.map(t => <option key={t.id} value={t.id}>{t.label}{t.nameEn ? ` — ${t.nameEn}` : ''} · {t.count}</option>)}
        </Select>
        <Button icon="layers" onClick={() => setManaging(true)}>布种管理</Button>
      </div>}
      {Object.keys(conflicts).map(id => <Notice key={id} tone="danger">{edits[id]?.code || '规格'} · {conflicts[id]}，请重新核对后编辑，或
        <Button size="sm" disabled={saving} onClick={() => discardConflict(id)}>放弃此项</Button></Notice>)}
      {dirtyIds.length > 500 && <Notice tone="danger">一次最多保存 500 个规格，请减少修改数量。</Notice>}
      {dirty && <div className={p.saveStock}>
        <Button disabled={saving} onClick={() => {
          if (window.confirm('放弃所有尚未保存的库存修改？')) { setEdits({}); setConflicts({}) }
        }}>撤销全部修改</Button>
        <Button variant="primary" icon="check" disabled={dirtyIds.length > 500 || !!Object.keys(conflicts).length} loading={saving} onClick={saveStock}>
          保存 {dirtyIds.length} 处修改
        </Button>
      </div>}
      <Card padded={false} className={p.catalog}>
        {grid && products.length > 0 ? <div className={p.cards}>
          {products.map(item => <Fragment key={item.id}>
            <article className={p.tile}>
              {thumb(item)}
              <div className={p.row}>{name(item)}</div>
              <div className={p.row}>{price(item)}{state(item)}</div>
              <div className={p.row}>{stock(item)}{edit(item)}</div>
            </article>
            {isStockOpen(item.id) && <div className={p.stockPanel}>{stockEditor(item)}</div>}
          </Fragment>)}
        </div> : <DataTable loading={loading && !data} rows={products}
          empty={<EmptyState icon="tag" title={hasFilters ? '没有符合条件的商品' : '还没有商品'} />}
          rowClassName={item => dirtyProducts.has(item.id) ? s.rowSelected : ''}
          isExpanded={item => isStockOpen(item.id)}
          renderExpanded={stockEditor}
          columns={[
            {key:'name',header:'商品',primary:true,render:item => <div className={p.row}>{thumb(item)}{name(item)}</div>},
            {key:'price',header:'价格',render:price},
            {key:'stock',header:'库存',render:stock},
            {key:'status',header:'状态',render:state},
            {key:'more',header:'操作',render:edit},
          ]}/>}
        <Pager page={page} totalPages={data?.totalPages} total={data?.total} unit="款" onChange={v => set({page:v})}/>
      </Card>
      {quick && <QuickProduct key={quick} id={quick} close={() => setQuick(null)}
        reload={() => { reload(); setRefreshKey(key => key + 1) }} onCostSaved={reloadProfit}/>}
      <Modal open={!!zoom} onClose={() => show('')} title="商品图片" width={820}>
        {zoom && <img src={displayImageUrl(zoom,1200)} alt="商品大图" className={s.zoomImage}/>}
      </Modal>
      {managing && <FabricTypeManager onClose={() => setManaging(false)} onSaved={reload} />}
    </>
  )
}
