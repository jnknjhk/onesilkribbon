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
import FabricCategoryManager from './FabricCategoryManager'
import FabricCategoryMove from './FabricCategoryMove'
import {
  Card, SearchInput, Select, DataTable, Pager, Badge, Button, ButtonLink, Checkbox, ConfirmDialog,
  EmptyState, Icon, Notice, useToast, styles as s,
} from '../../ui'
import styles from './fabric-categories.module.css'

export default function ProductList({ data, loading, reload, get, set }) {
  const cfg = useAdminConfig()
  const router = useRouter()
  const toast = useToast()
  const q = get('q').toLowerCase()
  const collection = get('collection')
  const status = get('status')
  const isFabric = collection === FABRIC_COLLECTION
  const grid = get('layout') === 'grid'
  const catalog = isFabric ? data?.fabricCatalog : null
  const fabricCategory = loading ? get('fabricCategory') : catalog?.category || ''
  const fabricType = loading ? get('fabricType') : catalog?.type || ''
  const page = catalog && !loading ? data.page : parseInt(get('page'), 10) || 1
  const [search, setSearch] = useState(get('q'))
  const [confirm, setConfirm] = useState(null) // { type: 'delete'|'duplicate', product }
  const [busy, setBusy] = useState(false)
  const [manageCategories, setManageCategories] = useState(false)
  const [moveProducts, setMoveProducts] = useState(false)
  const [selection, setSelection] = useState(null)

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

  function categoriesSaved(removed) {
    if (removed && removed === fabricCategory) set({ fabricCategory: '', fabricType: '', page: 1 })
    reload()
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

  return (
    <>
      <div className={s.toolbar}>
        <SearchInput value={search} onChange={setSearch} placeholder="搜索商品名称或网址" style={{ flex: 1, minWidth: 220 }} />
        <Select aria-label="商品系列" value={collection}
          onChange={e => set({ collection: e.target.value, fabricCategory: '', fabricType: '', page: 1 })} style={{ width: 210 }}>
          <option value="">全部系列</option>
          {cfg.collections.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
        </Select>
        <Select aria-label="商品状态" value={status} onChange={e => set({ status: e.target.value, page: 1 })} style={{ width: 130 }}>
          <option value="">全部状态</option>
          <option value="active">上架中</option>
          <option value="inactive">已下架</option>
        </Select>
        <Button icon={grid ? 'list' : 'grid'} onClick={() => set({layout:grid ? '' : 'grid'})}>{grid ? '列表视图' : '图片视图'}</Button>
      </div>
      {isFabric && data?.fabricCatalog === null && (
        <Notice tone="warning" style={{ marginBottom: 14 }}>面料类目尚未启用。</Notice>
      )}
      {catalog && (
        <Card title="面料分类" style={{ marginBottom: 14 }}
          actions={<Button size="sm" onClick={() => setManageCategories(true)}>面料类目管理</Button>}>
          <div className={s.stack}>
            <div className={styles.categoryOptions} role="group" aria-label="面料大类">
              {[
                { id: '', name: '全部分类', count: catalog.total },
                ...catalog.categories,
                { id: UNCLASSIFIED_CATEGORY, name: '待分类', count: catalog.unclassified },
              ].map(category => (
                <Button key={category.id} size="sm" variant={fabricCategory === category.id ? 'primary' : 'secondary'}
                  aria-pressed={fabricCategory === category.id}
                  onClick={() => {
                    if (fabricCategory !== category.id) set({ fabricCategory: category.id, fabricType: '', page: 1 })
                  }}>
                  {category.name} · {category.count}
                </Button>
              ))}
            </div>
            <div className={styles.actions}>
              <Select aria-label="具体布种" value={fabricType} disabled={loading}
                onChange={e => set({ fabricType: e.target.value, page: 1 })} style={{ width: 220 }}>
                <option value="">全部布种</option>
                {catalog.types.map(type => <option key={type.id} value={type.id}>{type.label} · {type.count}</option>)}
              </Select>
              <Button size="sm" disabled={loading || !products.length}
                onClick={() => selectProducts(products.map(product => product.id), !allOnPage)}>
                {allOnPage && !loading ? '取消选中本页' : '选中本页'}
              </Button>
              {selected.size > 0 && <>
                <Button size="sm" disabled={loading} onClick={() => setMoveProducts(true)}>
                  调整类目（已选 {selected.size} 款）
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setSelection(null)}>清空选择</Button>
              </>}
            </div>
          </div>
        </Card>
      )}
      <Card padded={false}>
        {grid && products.length > 0 && !loading ? <div className={s.tiles}>
          {products.map(p => <article className={s.productTile} key={p.id}>
            <button onClick={() => router.push('/admin/products/' + p.id)}>
              {p.images?.[0] ? <img src={displayImageUrl(p.images[0], 480)} loading="lazy" alt=""/> : <span><Icon name="image"/></span>}
              <strong>{p.internal_name || p.name}</strong>
              {p.internal_name && <small>{p.name}</small>}
            </button>
            <div>{p.min_price == null ? '未定价' : money(p.min_price) + (p.min_price !== p.max_price ? ' 起' : '')}　<Badge tone={p.is_active === false ? 'neutral' : 'success'}>{p.is_active === false ? '已下架' : '上架中'}</Badge></div>
            <div>库存 {p.stock_total} · {p.sku_count} 个规格</div>
            {!!(p.out_count || p.low_count) && <div className={s.textDanger}>售罄 {p.out_count} · 偏低 {p.low_count}</div>}
            {catalog && <Checkbox checked={selected.has(p.id)} onChange={v => selectProducts([p.id],v)}>选择此款</Checkbox>}
            <footer>
              <ButtonLink size="sm" href={'/admin/products/' + p.id}>编辑</ButtonLink>
              <ButtonLink size="sm" href={'/admin/products?view=stock&q=' + encodeURIComponent(p.slug || p.name)}>库存</ButtonLink>
              {p.is_active !== false && p.slug && <a href={cfg.siteUrl + '/collections/' + p.collection + '/' + p.slug} target="_blank" rel="noreferrer">预览</a>}
            </footer>
          </article>)}
        </div> : <DataTable
          loading={loading && (!data || isFabric)}
          rows={products}
          onRowClick={p => router.push(`/admin/products/${p.id}`)}
          empty={<EmptyState icon="tag" title={hasFilters ? '没有符合条件的商品' : '还没有商品'}
            action={!hasFilters && <ButtonLink href="/admin/products/new" variant="primary" icon="plus">新建第一个商品</ButtonLink>} />}
          columns={[
            { key: 'name', header: '商品', primary: true, render: p => (
              <div style={{ display: 'flex', gap: 12, alignItems: 'center', minWidth: 0 }}>
                {catalog && <Checkbox checked={selected.has(p.id)} onChange={checked => selectProducts([p.id], checked)}>
                  <span className={styles.visuallyHidden}>选择 {p.internal_name || p.name}</span>
                </Checkbox>}
                {p.images?.[0] ? <img src={displayImageUrl(p.images[0], 160)} alt="" className={s.thumb} /> : <span className={s.thumb} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-3)' }}><Icon name="image" size={18} /></span>}
                <div style={{ minWidth: 0 }}>
                  <div className={s.cellMain}>{p.internal_name || p.name}{p.is_featured && <Icon name="star" size={13} style={{ marginLeft: 6, color: 'var(--brand)', verticalAlign: '-1px' }} />}</div>
                  {p.internal_name && <div className={s.cellSub}>{p.name}</div>}
                  <div className={s.cellSub}>{collectionLabel(cfg, p.collection)}</div>
                </div>
              </div>
            ) },
            ...(catalog ? [{ key: 'fabric', header: '面料', render: p => (
              <div>
                <div className={s.cellMain}>{p.fabric?.type || '布种待确认'}{p.fabric?.momme != null && ` · ${p.fabric.momme} 姆米`}</div>
                <div className={s.cellSub}>{p.fabric?.category}{p.fabric?.manual && ' · 手动'}</div>
              </div>
            ) }] : []),
            { key: 'price', header: '价格', render: p => (
              p.min_price == null ? <span className={s.muted}>—</span>
                : <span className={s.num}>{p.min_price === p.max_price ? money(p.min_price) : `${money(p.min_price)} – ${money(p.max_price)}`}</span>
            ) },
            { key: 'stock', header: '库存', render: p => (
              <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                <span className={s.num}>{p.stock_total}</span>
                <span className={s.muted} style={{ fontSize: 12 }}>/ {p.sku_count} 个 SKU</span>
                {p.out_count > 0 && <Badge tone="danger">{p.out_count} 个售罄</Badge>}
                {p.low_count > 0 && <Badge tone="warning">{p.low_count} 个偏低</Badge>}
              </span>
            ) },
            { key: 'status', header: '状态', render: p => p.is_active !== false ? <Badge tone="success">上架中</Badge> : <Badge>已下架</Badge> },
            { key: 'actions', header: '', align: 'right', render: p => (
              <span style={{ display: 'inline-flex', gap: 2 }}>
                <Button size="sm" variant="ghost" iconOnly icon="copy" title="复制" aria-label="复制" onClick={() => setConfirm({ type: 'duplicate', product: p })} />
                <Button size="sm" variant="ghost" iconOnly icon="trash" title="删除" aria-label="删除" onClick={() => setConfirm({ type: 'delete', product: p })} />
              </span>
            ) },
          ]}
        />}
        {(!isFabric || !loading) && (
          <Pager page={page} totalPages={data?.totalPages} total={data?.total} unit="个" onChange={p => set({ page: p })} />
        )}
      </Card>

      {catalog && manageCategories && <FabricCategoryManager categories={catalog.categories}
        onClose={() => setManageCategories(false)} onSaved={categoriesSaved} />}
      {catalog && moveProducts && selected.size > 0 && <FabricCategoryMove categories={catalog.categories}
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
