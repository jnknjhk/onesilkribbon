'use client'
// 新建 / 编辑商品。
//
// 纯数据逻辑在 product-editor-helpers.js，各区块在独立的卡片组件里；
// 这个文件只负责表单状态、保存/删除动作和页面布局。
//
// props:
//   product      'new' 或完整的商品（由 ProductEditorPage 按 id 取好）
//   initialSkus  这个商品的全部 SKU（含已停用的，走 service role 取，见下方注释）
//   onSaved(id)  保存成功
import { useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useAdminConfig } from '../../config'
import { api } from '../../lib/api'
import SkuMatrix from './SkuMatrix'
import { matrixValue } from './sku-matrix'
import p from './products.module.css'
import BatchSkuModal from './BatchSkuModal'
import { duplicateProduct } from './product-duplicate'
import ProductBasicCard from './ProductBasicCard'
import ProductImagesCard from './ProductImagesCard'
import ProductOptionsCard from './ProductOptionsCard'
import ProductSkuTable from './ProductSkuTable'
import ProductSpecificationsCard from './ProductSpecificationsCard'
import ProductSidebar from './ProductSidebar'
import {
  attributeKey, buildCombos, buildProductPayload, buildSkuRows, createSku,
  initialSpecifications, loadAttributeConfig, loadSku, optObj,
} from './product-editor-helpers'
import {
  PageHeader, SaveBar, Modal, Tabs, Segmented, ButtonLink, Button, Badge, ConfirmDialog, Icon, Notice, useToast, useUnsavedWarning, styles as s, cx,
} from '../../ui'
import { FABRIC_COLLECTION, fabricDraftTemplate, isFabricCatalogueListing } from '@/lib/fabric'

