'use client'
import { useEffect, useRef, useState } from 'react'
import { useUrlState } from '../../lib/url-state'
import { useListRequest } from '../../lib/use-list-request'
import { FABRIC_COLLECTION } from '@/lib/fabric'
import { PageHeader, ButtonLink, Button, Notice, Segmented, Tabs, useUnsavedWarning } from '../../ui'
import ProductList from './ProductList'
import StockView from './StockView'

const DEFAULTS = { view:'list', layout:'', sort:'', q:'', collection:'', status:'', filter:'', fabricType:'', page:'1' }
const preferences = ['collection','fabricType','layout','view','sort','stockSort','status']
const storageKey = 'osr.products.filters.v1'

export default function ProductsPage() {
  const [get, set] = useUrlState(DEFAULTS)
  const first = useRef(true)
  const [edits,setEdits] = useState({})
  const [conflicts,setConflicts] = useState({})
  const [saving,setSaving] = useState(false)
  const dirty = Object.keys(edits).length > 0
  useUnsavedWarning(dirty)
  const stock = get('view') === 'stock'
  const grid = !stock && (get('layout') === 'grid' || get('view') === 'grid')
  const q = get('q')
  const collection = get('collection')
  const productId = stock ? get('productId') : ''
  const legacy = get('filter')
  const status = stock && get('status') === 'attention' ? '' : get('status') || (legacy === 'low' ? 'warning' : legacy === 'out' ? 'out' : '')
  const sort = stock ? get('stockSort') : get('sort')

  useEffect(() => {
    try {
      if (first.current && !window.location.search) {
        first.current = false
        const saved = JSON.parse(sessionStorage.getItem(storageKey))
        if (saved) {
          const restored = Object.fromEntries(preferences.map(key => [key, saved[key] || '']))
          if (restored.view === 'grid') {
            restored.view = 'list'
            restored.layout = 'grid'
          } else if (!['list', 'stock'].includes(restored.view)) restored.view = 'list'
          set(restored)
          return
        }
      }
      first.current = false
      if (!productId && !legacy && status !== 'warning') {
        sessionStorage.setItem(storageKey,JSON.stringify(Object.fromEntries(preferences.map(key => [key,get(key)]))))
      }
    } catch { first.current = false }
  }, [get,set,stock,q,collection,productId,legacy,status])

  const params = new URLSearchParams({view: stock ? 'stock' : 'list', page:get('page')})
  for (const [key,value] of Object.entries({q,collection,sort,status,productId})) {
    if (value) params.set(key, value)
  }
  if (collection === FABRIC_COLLECTION && get('fabricType')) params.set('fabricType',get('fabricType'))
  const {data,setData,loading,error,reload} = useListRequest('/api/admin/products?' + params, {keepDataOnReload:true})
  const {data:counts,reload:reloadCounts} = useListRequest(stock || q || collection ? null : '/api/admin/products?view=counts',{keepDataOnReload:true})
  function refresh() { reload();reloadCounts() }
  function discardStock() {
    if (!dirty) return true
    if (!window.confirm('还有库存修改未保存，放弃这些修改并切换？')) return false
    setEdits({})
    setConflicts({})
    return true
  }
  function switchView(next) {
    if (saving || (next === 'stock') === stock) return
    if (next !== 'stock' && !discardStock()) return
    set({view:next,page:1,productId:'',filter:'',status:next === 'stock' && status === 'attention' ? '' : status})
  }
  function switchLayout(next) {
    if (saving || stock) return
    const nextGrid = next === 'grid'
    if (nextGrid === grid) return
    if (!discardStock()) return
    set({view:'list',layout:nextGrid ? 'grid' : '',page:1,productId:''})
  }

  return <div>
    <PageHeader title="商品" subtitle={'共 ' + (data?.total ?? '…') + (stock ? ' 个规格' : ' 件商品')}
      actions={<>
        {!stock && <Segmented label="商品显示方式" value={grid ? 'grid' : 'table'} onChange={switchLayout}
          options={[{value:'table',label:'表格'},{value:'grid',label:'图片'}]}/>}
        <ButtonLink href="/admin/products/new" variant="primary" icon="plus">新建商品</ButtonLink>
      </>}/>
    <Tabs label="商品视图" value={stock ? 'stock' : 'list'} onChange={switchView} tabs={[
      {key:'list',label:'商品'}, {key:'stock',label:'库存'},
    ]}/>
    {error && <Notice tone="danger">加载失败：{error} <Button size="sm" onClick={reload}>重试</Button></Notice>}
    {dirty && !stock && <Notice tone="warning">库存里有未保存的修改。<Button onClick={() => switchView('stock')}>返回库存</Button></Notice>}
    <ProductList data={data} loading={loading} reload={refresh} get={get} set={set} stockMode={stock} grid={grid}
      status={status} counts={counts}>
      {stock && <StockView data={data} setData={setData} loading={loading} reload={refresh} get={get} set={set}
        edits={edits} setEdits={setEdits} conflicts={conflicts} setConflicts={setConflicts} saving={saving} setSaving={setSaving}/>}
    </ProductList>
  </div>
}
