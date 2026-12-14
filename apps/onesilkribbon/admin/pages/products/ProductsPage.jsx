'use client'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { useUrlState } from '../../lib/url-state'
import { useListRequest } from '../../lib/use-list-request'
import { FABRIC_COLLECTION } from '@/lib/fabric'
import { PageHeader, Tabs, ButtonLink, Button, Notice } from '../../ui'
import Categories from './Categories'
import ProductList from './ProductList'
import StockView from './StockView'

const DEFAULTS = { view: 'list', layout: '', sort: '', q: '', collection: '', status: '', filter: '', fabricCategory: '', fabricType: '', page: '1' }

export default function ProductsPage() {
  const [dirty, setDirty] = useState(false)
  const [get, set] = useUrlState(DEFAULTS)
  const router = useRouter()
  const first = useRef(true)
  const view = ['stock', 'cost', 'categories'].includes(get('view')) ? get('view') : 'list'
  const page = parseInt(get('page'), 10) || 1
  const q = get('q')
  const collection = get('collection')
  const status = get('status')
  const filter = get('filter')
  useEffect(() => {
    if (view === 'cost') {
      router.replace('/admin/profit?' + new URLSearchParams({q,collection}))
      return
    }
    const key = 'osr.products.filters.v1'
    try {
      const fields = ['status','collection','fabricCategory','fabricType','layout','sort']
      if (first.current && !window.location.search) {
        first.current = false
        const saved = JSON.parse(sessionStorage.getItem(key))
        if (saved) {
          set(Object.fromEntries(fields.map(name => [name,saved[name] || ''])))
          return
        }
      }
      first.current = false
      if (view === 'list') sessionStorage.setItem(key,JSON.stringify(Object.fromEntries(fields.map(name => [name,get(name)]))))
    } catch { first.current = false }
  }, [get,set,view,router,q,collection])
  const isFabricList = view === 'list' && collection === FABRIC_COLLECTION

  const params = new URLSearchParams({ view, page: String(page) })
  if (view === 'categories') {
    params.set('collection', FABRIC_COLLECTION)
    params.set('pageSize','1')
  }
  if (q && view !== 'categories') params.set('q', q)
  if (view === 'stock') {
    if (filter) params.set('filter', filter)
  } else if (view === 'list') {
    if (get('sort')) params.set('sort',get('sort'))
    if (collection) params.set('collection', collection)
    if (status) params.set('status', status)
    if (isFabricList) {
      for (const key of ['fabricCategory', 'fabricType']) {
        if (get(key)) params.set(key, get(key))
      }
    }
  }
  const { data, setData, loading, error, reload } = useListRequest(view === 'cost' ? null : `/api/admin/products?${params.toString()}`, {
    keepDataOnReload: true,
  })

  if (view === 'cost') return null
  return (
    <div>
      <PageHeader title="商品" subtitle={view === 'categories' ? '管理真丝面料的分类和布种' : `共 ${data?.total ?? '…'} ${view === 'stock' ? '个规格' : '件商品'}`}
        actions={<ButtonLink href="/admin/products/new" variant="primary" icon="plus">新建商品</ButtonLink>} />
      <Tabs value={view} onChange={v => {
        if (v === view || (dirty && !window.confirm('修改尚未保存，放弃全部修改？'))) return
        setDirty(false)
        set({ view: v, page: 1, filter: '' })
      }}
        tabs={[{ key: 'list', label: '商品列表' }, { key: 'stock', label: '库存' }, { key: 'categories', label: '分类管理' }]} />
      {error && (
        <Notice tone="danger" style={{ marginBottom: 14 }}>
          加载失败：{error} <Button size="sm" onClick={reload}>重试</Button>
        </Notice>
      )}
      {view === 'categories'
        ? <Categories data={data} loading={loading} reload={reload} set={set} />
        : view === 'stock'
        ? <StockView onDirty={setDirty} data={data} setData={setData} loading={loading} reload={reload} get={get} set={set} />
        : <ProductList data={data} loading={loading} reload={reload} get={get} set={set} />}
    </div>
  )
}
