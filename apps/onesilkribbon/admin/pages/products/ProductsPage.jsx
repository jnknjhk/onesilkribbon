'use client'
import ProfitSettings from '../settings/ProfitSettings'
import { useState } from 'react'
import { useUrlState } from '../../lib/url-state'
import { useListRequest } from '../../lib/use-list-request'
import { FABRIC_COLLECTION } from '@/lib/fabric'
import { PageHeader, Tabs, ButtonLink, Button, Notice } from '../../ui'
import ProductList from './ProductList'
import StockView from './StockView'

const DEFAULTS = { view: 'list', q: '', collection: '', status: '', filter: '', fabricCategory: '', fabricType: '', page: '1' }

export default function ProductsPage() {
  const [dirty, setDirty] = useState(false)
  const [get, set] = useUrlState(DEFAULTS)
  const view = ['stock', 'cost'].includes(get('view')) ? get('view') : 'list'
  const page = parseInt(get('page'), 10) || 1
  const q = get('q')
  const collection = get('collection')
  const status = get('status')
  const filter = get('filter')
  const isFabricList = view === 'list' && collection === FABRIC_COLLECTION

  const profitFilters = new URLSearchParams({ q, collection: view === 'stock' ? '' : collection })
  const params = new URLSearchParams({ view, page: String(page) })
  if (q) params.set('q', q)
  if (view === 'stock') {
    if (filter) params.set('filter', filter)
  } else {
    if (collection) params.set('collection', collection)
    if (status) params.set('status', status)
    if (isFabricList) {
      for (const key of ['fabricCategory', 'fabricType']) {
        if (get(key)) params.set(key, get(key))
      }
    }
  }
  const { data, setData, loading, error, reload } = useListRequest(view === 'cost' ? null : `/api/admin/products?${params.toString()}`, {
    keepPreviousData: isFabricList,
  })

  return (
    <div>
      <PageHeader title="商品" subtitle={view === 'cost' ? '按规格维护成本，库存和售价只读' : `共 ${data?.total ?? '…'} ${view === 'stock' ? '个 SKU' : '个商品'}`}
        actions={<>
          <ButtonLink href={'/admin/profit?' + profitFilters}>利润管理</ButtonLink>
          <ButtonLink href="/admin/products/new" variant="primary" icon="plus">新建商品</ButtonLink>
        </>} />
      <Tabs value={view} onChange={v => {
        if (v === view || (dirty && !window.confirm('修改尚未保存，放弃全部修改？'))) return
        setDirty(false)
        set({ view: v, page: 1, filter: '' })
      }}
        tabs={[{ key: 'list', label: '商品列表' }, { key: 'stock', label: '库存' }, { key: 'cost', label: '成本与毛利' }]} />
      {error && (
        <Notice tone="danger" style={{ marginBottom: 14 }}>
          加载失败：{error} <Button size="sm" onClick={reload}>重试</Button>
        </Notice>
      )}
      {view === 'cost'
        ? <ProfitSettings catalog onDirty={setDirty} initialSearch={q} initialCollection={collection} />
        : view === 'stock'
        ? <StockView onDirty={setDirty} data={data} setData={setData} loading={loading} reload={reload} get={get} set={set} />
        : <ProductList data={data} loading={loading} reload={reload} get={get} set={set} />}
    </div>
  )
}
