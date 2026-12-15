'use client'
import { storefrontCopy } from '@/lib/storefront-copy'
import { displayImageUrl } from '@/lib/display-image'
import { useEffect, useState } from 'react'
import { FABRIC_COLLECTION } from '@/lib/fabric'
import { useAdminConfig, collectionLabel } from '../../config'
import { money } from '../../lib/format'
import QuickProduct from './QuickProduct'
import FabricTypeManager from './FabricTypeManager'
import p from './products.module.css'
import {
  Card, Modal, SearchInput, Select, DataTable, Pager, Badge, Button,
  EmptyState, Icon, Notice, styles as s,
} from '../../ui'

export default function ProductList({ data, loading, reload, get, set, stockMode, status, counts, children }) {
  const cfg = useAdminConfig()
  const q = get('q').toLowerCase()
  const collection = get('collection')
  const focused = stockMode && get('productId')
  const sortKey = stockMode ? 'stockSort' : 'sort'
  const isFabric = collection === FABRIC_COLLECTION
  const grid = get('layout') === 'grid'
  const catalog = isFabric ? data?.fabricCatalog : null
  const fabricType = loading ? get('fabricType') : catalog?.type || ''
  const typeFilter = get('fabricType')
  const page = (catalog || status === 'attention') && data && !loading ? data.page : parseInt(get('page'), 10) || 1
  const [search, setSearch] = useState(get('q'))
  const [quick, setQuick] = useState(null)
  const [zoom, show] = useState('')
  const [managing, setManaging] = useState(false)

  const queryText = get('q')
  useEffect(() => { setSearch(queryText) }, [queryText])
  useEffect(() => {
    const t = setTimeout(() => { if (search !== get('q')) set({ q: search, page: 1 }) }, 250)
    return () => clearTimeout(t)
  }, [search]) // eslint-disable-line react-hooks/exhaustive-deps

  const products = data?.products || []
  const hasFilters = !!(q || collection || status || typeFilter)

  const edit = product => <Button size="sm" onClick={() => setQuick(product.id)}>编辑</Button>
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
    function locate(kind) {
      setSearch('')
      set({view:'stock',productId:product.id,status:kind,filter:'',q:'',page:1,stockSort:'qty'},{replace:false})
    }
    return <div className={p.stockLinks}>
      <span>
        {product.stock_total}{product.collection === FABRIC_COLLECTION ? ' 米' : ' 件'}
      </span>
      {product.is_active !== false && product.out_count > 0 && <button className={p.out} onClick={() => locate('out')}>{product.out_count} 售罄</button>}
      {product.is_active !== false && product.low_count > 0 && <button className={p.low} onClick={() => locate('low')}>{product.low_count} 偏低</button>}
    </div>
  }
  function state(product) {
    const active = product.is_active !== false
    return <Badge tone={active ? 'success' : 'neutral'}>{active ? '上架中' : '已下架'}</Badge>
  }

  return (
    <>
      <div className={s.toolbar + ' ' + p.controls}>
        <SearchInput value={search} onChange={setSearch} placeholder="名称、颜色、SKU" style={{ flex: '1 1 245px', minWidth: 0 }} />
        <Select aria-label="商品系列" value={collection} style={{flex:'1 1 150px',maxWidth:240}}
          onChange={e => set({ productId:'', collection: e.target.value, fabricType: '', page: 1 })}>
          <option value="">全部系列</option>
          {cfg.collections.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
        </Select>
        <Select aria-label="商品排序" value={get(sortKey)} style={{width:160}} onChange={e => set({[sortKey]:e.target.value,page:1})}>
          {stockMode ? <>
            <option value="">按 SKU 编号</option><option value="qty">库存从低到高</option>
          </> : <>
            <option value="">最新添加</option><option value="old">最早添加</option>
            <option value="name">名称排序</option><option value="position">店铺顺序</option>
          </>}
        </Select>
        {(hasFilters || get(sortKey) || focused) && <Button variant="ghost" onClick={() => {
          setSearch('')
          set({q:'',sort:'',stockSort:'',filter:'',productId:'',collection:'',status:'',fabricType:'',page:1})
        }}>重置</Button>}
      </div>
      <div className={p.filters}>
        {[['',stockMode ? '全部规格' : '全部商品'],['active','上架中'],['inactive','已下架'],['low','库存偏低'],['out','已售罄'],...(!stockMode ? [['attention','待完善']] : [])].map(([value,label]) =>
          <button key={value} aria-pressed={status === value} onClick={() => set({status:value,filter:'',page:1})}>
            {label}{!q && !collection && !focused && !stockMode && !typeFilter && counts?.[value || 'all'] != null && <span className={p.number}>{counts[value || 'all']}</span>}
          </button>)}
      </div>
      {status === 'attention' && <div className={p.hint}>按商品资料检查。打开商品时检查图片加载，提示不会影响上架。</div>}
      {focused && <div className={s.summaryLine}>仅看此商品 {storefrontCopy(data?.skus?.[0]?.products?.name)}
        <Button size="sm" onClick={() => set({productId:'',page:1})}>取消限定</Button>
      </div>}
      {status === 'warning' && <div className={s.summaryLine}>库存预警 · 含偏低与售罄的在售规格
        <Button size="sm" onClick={() => set({status:'',filter:'',page:1})}>清除预警筛选</Button>
      </div>}
      {!stockMode && (status === 'low' || status === 'out') && <div className={p.hint}>
        至少一个在售规格{status === 'low' ? '库存偏低' : '已售罄'}，点提示数字可直接补货。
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
      {stockMode ? children : <Card padded={false} className={p.catalog}>
        {grid && products.length > 0 ? <div className={p.cards}>
          {products.map(item => <article className={p.tile} key={item.id}>
            {thumb(item)}
            <div className={p.row}>{name(item)}</div>
            <div className={p.row}>{price(item)}{state(item)}</div>
            <div className={p.row}>{stock(item)}{edit(item)}</div>
          </article>)}
        </div> : <DataTable loading={loading && !data} rows={products}
          empty={<EmptyState icon="tag" title={hasFilters ? '没有符合条件的商品' : '还没有商品'} />}
          columns={[
            {key:'name',header:'商品',primary:true,render:item => <div className={p.row}>{thumb(item)}{name(item)}</div>},
            {key:'price',header:'价格',render:price},
            {key:'stock',header:'库存',render:stock},
            {key:'status',header:'状态',render:state},
            {key:'more',header:'操作',render:edit},
          ]}/>}
        <Pager page={page} totalPages={data?.totalPages} total={data?.total} unit="款" onChange={v => set({page:v})}/>
      </Card>}
      {quick && <QuickProduct key={quick} id={quick} close={() => setQuick(null)} reload={reload}/>}
      <Modal open={!!zoom} onClose={() => show('')} title="商品图片" width={820}>
        {zoom && <img src={displayImageUrl(zoom,1200)} alt="商品大图" className={s.zoomImage}/>}
      </Modal>
      {managing && <FabricTypeManager onClose={() => setManaging(false)} onSaved={reload} />}
    </>
  )
}
