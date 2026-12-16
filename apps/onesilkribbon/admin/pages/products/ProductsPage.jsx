'use client'
import { useEffect, useRef } from 'react'
import { useUrlState } from '../../lib/url-state'
import { useListRequest } from '../../lib/use-list-request'
import { FABRIC_COLLECTION } from '@/lib/fabric'
import { PageHeader, ButtonLink, Button, Notice, Segmented } from '../../ui'
import ProductList from './ProductList'
import { activeProductQuery } from './product-editor-helpers'

const DEFAULTS = { layout:'', sort:'', q:'', collection:'', status:'', filter:'', fabricType:'', page:'1', productId:'' }
const preferences = ['collection','fabricType','layout','sort','status']
const storageKey = 'osr.products.filters.v1'

export default function ProductsPage() {
  const [get, set] = useUrlState(DEFAULTS)
  const first = useRef(true)
  const q = activeProductQuery(get('q'))
  const collection = get('collection')
  const productId = get('productId')
  const status = get('status')
  const sort = get('sort')
  const grid = get('layout') === 'grid' || get('view') === 'grid'

  useEffect(() => {
    try {
      if (first.current && !window.location.search) {
        first.current = false
        const saved = JSON.parse(sessionStorage.getItem(storageKey))
        if (saved) {
          const restored = Object.fromEntries(preferences.map(key => [key, saved[key] || '']))
          if (saved.view === 'grid') restored.layout = 'grid'
          set(restored)
          return
        }
      }
      first.current = false
      if (status !== 'warning') {
        sessionStorage.setItem(storageKey,JSON.stringify(Object.fromEntries(preferences.map(key => [key,get(key)]))))
      }
    } catch { first.current = false }
  }, [get,set,q,collection,status])

  const params = new URLSearchParams({view:'list', page:get('page')})
  for (const [key,value] of Object.entries({q,collection,sort,status,productId})) {
    if (value) params.set(key, value)
  }
  if (collection === FABRIC_COLLECTION && get('fabricType')) params.set('fabricType',get('fabricType'))
  const {data,loading,error,reload} = useListRequest('/api/admin/products?' + params, {keepDataOnReload:true})
  const {data:counts,reload:reloadCounts} = useListRequest(q || collection || productId ? null : '/api/admin/products?view=counts',{keepDataOnReload:true})
  function refresh() { reload();reloadCounts() }
  function switchLayout(next) {
    const nextGrid = next === 'grid'
    if (nextGrid === grid) return
    set({view:'',layout:nextGrid ? 'grid' : ''})
  }

  return <div>
    <PageHeader title="商品" subtitle={'共 ' + (data?.total ?? '…') + ' 件商品'}
      actions={<>
        <Segmented label="商品显示方式" value={grid ? 'grid' : 'table'} onChange={switchLayout}
          options={[{value:'table',label:'表格'},{value:'grid',label:'图片'}]}/>
        <ButtonLink href="/admin/products/new" variant="primary" icon="plus">新建商品</ButtonLink>
      </>}/>
    {error && <Notice tone="danger">加载失败：{error} <Button size="sm" onClick={reload}>重试</Button></Notice>}
    <ProductList data={data} loading={loading} reload={refresh} get={get} set={set} grid={grid}
      status={status} counts={counts}/>
  </div>
}
