'use client'
import { displayImageUrl } from '@/lib/display-image'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { FABRIC_COLLECTION } from '@/lib/fabric'
import { useAdminConfig, collectionLabel } from '../../config'
import { api } from '../../lib/api'
import { FABRIC_MOVE_LIMIT, UNCLASSIFIED_CATEGORY } from '../../lib/fabric-categories'
import { money } from '../../lib/format'
import { duplicateProduct } from './product-duplicate'
import QuickProduct from './QuickProduct'
import p from './products.module.css'
import FabricCategoryMove from './FabricCategoryMove'
import {
  Card, Modal, SearchInput, Select, DataTable, Pager, Badge, Button, ButtonLink, Checkbox, ConfirmDialog,
  EmptyState, Icon, Notice, useToast, styles as s,
} from '../../ui'
import styles from './fabric-categories.module.css'

export default function ProductList({ data, loading, reload, get, set, stockMode, status, counts, children, dirty }) {
  const cfg = useAdminConfig()
  const router = useRouter()
  const toast = useToast()
  const q = get('q').toLowerCase()
  const collection = get('collection')
  const focused = stockMode && get('productId')
  const sortKey = stockMode ? 'stockSort' : 'sort'
  const isFabric = collection === FABRIC_COLLECTION
  const grid = get('layout') === 'grid'
  const catalog = isFabric ? data?.fabricCatalog : null
  const fabricCategory = loading ? get('fabricCategory') : catalog?.category || ''
  const fabricType = loading ? get('fabricType') : catalog?.type || ''
  const page = (catalog || status === 'attention') && data && !loading ? data.page : parseInt(get('page'), 10) || 1
  const [search, setSearch] = useState(get('q'))
  const [confirm, setConfirm] = useState(null) // { type: 'delete'|'duplicate', product }
  const [busy, setBusy] = useState(false)
  const [quick, setQuick] = useState(null)
  const [menu, setMenu] = useState(null)
  const [zoom, show] = useState('')
  const [moveProducts, setMoveProducts] = useState(false)
  const [selection, setSelection] = useState(null)

  const queryText = get('q')
  useEffect(() => { setSearch(queryText) }, [queryText])
  useEffect(() => {
    const t = setTimeout(() => { if (search !== get('q')) set({ q: search, page: 1 }) }, 250)
    return () => clearTimeout(t)
  }, [search]) // eslint-disable-line react-hooks/exhaustive-deps

  const products = data?.products || []
  const hasFilters = !!(q || collection || status)
  const scope = JSON.stringify([q, collection, status, get('fabricCategory'), get('fabricType')])
  const selected = new Set(selection?.scope === scope ? selection.ids : [])
  const allOnPage = products.length > 0 && products.every(product => selected.has(product.id))

  function selectProducts(ids, checked) {
    const next = new Set(selected)
    for (const id of ids) {
      if (checked) next.add(id)
      else next.delete(id)
    }
    if (next.size > FABRIC_MOVE_LIMIT) {
      toast.error(`每次最多调整 ${FABRIC_MOVE_LIMIT} 款商品`)
      return
    }
    setSelection({ scope, ids: [...next] })
  }

  async function runConfirm() {
    const { type, product } = confirm
    setBusy(true)
    try {
      if (type === 'delete') {
        const res = await api('/api/admin/products', { method: 'POST', body: { action: 'delete', product: { id: product.id } } })
        toast.success(res.softDeleted ? res.message : '商品已删除')
      } else {
        const id = await duplicateProduct(product.id)
        toast.success('已复制，复制出来的商品默认是下架状态')
        router.push(`/admin/products/${id}`)
      }
      setConfirm(null)
      reload()
    } catch (e) { toast.error(e.message) }
    setBusy(false)
  }

  function open(product, start = 'basic') {
    if (dirty) { toast.error('请先保存或撤销库存修改'); return }
    setQuick({id:product.id,start})
  }
  function thumb(product) {
    const url = product.images?.[0]
    return url ? <button className={p.zoom} aria-label={'放大 ' + product.name} onClick={() => show(url)}>
      <img loading="lazy" src={displayImageUrl(url, grid ? 480 : 160)} alt=""/>
    </button> : <span className={p.blank}><Icon name="image"/></span>
  }
  function name(product) {
    return <button className={p.name} onClick={() => open(product)}>
      <strong>{product.internal_name || product.name} {product.is_featured && <Icon name="star" size={14}/>}</strong>
      {product.internal_name && <small>{product.name}</small>}
      {product.storefrontName && product.storefrontName !== product.name && <small>网站 · {product.storefrontName}</small>}
      {!!product.issues?.length && <small className={p.issue} title={product.issues.join(' · ')}>{product.issues[0]}{product.issues.length>1 ? ' 等 ' + product.issues.length + ' 项' : ''}</small>}
      <small>{collectionLabel(cfg,product.collection)} · {product.sku_count} 个规格</small>
      {product.fabric && <small>{[product.fabric.category,product.fabric.type,product.fabric.momme && product.fabric.momme + ' 姆米',product.fabric.manual && '手动'].filter(Boolean).join(' · ')}</small>}
    </button>
  }
  function price(product) {
    return <button className={p.edit} onClick={() => open(product,'price')}>
      {product.min_price == null ? '未定价' : money(product.min_price) + (product.min_price === product.max_price ? '' : ' – ' + money(product.max_price))}
      {product.collection === FABRIC_COLLECTION && ' /米'}
    </button>
  }
  function costs(product) {
    return <Button size="sm" variant="ghost" onClick={()=>open(product,'cost')}>成本与利润</Button>
  }
  function stock(product) {
    function locate(kind) {
      setSearch('')
      set({view:'stock',productId:product.id,status:kind,filter:'',q:'',page:1,stockSort:'qty'},{replace:false})
    }
    return <div className={p.stockLinks}>
      <button className={p.edit} onClick={() => open(product,'stock')}>
        {product.stock_total}{product.collection === FABRIC_COLLECTION ? ' 米' : ' 件'}
      </button>
      {product.is_active !== false && product.out_count > 0 && <button className={p.out} onClick={() => locate('out')}>{product.out_count} 售罄</button>}
      {product.is_active !== false && product.low_count > 0 && <button className={p.low} onClick={() => locate('low')}>{product.low_count} 偏低</button>}
    </div>
  }
  function state(product) {
    const active = product.is_active !== false
    return <button className={p.edit} aria-label={'调整上架状态 ' + product.name} onClick={() => open(product,'status')}>
      <Badge tone={active ? 'success' : 'neutral'}>{active ? '上架中' : '已下架'}</Badge>
    </button>
  }
  const more = product => <button className={p.more} aria-label={'更多操作 ' + product.name} onClick={() => setMenu(product)}>•••</button>
  const check = product => catalog && <Checkbox checked={selected.has(product.id)} onChange={v => selectProducts([product.id],v)}>
    <span className={styles.visuallyHidden}>选择 {product.internal_name || product.name}</span>
  </Checkbox>

  return (
    <>
      <div className={s.toolbar + ' ' + p.controls}>
        <SearchInput value={search} onChange={setSearch} placeholder="名称、颜色、SKU" style={{ flex: '1 1 245px', minWidth: 0 }} />
        <Select aria-label="商品系列" value={collection} style={{flex:'1 1 150px',maxWidth:240}}
          onChange={e => set({ productId:'', collection: e.target.value, fabricCategory: '', fabricType: '', page: 1 })}>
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
          set({q:'',sort:'',stockSort:'',filter:'',productId:'',collection:'',status:'',fabricCategory:'',fabricType:'',page:1})
        }}>重置</Button>}
      </div>
      <div className={p.filters}>
        {[['',stockMode ? '全部规格' : '全部商品'],['active','上架中'],['inactive','已下架'],['low','库存偏低'],['out','已售罄'],...(!stockMode ? [['attention','待完善']] : [])].map(([value,label]) =>
          <button key={value} aria-pressed={status === value} onClick={() => set({status:value,filter:'',page:1})}>
            {label}{!q && !collection && !focused && !stockMode && counts?.[value || 'all'] != null && <span className={p.number}>{counts[value || 'all']}</span>}
          </button>)}
      </div>
      {status === 'attention' && <div className={p.hint}>按商品资料检查。打开商品时检查图片加载，提示不会影响上架。</div>}
      {focused && <div className={s.summaryLine}>仅看此商品 {data?.skus?.[0]?.products?.name}
        <Button size="sm" onClick={() => set({productId:'',page:1})}>取消限定</Button>
      </div>}
      {status === 'warning' && <div className={s.summaryLine}>库存预警 · 含偏低与售罄的在售规格
        <Button size="sm" onClick={() => set({status:'',filter:'',page:1})}>清除预警筛选</Button>
      </div>}
      {!stockMode && (status === 'low' || status === 'out') && <div className={p.hint}>
        至少一个在售规格{status === 'low' ? '库存偏低' : '已售罄'}，点提示数字可直接补货。
      </div>}
      {isFabric && data?.fabricCatalog === null && <Notice>面料类目尚未启用。</Notice>}
      {catalog && <div className={s.toolbar}>
        <Select aria-label="面料大类" value={fabricCategory} style={{width:175}}
          onChange={e => set({fabricCategory:e.target.value,fabricType:'',page:1})}>
          <option value="">全部分类 · {catalog.total}</option>
          {catalog.categories.map(c => <option key={c.id} value={c.id}>{c.name} · {c.count}</option>)}
          <option value={UNCLASSIFIED_CATEGORY}>待分类 · {catalog.unclassified}</option>
        </Select>
        <Select aria-label="具体布种" value={fabricType} style={{width:165}} onChange={e => set({fabricType:e.target.value,page:1})}>
          <option value="">全部布种</option>
          {catalog.types.map(t => <option key={t.id} value={t.id}>{t.label} · {t.count}</option>)}
        </Select>
        {!stockMode && <><Button disabled={loading || !products.length} onClick={() => selectProducts(products.map(item => item.id),!allOnPage)}>
          {allOnPage ? '取消选中本页' : '选中本页'}
        </Button>
        {!!selected.size && <>
          <Button variant="primary" disabled={loading} onClick={() => setMoveProducts(true)}>调整类目（{selected.size}）</Button>
          <Button onClick={() => setSelection(null)}>清空选择</Button>
        </>}
        </>}
      </div>}
      {stockMode ? children : <Card padded={false} className={p.catalog}>
        {grid && products.length > 0 ? <div className={p.cards}>
          {products.map(item => <article className={p.tile} key={item.id}>
            {thumb(item)}
            <div className={p.row}>{check(item)}{name(item)}{more(item)}</div>
            <div className={p.row}>{price(item)}{costs(item)}</div>
            <div className={p.row}>{stock(item)}{state(item)}</div>
          </article>)}
        </div> : <DataTable loading={loading && !data} rows={products} onRowClick={item => open(item)}
          empty={<EmptyState icon="tag" title={hasFilters ? '没有符合条件的商品' : '还没有商品'}
            action={!hasFilters && <ButtonLink href="/admin/products/new" variant="primary" icon="plus">新建第一个商品</ButtonLink>} />}
          columns={[
            {key:'name',header:'商品',primary:true,render:item => <div className={p.row}>{check(item)}{thumb(item)}{name(item)}</div>},
            {key:'price',header:'价格',render:price},
            {key:'stock',header:'库存',render:stock},
            {key:'status',header:'状态',render:state},
            {key:'more',header:'操作',render:item => <div className={p.row}>
              <Button size="sm" onClick={() => open(item)}>编辑</Button>{costs(item)}{more(item)}
            </div>},
          ]}/>}
        <Pager page={page} totalPages={data?.totalPages} total={data?.total} unit="款" onChange={v => set({page:v})}/>
      </Card>}
      {quick && <QuickProduct key={quick.id} {...quick} close={() => setQuick(null)} reload={reload}/>}
      <Modal open={!!zoom} onClose={() => show('')} title="商品图片" width={820}>
        {zoom && <img src={displayImageUrl(zoom,1200)} alt="商品大图" className={s.zoomImage}/>}
      </Modal>
      {menu && <Modal open title={menu.internal_name || menu.name} onClose={() => setMenu(null)}>
        <div className={s.grid2}>
          <ButtonLink href={'/admin/products/' + menu.id} icon="edit">完整编辑</ButtonLink>
          {menu.is_active !== false && <a target="_blank" rel="noreferrer" className={s.btn}
            href={cfg.siteUrl + '/collections/' + menu.collection + '/' + menu.slug}>在网站上查看</a>}
          <Button icon="copy" onClick={() => {setConfirm({type:'duplicate',product:menu});setMenu(null)}}>复制商品</Button>
          <Button variant="dangerGhost" icon="trash" onClick={() => {setConfirm({type:'delete',product:menu});setMenu(null)}}>删除商品</Button>
        </div>
      </Modal>}
      {!stockMode && catalog && moveProducts && selected.size > 0 && <FabricCategoryMove categories={catalog.categories}
        productIds={[...selected]} onClose={() => setMoveProducts(false)}
        onSaved={() => {
          setMoveProducts(false)
          setSelection(null)
          set({ page: 1 })
          reload()
        }} />}
      <ConfirmDialog open={!!confirm} loading={busy}
        title={confirm?.type === 'delete' ? '删除商品' : '复制商品'}
        danger={confirm?.type === 'delete'}
        confirmLabel={confirm?.type === 'delete' ? '删除' : '复制'}
        message={confirm?.type === 'delete'
          ? `确定删除「${confirm.product.name}」？有历史订单的商品不会真的删除，只会下架，订单记录保留。`
          : confirm ? `复制「${confirm.product.name}」为一个新商品（包括图片、规格和全部 SKU），复制出来的默认下架。` : ''}
        onCancel={() => setConfirm(null)} onConfirm={runConfirm} />
    </>
  )
}
