'use client'
import { useEffect, useRef, useState } from 'react'
import { useUrlState } from '../../lib/url-state'
import { useListRequest } from '../../lib/use-list-request'
import { FABRIC_COLLECTION } from '@/lib/fabric'
import { PageHeader, ButtonLink, Button, Notice, Segmented, useUnsavedWarning, styles as s } from '../../ui'
import Categories from './Categories'
import ProductList from './ProductList'
import ProductProfit from './ProductProfit'
import StockView from './StockView'
import p from './products.module.css'

const DEFAULTS = { view:'list', layout:'', sort:'', q:'', collection:'', status:'', filter:'', fabricCategory:'', fabricType:'', page:'1' }
const preferences = ['collection','fabricCategory','fabricType','layout','view','sort','stockSort','status']
const storageKey = 'osr.products.filters.v1'

export default function ProductsPage() {
  const [get, set] = useUrlState(DEFAULTS)
  const [costDirty,setCostDirty] = useState(false)
  const [costSaving,setCostSaving] = useState(false)
  const first = useRef(true)
  const [edits,setEdits] = useState({})
  const [conflicts,setConflicts] = useState({})
  const [saving,setSaving] = useState(false)
  const dirty = Object.keys(edits).length > 0
  useUnsavedWarning(dirty)
  const view = ['stock', 'cost', 'categories'].includes(get('view')) ? get('view') : 'list'
  const cost = view === 'cost'
  const stock = view === 'stock'
  const categories = view === 'categories'
  const q = get('q')
  const collection = get('collection')
  const productId = stock ? get('productId') : ''
  const legacy = get('filter')
  const status = stock && get('status') === 'attention' ? '' : get('status') || (legacy === 'low' ? 'warning' : legacy === 'out' ? 'out' : '')
  const sort = stock ? get('stockSort') : get('sort')
  const mode = cost ? 'cost' : stock ? 'stock' : get('layout') === 'grid' ? 'grid' : 'list'

  useEffect(() => {
    try {
      if (first.current && !window.location.search) {
        first.current = false
        const saved = JSON.parse(sessionStorage.getItem(storageKey))
        if (saved) {
          set(Object.fromEntries(preferences.map(key => [key,saved[key] || ''])))
          return
        }
      }
      first.current = false
      if (!cost && !categories && !productId && !legacy && status !== 'warning') {
        sessionStorage.setItem(storageKey,JSON.stringify(Object.fromEntries(preferences.map(key => [key,get(key)]))))
      }
    } catch { first.current = false }
  }, [get,set,view,cost,q,collection,categories,productId,legacy,status])

  const params = new URLSearchParams({view,page:get('page')})
  if (categories) {
    params.set('collection',FABRIC_COLLECTION)
    params.set('pageSize','1')
  } else {
    for (const [key,value] of Object.entries({q,collection,sort,status,productId})) {
      if (value) params.set(key,value)
    }
    if (collection === FABRIC_COLLECTION) {
      for (const key of ['fabricCategory','fabricType']) if (get(key)) params.set(key,get(key))
    }
  }
  const {data,setData,loading,error,reload} = useListRequest(cost ? null : '/api/admin/products?' + params, {keepDataOnReload:true})
  const {data:counts,reload:reloadCounts} = useListRequest(cost || categories || stock || q || collection ? null : '/api/admin/products?view=counts',{keepDataOnReload:true})
  function refresh() { reload();reloadCounts() }
  function switchMode(next) {
    if (saving || costSaving || (!categories && mode === next)) return
    if (cost && costDirty && !window.confirm('成本或试算参数尚未保存，确认放弃并切换？')) return
    if (cost) setCostDirty(false)
    if (dirty && next !== 'stock') {
      if (!window.confirm('还有库存修改未保存，放弃这些修改并切换视图？')) return
      setEdits({})
      setConflicts({})
    }
    set({view:next === 'grid' ? 'list' : next,layout:next === 'grid' ? 'grid' : '',page:1,productId:'',filter:'',status:next === 'stock' && status === 'attention' ? '' : status})
  }

  return <div>
    <PageHeader title="商品" subtitle={cost ? '按规格管理人民币成本，按配送地区试算利润' : categories ? '管理真丝面料的分类和布种' :
      '共 ' + (data?.total ?? '…') + (stock ? ' 个规格' : ' 件商品')}
      actions={categories ? <Button icon="arrowLeft" onClick={() => switchMode('list')}>返回商品</Button> : <>
        <Button onClick={() => switchMode('categories')} disabled={saving || costSaving}>分类管理</Button>
        <ButtonLink href="/admin/products/new" variant="primary" icon="plus">新建商品</ButtonLink>
      </>}/>
    {!categories && <div className={p.modes}>
      <Segmented value={mode} onChange={switchMode} options={[
        {value:'list',label:'商品列表'}, {value:'grid',label:'图片模式'}, {value:'stock',label:'库存表格'}, {value:'cost',label:'成本与利润'},
      ]}/>
    </div>}
    {error && <Notice tone="danger">加载失败：{error} <Button size="sm" onClick={reload}>重试</Button></Notice>}
    {dirty && !stock && <Notice tone="warning">库存表格里有未保存的修改。<Button onClick={() => switchMode('stock')}>返回库存表格</Button></Notice>}
    {cost ? <ProductProfit onDirty={setCostDirty} onSaving={setCostSaving} initialSearch={q} initialCollection={collection} setFilters={set}/> :
      categories ? <Categories data={data} loading={loading} reload={reload} set={set}/> :
      <ProductList data={data} loading={loading} reload={refresh} get={get} set={set} stockMode={stock}
        status={status} counts={counts} dirty={dirty}>
        {stock && <StockView data={data} setData={setData} loading={loading} reload={refresh} get={get} set={set}
          edits={edits} setEdits={setEdits} conflicts={conflicts} setConflicts={setConflicts} saving={saving} setSaving={setSaving}/>}
      </ProductList>}
  </div>
}