export default function ProductEditor({ product, initialSkus, onSaved, start, onClose, onAliasSaved }) {
  const [tab, setTab] = useState(start === 'stock' || start === 'price' ? 'variants' : 'basic')
  const [mode, setMode] = useState(start === 'stock' ? 'stock_qty' : 'price_gbp')
  const cfg = useAdminConfig()
  const router = useRouter()
  const toast = useToast()
  const isNew = product === 'new'
  const defaultCollection = cfg.collections[0]?.value || ''
  const fabricDefaultsApplied = useRef(false)

  const [form, setForm] = useState(() => isNew
    ? { name: '', slug: '', description: '', collection: defaultCollection, active: true }
    : {
        name: product.name || '', slug: product.slug || '',
        description: product.description || '',
        collection: product.collection || defaultCollection,
        active: product.is_active !== false,
        featured: product.is_featured || false,
        sort_order: product.sort_order || 0,
      })
  const [images, setImages] = useState(() => (isNew ? [] : product.images || []))
  const [specifications, setSpecifications] = useState(() => initialSpecifications(product, isNew))
  const [attrConfig, setAttrConfig] = useState(() => isNew ? [] : loadAttributeConfig(product.attribute_config))
  const [skus, setSkus] = useState(() => (initialSkus || []).map(loadSku))
  const [deletedSkuIds, setDeletedSkuIds] = useState([])

  const [aliasDirty, setAliasDirty] = useState(false)
  const [batchOpen, setBatchOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(null) // { kind: 'delete'|'regen'|'price'|'duplicate', ... }
  const [busy, setBusy] = useState(false)

  // 有没有没保存的修改：和打开时的快照比。只在草稿数据变化时重算，输入过程中的其它渲染不重复序列化
  const snapshot = useMemo(
    () => JSON.stringify([form, images, specifications, attrConfig, skus, deletedSkuIds]),
    [form, images, specifications, attrConfig, skus, deletedSkuIds],
  )
  const baseline = useRef(snapshot)
  const dirty = snapshot !== baseline.current
  useUnsavedWarning((dirty || aliasDirty) && !saving)

  const attrNames = attrConfig.filter(a => a.name.trim()).map(a => a.name)
  const slugChanged = !isNew && product.slug && form.slug.trim() !== product.slug

  function selectCollection(collection) {
    if (!isNew || collection !== FABRIC_COLLECTION || fabricDefaultsApplied.current) {
      setForm(current => ({ ...current, collection }))
      return
    }

    fabricDefaultsApplied.current = true
    const draft = fabricDraftTemplate()
    setForm(current => ({ ...current, collection, active: draft.active }))
    setAttrConfig(current => current.length || skus.length ? current : draft.attributeConfig)
    setSpecifications(current => {
      const entered = current.filter(spec => spec.key.trim() || spec.value.trim())
      const keys = new Set(entered.map(spec => spec.key.trim().toLowerCase()))
      return [...entered, ...draft.specifications.filter(spec => !keys.has(spec.key.toLowerCase()))]
    })
  }

  // 从商品里移除图片只是去掉引用，文件还在媒体库里（别处可能也在用）
  const moveImage = (i, d) => setImages(p => {
    const a = [...p]; const t = i + d
    if (t < 0 || t >= a.length) return a
    ;[a[i], a[t]] = [a[t], a[i]]
    return a
  })

  // ── SKU ────────────────────────────────────────────────────────────────
  function askGenerate() {
    const combinations = attrConfig.reduce((total, attr) => {
      const size = attr.name.trim() && attr.options.filter(option => optObj(option).value.trim()).length
      return total * (size || 1)
    }, 1)
    if (combinations > 2000) { toast.error('单个商品最多支持 2000 个规格，请减少选项'); return }
    const combos = buildCombos(attrConfig)
    if (!combos.length) { toast.error('请先添加至少一个选项，并填上选项值'); return }
    const keys = new Set(combos.map(attributeKey))
    if (keys.size !== combos.length || new Set(attrNames).size !== attrNames.length ||
        new Set(skus.map(k => attributeKey(k.attributes))).size !== skus.length) {
      toast.error('选项或已有规格重复，请在规格列表核对后再生成')
      return
    }
    const dropping = skus.filter(k => !keys.has(attributeKey(k.attributes)))
    if (dropping.length) setConfirm({ kind: 'regen', combos, dropping })
    else generateSkus(combos)
  }

  // 按选项生成全部组合：已有的组合原样保留（价格库存不变），新组合加一行，
  // 不在组合里的旧 SKU 标记删除（保存时有订单记录的会改为停用，不会真删）
  function generateSkus(combos) {
    const { next, removedIds } = buildSkuRows(skus, combos)
    if (removedIds.length) setDeletedSkuIds(p => [...p, ...removedIds])
    setSkus(next)
    setMode('price_gbp')
    toast.success(`已生成 ${next.length} 个 SKU 组合`)
  }

  function addSku() {
    setMode('list')
    setSkus(p => [...p, createSku(attrConfig)])
  }
  const updateSku = (i, patch) => setSkus(p => p.map((k, j) => (j === i ? { ...k, ...patch } : k)))
  const updateSkuAttr = (i, name, value) => setSkus(p => p.map((k, j) => (j === i ? { ...k, attributes: { ...k.attributes, [name]: value } } : k)))
  function removeSku(i) {
    const sku = skus[i]
    if (sku.id) setDeletedSkuIds(p => [...p, sku.id])
    setSkus(p => p.filter((_, j) => j !== i))
  }

  // ── 保存 ────────────────────────────────────────────────────────────────
  function trySave() {
    setError('')
    if (aliasDirty) { setTab('basic'); setError('请先保存内部中文名，或将它改回原值'); return }
    if (!form.name.trim()) { setTab('basic'); setError('请填写商品名称'); return }
    if (!form.slug.trim()) { setTab('more'); setError('请填写网址'); return }
    const draft = form.collection === FABRIC_COLLECTION && !form.active
    const invalid = skus.find(k => (String(k.price_gbp ?? '').trim() && matrixValue(k.price_gbp,'price_gbp') == null &&
      !initialSkus?.some(original => original.id === k.id && original.price_gbp === k.price_gbp)) ||
      (k.stock_qty !== k._loaded_stock_qty && !(draft && k.stock_qty === '') && matrixValue(k.stock_qty,'stock_qty',form.collection === FABRIC_COLLECTION) == null))
    if (invalid) {
      setTab('variants')
      setMode('list')
      setError('请检查规格的价格与库存精度，价格最多两位小数，库存按件或 0.1 米填写')
      return
    }
    // Fabric drafts may omit price/stock; the API normalizes blanks and blocks
    // publication until the required fields and at least one sellable SKU exist.
    if (form.collection !== FABRIC_COLLECTION) {
      const noPrice = skus.filter(k => k.is_active !== false && !(parseFloat(k.price_gbp) > 0))
      if (noPrice.length) { setConfirm({ kind: 'price', count: noPrice.length }); return }
    }
    save()
  }

  async function save() {
    setConfirm(null)
    setSaving(true); setError('')
    const payload = buildProductPayload({
      isNew, product, form, images, attrConfig, specifications, skus, deletedSkuIds,
    })
    let res
    try {
      res = await api('/api/admin/products', { method: 'POST', body: payload })
      baseline.current = snapshot // 已保存，离开不再提示
      if (res.deactivated) toast.success(`已保存。${res.deactivated} 个删掉的 SKU 有历史订单，改为停用保留`)
      else toast.success('已保存')
    } catch (e) {
      setError('保存失败：' + e.message)
      setSaving(false)
      return
    }
    // 保存后重新从数据库取一遍再显示：新加的 SKU 拿到 id，库存基准也更新成最新值，
    // 否则接着再改再保存，新 SKU 会被重复插入一次
    try { await onSaved(isNew ? res.id : product.id) } finally { setSaving(false) }
  }

  async function doDelete() {
    setBusy(true)
    try {
      const res = await api('/api/admin/products', { method: 'POST', body: { action: 'delete', product: { id: product.id } } })
      baseline.current = snapshot
      toast.success(res.softDeleted ? res.message : '商品已删除')
      if (onClose) { onSaved(); return }
      router.push('/admin/products')
    } catch (e) { toast.error('删除失败：' + e.message); setBusy(false); setConfirm(null) }
  }

  async function doDuplicate() {
    setBusy(true)
    try {
      const id = await duplicateProduct(product.id)
      toast.success('已复制，复制出来的商品默认是下架状态')
      setConfirm(null); setBusy(false)
      onClose?.()
      router.push(`/admin/products/${id}`)
    } catch (e) { toast.error('复制失败：' + e.message); setBusy(false); setConfirm(null) }
  }

  const totalStock = useMemo(() => Math.round(skus.filter(k => k.is_active !== false).reduce((n, k) => n + (Number(k.stock_qty) || 0), 0) * 10) / 10, [skus])
  const catalogueOnly = isFabricCatalogueListing({ collection: form.collection, specifications }) &&
    !skus.some(sku => sku.is_active !== false)

  function close() {
    if ((!dirty && !aliasDirty) || window.confirm('有修改还未保存，确定放弃吗？')) onClose()
  }

  const sidebar = <ProductSidebar form={form} setForm={setForm} onCollectionChange={selectCollection} cfg={cfg} isNew={isNew} product={product} />
  const body = (
    <div className={p.editor} inert={saving || busy}>
      {!onClose && <PageHeader
        back="/admin/products"
        title={isNew ? '新建商品' : (form.name || '未命名商品')}
        subtitle={!isNew && <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <Badge tone={form.active ? 'success' : 'neutral'}>{form.active ? (catalogueOnly ? '目录展示' : '上架中') : '已下架'}</Badge>
          <span>{skus.length} 个 SKU · 库存共 {totalStock}</span>
        </span>}
        actions={!isNew && <>
          <a className={cx(s.btn, s.btn_secondary)} href={`${cfg.siteUrl}/collections/${product.collection}/${product.slug}`} target="_blank" rel="noreferrer">
            <Icon name="external" size={16} /><span>在网站上查看</span>
          </a>

        </>}
      />}
      <Tabs value={tab} onChange={setTab} tabs={[
        { key:'basic',label:'基本信息' }, { key:'variants',label:'价格与库存' },
        { key:'images',label:'图片管理' }, { key:'more',label:'更多设置' },
      ]}/>
      {form.collection === FABRIC_COLLECTION && (
        <Notice style={{ marginBottom: 14 }}>
          {catalogueOnly ? '目录展示只公开面料规格和色号。开放购买前，请补齐销售资料，再启用可售的颜色 SKU。' : <>
            面料 1 米起售，每次增加 0.1 米。SKU 价格填<strong>每米价</strong>，库存填<strong>可用米数</strong>。开放购买前请填齐面料品类、姆米、门幅和最大连续裁剪长度，并启用至少一个填写了每米价的颜色 SKU。
          </>}
        </Notice>
      )}

      <div hidden={tab !== 'basic'}>
        <div className={onClose ? s.stack : s.split}>
          {start === 'status' && sidebar}
          <ProductBasicCard form={form} isNew={isNew} setForm={setForm} product={product} onAliasSaved={onAliasSaved}
            onAliasDirty={v => { setAliasDirty(v);setError('') }}/>
          {start !== 'status' && sidebar}
        </div>
      </div>
      {tab === 'variants' && <div className={s.stack}>
        <details className={p.options} open={!skus.length}>
          <summary>规格选项 · {attrNames.join(' / ') || '添加颜色、宽度或长度'}</summary>
          <ProductOptionsCard attrConfig={attrConfig} setAttrConfig={setAttrConfig} onGenerate={askGenerate} />
        </details>
        {!!skus.length && <Segmented value={mode} onChange={setMode} options={[
          {value:'price_gbp',label:'价格矩阵'}, {value:'stock_qty',label:'库存矩阵'}, {value:'list',label:'规格列表'},
        ]}/>}
        {mode === 'list' || !skus.length ?
          <ProductSkuTable skus={skus} attrNames={attrNames} hasAttributes={attrConfig.length > 0}
            fabricMode={form.collection === FABRIC_COLLECTION}
            deletedSkuIds={deletedSkuIds} onUpdate={updateSku} onUpdateAttr={updateSkuAttr}
            onRemove={removeSku} onAdd={addSku} onBatch={() => setBatchOpen(true)} /> :
          <SkuMatrix skus={skus} names={attrNames} fabric={form.collection === FABRIC_COLLECTION} field={mode}
            setSkus={setSkus} onUpdate={updateSku} onList={() => setMode('list')} onBatch={() => setBatchOpen(true)}/>}
      </div>}
      {tab === 'images' && <ProductImagesCard images={images} onMove={moveImage}
        onReorder={(from,to) => setImages(prev => {
          const next = [...prev]
          next.splice(to,0,...next.splice(from,1))
          return next
        })}
        onRemove={i => setImages(prev => prev.filter((_, j) => j !== i))}
        onAdd={urls => setImages(prev => [...prev, ...urls])} />}
      {tab === 'more' && <div className={s.stack}>
        <ProductSpecificationsCard specifications={specifications} setSpecifications={setSpecifications} collection={form.collection} />
        <ProductSidebar more form={form} setForm={setForm} cfg={cfg} isNew={isNew} product={product}
          slugChanged={slugChanged} onDelete={() => setConfirm({ kind: 'delete' })} />
        {!isNew && <Button icon="copy" onClick={() => setConfirm({ kind: 'duplicate' })}>复制商品</Button>}
      </div>}
      {!onClose && <SaveBar error={error} dirty={dirty || aliasDirty} saving={saving} disabled={!isNew && !dirty && !aliasDirty}
        cleanMessage={isNew ? '填好后点保存' : undefined} onSave={trySave} />}
    </div>
  )
  return <>
    {onClose ? <Modal drawer open title={product.name} width={790} onClose={saving || busy ? undefined : close}
      footer={<>
        {error && <div role="alert" className={s.textDanger}>{error}</div>}
        {!saving && !busy && <ButtonLink href={'/admin/products/' + product.id}>完整页面</ButtonLink>}
        <Button disabled={saving || busy} onClick={close}>取消</Button>
        <Button variant="primary" loading={saving} disabled={(!dirty && !aliasDirty) || busy} onClick={trySave}>保存</Button>
      </>}>{body}</Modal> : body}
      <BatchSkuModal key={mode} initialField={mode === 'stock_qty' ? mode : 'price_gbp'} open={batchOpen} onClose={() => setBatchOpen(false)} skus={skus} attrNames={attrNames} fabricMode={form.collection === FABRIC_COLLECTION}
        onApply={(next, msg) => { setSkus(next); toast.success(msg) }} />

      <ConfirmDialog open={confirm?.kind === 'regen'} title="重新生成 SKU"
        message={`按现在的选项重新生成后，有 ${confirm?.dropping?.length || 0} 个现有 SKU 不在新组合里，保存时会被删除（有订单记录的改为停用）。确定吗？`}
        danger confirmLabel="生成" onCancel={() => setConfirm(null)}
        onConfirm={() => { generateSkus(confirm.combos); setConfirm(null) }} />
      <ConfirmDialog open={confirm?.kind === 'price'} title="有 SKU 没填价格"
        message={`有 ${confirm?.count} 个启用中的 SKU 价格是 0 或没填，顾客会看到 £0.00。确定照这样保存吗？`}
        confirmLabel="仍然保存" onCancel={() => setConfirm(null)} onConfirm={save} />
      <ConfirmDialog open={confirm?.kind === 'delete'} title="删除商品" danger confirmLabel="删除" loading={busy}
        message={`确定删除「${product?.name || ''}」吗？没有订单记录的商品删除后无法恢复；有订单记录的会改为下架。`}
        onCancel={() => setConfirm(null)} onConfirm={doDelete} />
      <ConfirmDialog open={confirm?.kind === 'duplicate'} title="复制商品" confirmLabel="复制" loading={busy}
        message={dirty ? '复制的是已保存的版本，当前没保存的修改不会带过去。' : '会复制出一个内容相同、处于下架状态的新商品。'}
        onCancel={() => setConfirm(null)} onConfirm={doDuplicate} />
    </>
}
