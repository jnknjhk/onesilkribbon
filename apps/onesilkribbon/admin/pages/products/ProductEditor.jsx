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
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useAdminConfig } from '../../config'
import { api } from '../../lib/api'
import { useListRequest } from '../../lib/use-list-request'
import SkuMatrix from './SkuMatrix'
import { matrixValue } from './sku-matrix'
import p from './products.module.css'
import BatchSkuModal from './BatchSkuModal'
import { duplicateProduct, clearDuplicateAttempt } from './product-duplicate'
import ProductProfit from './ProductProfit'
import ProductBasicCard from './ProductBasicCard'
import { normalizeProductMedia } from '@/lib/media-url.mjs'
import { collectPhotos, presentation, colourField } from './product-presentation'
import ProductImagesCard from './ProductImagesCard'
import ProductOptionsCard from './ProductOptionsCard'
import ProductSkuTable from './ProductSkuTable'
import ProductSpecificationsCard from './ProductSpecificationsCard'
import ProductSidebar from './ProductSidebar'
import {
  applyEditorUpdate, attributeKey, buildCombos, buildProductPayload, buildSkuRows, createSku,
  commitSkuOption, describeSaveError, duplicateSkuRowError, editorStateSnapshot, fabricShadeError,
  initialSpecifications, isValidProductCollection, isValidProductSlug, loadAttributeConfig, loadSku, normalizedSkuStock, optObj,
  optionConfigError, randomRequestId, removeSkuAttribute, removeSkuOption, renameSkuAttribute, renameSkuOption,
  requestIdForAttempt, saveFailureRecovery, sellableSkuError, skuColourValue, skuRowKey, unpricedSkus,
} from './product-editor-helpers'
import {
  PageHeader, SaveBar, Modal, Segmented, Button, ConfirmDialog, Notice, useToast, useUnsavedWarning, styles as s,
} from '../../ui'
import { FABRIC_COLLECTION, fabricColourNameMissing, fabricDraftTemplate, isFabricCatalogueListing } from '@/lib/fabric'

export default function ProductEditor({ product, initialSkus, onSaved, onClose, onAliasSaved, onCostSaved }) {
  const basicRef = useRef(null)
  const moreRef = useRef(null)
  const matrixRef = useRef(null)
  const variantsRef = useRef(null)
  const optionsRef = useRef(null)
  const specsRef = useRef(null)
  const archivedSkus = useRef(new Map())
  const skuRevealNonce = useRef(0)
  const [matrixOpen,setMatrixOpen] = useState(false)
  const [skuReveal, setSkuReveal] = useState(null)
  function reveal(ref) {
    if (!ref.current) return
    if (ref.current.tagName==='DETAILS') ref.current.open = true
    ref.current.scrollIntoView({block:'start'})
  }
  function revealSection(section) {
    if (section === 'basic') reveal(basicRef)
    else if (section === 'slug') reveal(moreRef)
    else if (section === 'options') reveal(optionsRef)
    else if (section === 'specifications') reveal(specsRef)
    else reveal(variantsRef)
  }
  const [mode, setMode] = useState('price_gbp')
  const cfg = useAdminConfig()
  const router = useRouter()
  const toast = useToast()
  const { data: fabricTypeData, error: fabricTypeError } = useListRequest('/api/admin/fabric-types')
  const fabricTypes = useMemo(() => fabricTypeData?.types || [], [fabricTypeData])
  const isNew = product === 'new'
  const defaultCollection = cfg.collections[0]?.value || ''
  const fabricDefaultsApplied = useRef(false)
  const initial = useRef(null)
  if (!initial.current) {
    const originalMedia = isNew ? {} : normalizeProductMedia(product)
    initial.current = {
      originalMedia,
      form: isNew
        ? { name: '', slug: '', description: '', collection: defaultCollection, active: true, featured: false, sort_order: 0 }
        : {
            name: product.name || '', slug: product.slug || '',
            description: product.description || '',
            collection: product.collection || defaultCollection,
            active: product.is_active !== false,
            featured: product.is_featured || false,
            sort_order: product.sort_order || 0,
          },
      images: originalMedia.images || [],
      specifications: initialSpecifications(product, isNew),
      attrConfig: isNew ? [] : loadAttributeConfig(originalMedia.attribute_config),
      skus: (initialSkus || []).map(sku => loadSku(normalizeProductMedia(sku))),
      deletedSkuIds: [],
    }
  }
  const initialData = initial.current
  const [form, setFormState] = useState(initialData.form)
  const [images, setImagesState] = useState(initialData.images)
  const [specifications, setSpecificationsState] = useState(initialData.specifications)
  const [attrConfig, setAttrConfigState] = useState(initialData.attrConfig)
  const [skus, setSkusState] = useState(initialData.skus)
  const [deletedSkuIds, setDeletedSkuIdsState] = useState(initialData.deletedSkuIds)

  const [aliasDirty, setAliasDirty] = useState(false)
  const aliasDirtyRef = useRef(false)
  const [costOpen,setCostOpen] = useState(false)
  const [batchOpen, setBatchOpen] = useState(false)
  const [batchScope, setBatchScope] = useState(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(null) // { kind: 'delete'|'regen'|'price'|'duplicate', ... }
  const [busy, setBusy] = useState(false)
  const [needsReload, setNeedsReload] = useState(false)
  const [ambiguousSave, setAmbiguousSave] = useState(false)
  const ambiguousSaveRef = useRef(false)
  useEffect(() => {
    if (!product?.id) return undefined
    return () => clearDuplicateAttempt(product.id)
  }, [product?.id])
  const [slugTouched, setSlugTouched] = useState(false)
  const saveAttempt = useRef(null)
  const [baseline, setBaseline] = useState(() => editorStateSnapshot(initialData))
  const formRef = useRef(form)
  const imagesRef = useRef(images)
  const specificationsRef = useRef(specifications)
  const attrConfigRef = useRef(attrConfig)
  const skusRef = useRef(skus)
  const deletedSkuIdsRef = useRef(deletedSkuIds)
  formRef.current = form
  imagesRef.current = images
  specificationsRef.current = specifications
  attrConfigRef.current = attrConfig
  skusRef.current = skus
  deletedSkuIdsRef.current = deletedSkuIds
  const currentSnapshot = useMemo(
    () => editorStateSnapshot({ form, images, specifications, attrConfig, skus, deletedSkuIds }),
    [form, images, specifications, attrConfig, skus, deletedSkuIds],
  )
  const latestSnapshot = useRef(currentSnapshot)
  latestSnapshot.current = currentSnapshot
  const dirty = currentSnapshot !== baseline
  const markSaved = () => setBaseline(latestSnapshot.current)

  function markAmbiguousSave(value) {
    ambiguousSaveRef.current = value
    setAmbiguousSave(value)
  }
  // Only react when the alias-dirty boolean actually flips, and never wipe an
  // unresolved save warning (the save attempt/request_id is still in flight).
  function handleAliasDirty(value) {
    const next = Boolean(value)
    if (next === aliasDirtyRef.current) return
    aliasDirtyRef.current = next
    setAliasDirty(next)
    if (!ambiguousSaveRef.current) setError('')
  }

  // Editing a draft field only marks the form dirty and clears the old save
  // error when the logical value actually changes. No-op callbacks (unchanged
  // focus/blur commits, add+remove, revert) leave dirty, errors and the active
  // save attempt/request_id untouched; request_id reuse itself is decided by
  // requestIdForAttempt when save() compares payload signatures.
  // After an ambiguous (response-lost) save failure, mutations stay blocked
  // until the same payload is retried with its original request_id and the
  // server confirms the result.
  function applySlice(ref, setState, update) {
    if (ambiguousSaveRef.current) return false
    const result = applyEditorUpdate(ref.current, update)
    if (!result.changed) return false
    ref.current = result.value
    setError('')
    setState(result.value)
    return true
  }
  const setForm = update => applySlice(formRef, setFormState, update)
  const setImages = update => applySlice(imagesRef, setImagesState, update)
  const setSpecifications = update => applySlice(specificationsRef, setSpecificationsState, update)
  const setAttrConfig = update => applySlice(attrConfigRef, setAttrConfigState, update)
  const setSkus = update => applySlice(skusRef, setSkusState, update)
  const setDeletedSkuIds = update => applySlice(deletedSkuIdsRef, setDeletedSkuIdsState, update)
  function sidebarSetForm(update) {
    const patch = typeof update === 'function' ? update(formRef.current) : update
    if (patch && Object.hasOwn(patch, 'slug') && String(patch.slug ?? '') !== String(formRef.current.slug ?? '')) {
      setSlugTouched(true)
    }
    setForm(update)
  }
  function scrollVariantRow(index) {
    if (!Number.isInteger(index) || index < 0) return
    const sku = skus[index]
    if (!sku) return
    skuRevealNonce.current += 1
    setSkuReveal({ key: skuRowKey(sku, index), nonce: skuRevealNonce.current })
  }
  useUnsavedWarning((dirty || aliasDirty) && !saving)

  const attrNames = useMemo(() => {
    const names = attrConfig.filter(a => a.name.trim()).map(a => a.name.trim())
    if (form.collection===FABRIC_COLLECTION && !names.some(colourField)) names.unshift('Colour')
    return names
  }, [attrConfig, form.collection])
  const slugChanged = !isNew && product.slug && form.slug.trim() !== product.slug
  const isFabric = form.collection === FABRIC_COLLECTION
  const catalogueOnly = isFabricCatalogueListing({ collection: form.collection, specifications }) &&
    !skus.some(sku => sku.is_active !== false)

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
  // 不在组合里的旧 SKU 标记删除（保存时有订单记录的会改为停用，不会真删）。
  // 被移除的旧行暂存在 archivedSkus 里，重新加回同一选项组合时复用原行和价格库存。
  function generateSkus(combos) {
    const archived = [...archivedSkus.current.values()]
    const { next, removedIds } = buildSkuRows(skus, combos, archived)
    const comboKeys = new Set(combos.map(attributeKey))
    for (const k of skus) {
      const key = attributeKey(k.attributes)
      if (!comboKeys.has(key)) archivedSkus.current.set(key, k)
    }
    for (const key of comboKeys) archivedSkus.current.delete(key)
    const presentIds = next.map(k => k.id).filter(Boolean)
    setDeletedSkuIds(p => {
      const ids = new Set(p)
      let changed = false
      for (const id of removedIds) if (!ids.has(id)) { ids.add(id); changed = true }
      for (const id of presentIds) if (ids.delete(id)) changed = true
      return changed ? [...ids] : p
    })
    setSkus(next)
    setMode('price_gbp')
    toast.success(`已生成 ${next.length} 个规格组合`)
  }

  function addSku() {
    const row = { ...createSku(attrConfig), _shadeEdited: isFabric }
    setSkus(p => [...p, row])
    const key = skuRowKey(row)
    if (key !== '') {
      skuRevealNonce.current += 1
      setSkuReveal({ key, nonce: skuRevealNonce.current })
    }
  }
  const updateSku = (i, patch) => setSkus(p => p.map((k, j) => (j === i ? { ...k, ...patch } : k)))
  function updateSkuAttr(i,name,value) {
    const shade = colourField(name)
    setSkus(p => p.map((k, j) => {
      if (j !== i) return k
      const attributes = { ...k.attributes, [name]: value }
      // Keep only the configured colour key so a legacy alias (e.g. 颜色) cannot
      // override the value the merchant just typed.
      if (shade) for (const legacy of ['颜色', 'Colour', 'Color', 'color', 'colour']) {
        if (legacy !== name) delete attributes[legacy]
      }
      return { ...k, attributes, ...(shade ? { colour: value, _shadeEdited: true } : {}) }
    }))
  }

  // Committing a free-text SKU value must make it selectable on the product
  // page. Add it to the configured options, or rename the option it replaced
  // when no other SKU still uses the old value (keeping that option's photo).
  function commitSkuAttr(i,name,value,previousValue) {
    setAttrConfig(list => commitSkuOption(list, skus, {
      rowIndex: i,
      name,
      value,
      previous: previousValue ?? skus[i]?.attributes?.[name] ?? (colourField(name) ? skus[i]?.colour : ''),
      shade: Boolean(colourField(name)),
    }))
  }

  // Renaming or deleting an option inside the options card must update the SKU
  // attributes that customers actually match against, not only attribute_config.
  const renameAttribute = (previous, next) => setSkus(list => renameSkuAttribute(list, previous, next))
  const renameOption = (name, previous, next) => setSkus(list =>
    renameSkuOption(list, name, previous, next, { colour: Boolean(colourField(name)) }))
  const removeAttribute = name => setSkus(list => removeSkuAttribute(list, name))
  function removeOption(name, value) {
    for (const k of skus) {
      if (k.attributes?.[name] === value) archivedSkus.current.set(attributeKey(k.attributes), k)
    }
    const { next, removedIds } = removeSkuOption(skus, name, value)
    if (removedIds.length) setDeletedSkuIds(p => [...p, ...removedIds])
    setSkus(next)
  }
  function removeSku(i) {
    const sku = skus[i]
    if (sku.id) setDeletedSkuIds(p => [...p, sku.id])
    setSkus(p => p.filter((_, j) => j !== i))
  }

  // ── 保存 ────────────────────────────────────────────────────────────────
  function trySave() {
    if (needsReload) return
    if (ambiguousSaveRef.current) { save(); return }
    setError('')
    if (aliasDirty) { reveal(basicRef); setError('请先保存内部中文名，或将它改回原值'); return }
    if (!form.name.trim()) { reveal(basicRef); setError('请填写商品名称'); return }
    const collection = String(form.collection ?? '').trim()
    if (!isValidProductCollection(collection)) {
      reveal(basicRef)
      setError('所属系列无效，请重新选择商品系列')
      return
    }
    const slug = form.slug.trim()
    if (!slug) { reveal(moreRef); setError('请填写网址'); return }
    if (!isValidProductSlug(slug)) {
      reveal(moreRef)
      setError('网址只能包含小写字母、数字和连字符（例如 mulberry-silk-ribbon），最长 80 个字符，请修改后再保存')
      return
    }
    const optionError = optionConfigError(attrConfig)
    if (optionError) { reveal(optionsRef); setError(optionError); return }
    if (isFabric && form.active) {
      const shadeError = fabricShadeError(skus, attrConfig)
      if (shadeError) {
        reveal(variantsRef)
        setError(shadeError)
        return
      }
      const missingEnglishName = skus.some(sku => sku?.is_active !== false &&
        fabricColourNameMissing(skuColourValue(sku, attrConfig)))
      if (missingEnglishName) {
        reveal(variantsRef)
        setError('颜色英文名缺失：请为新增的颜色补充英文名（未映射的中文颜色不能上架）')
        return
      }
    }
    const duplicateRow = duplicateSkuRowError(skus, attrConfig)
    if (duplicateRow) {
      reveal(variantsRef)
      scrollVariantRow(duplicateRow.index)
      setError(duplicateRow.message)
      return
    }
    const isFabricCollection = form.collection === FABRIC_COLLECTION
    const draft = isFabricCollection && !form.active
    const invalid = skus.findIndex(k => {
      const priceInvalid = String(k.price_gbp ?? '').trim() !== '' &&
        matrixValue(k.price_gbp, 'price_gbp') == null &&
        !initialSkus?.some(original => original.id === k.id && original.price_gbp === k.price_gbp)
      const stockInvalid = k.stock_qty !== k._loaded_stock_qty &&
        matrixValue(normalizedSkuStock(k, { fabric: isFabricCollection, draft }), 'stock_qty', isFabricCollection) == null
      return priceInvalid || stockInvalid
    })
    if (invalid >= 0) {
      reveal(variantsRef)
      scrollVariantRow(invalid)
      setError(`第 ${invalid + 1} 行规格的价格或库存格式不正确：价格最多两位小数，库存按件或 0.1 米填写`)
      return
    }
    // Fabric drafts may omit price/stock; the API normalizes blanks and blocks
    // publication until the required fields and at least one sellable SKU exist.
    const { blank, zero } = form.collection !== FABRIC_COLLECTION ? unpricedSkus(skus) : { blank: [], zero: [] }
    if (blank.length) {
      const index = skus.indexOf(blank[0])
      reveal(variantsRef)
      scrollVariantRow(index)
      setError(`有 ${blank.length} 个启用中的规格还没填价格（第 ${index + 1} 行）：请填写价格，或先停用这些规格。`)
      return
    }
    // Mirror the server publication rule: active listings outside catalogue-only
    // mode need at least one enabled SKU with a positive price.
    const sellableError = sellableSkuError({ active: form.active, catalogueOnly }, skus)
    if (sellableError) {
      reveal(variantsRef)
      const index = skus.findIndex(k => k.is_active !== false)
      if (index >= 0) scrollVariantRow(index)
      setError(sellableError)
      return
    }
    if (form.collection !== FABRIC_COLLECTION && zero.length) {
      setConfirm({ kind: 'price', count: zero.length })
      return
    }
    save()
  }

  async function save() {
    setConfirm(null)
    if (needsReload) return
    setSaving(true); if (!ambiguousSaveRef.current) setError('')
    let res
    try {
      const payload = buildProductPayload({
        isNew, product, form, images, attrConfig, specifications, skus, deletedSkuIds,
      })
      const signature = JSON.stringify(payload)
      // An unresolved save must only be retried with the exact same payload;
      // mutations are blocked, so a mismatch here means someone bypassed the
      // editor gate and we refuse to mint a new request_id or duplicate.
      if (ambiguousSaveRef.current && saveAttempt.current && saveAttempt.current.signature !== signature) {
        setError('上一次保存请求还没有确认结果，请先重试同一保存请求，不要修改内容。')
        setSaving(false)
        return
      }
      saveAttempt.current = requestIdForAttempt(saveAttempt.current, signature, randomRequestId)
      const body = { ...payload, request_id: saveAttempt.current.requestId }
      res = await api('/api/admin/products', { method: 'POST', body })
    } catch (e) {
      const recovery = saveFailureRecovery(e, { isNew })
      if (recovery.ambiguous) {
        // Keep the editor mounted with the merchant's edits and the same
        // saveAttempt/request_id. Retrying the same payload is idempotent on
        // the server, so this must never auto-reload, unmount or close.
        markAmbiguousSave(true)
        setError(recovery.message)
        setSaving(false)
        return
      }
      markAmbiguousSave(false)
      const described = describeSaveError(e)
      setError(described.message)
      revealSection(described.section)
      setSaving(false)
      return
    }
    saveAttempt.current = null
    markAmbiguousSave(false)
    setError('')
    markSaved() // 已保存，离开不再提示
    if (res?.deactivated) toast.success(`已保存。${res.deactivated} 个删掉的规格有历史订单，改为停用保留`)
    else toast.success('已保存')
    // 保存后重新从数据库取一遍再显示：新加的 SKU 拿到 id，库存基准也更新成最新值，
    // 否则接着再改再保存，新 SKU 会被重复插入一次。刷新失败时锁定编辑，等页面上的
    // “重试”重新加载最新数据后再继续，避免用旧的 SKU id/版本号再次保存。
    try {
      if (!onSaved) {
        if (!isNew) setNeedsReload(true)
      } else if (await onSaved(isNew ? res?.id : product.id) === false) {
        setNeedsReload(true)
      }
    } catch {
      setNeedsReload(true)
    } finally { setSaving(false) }
  }

  async function doDelete() {
    setBusy(true)
    try {
      const res = await api('/api/admin/products', { method: 'POST', body: { action: 'delete', product: { id: product.id } } })
      markSaved()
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

  function close() {
    if ((!dirty && !aliasDirty) || window.confirm('有修改还未保存，确定放弃吗？')) onClose()
  }
  function openBatch(scope) {
    const preset = scope && typeof scope === 'object' && !Array.isArray(scope)
      ? Object.fromEntries(Object.entries(scope).filter(([, value]) => value != null))
      : {}
    setBatchScope(Object.keys(preset).length ? preset : null)
    setBatchOpen(true)
  }

  const draftProduct = useMemo(()=>({...form,images,specifications,attribute_config:attrConfig}),[form,images,specifications,attrConfig])
  const deferredSkus = useDeferredValue(skus)
  const view = useMemo(()=>presentation(draftProduct,deferredSkus,fabricTypes),[draftProduct,deferredSkus,fabricTypes])
  const photos = useMemo(()=>collectPhotos(draftProduct,deferredSkus),[draftProduct,deferredSkus])
  const sidebar = <ProductSidebar form={form} setForm={sidebarSetForm} onCollectionChange={selectCollection} cfg={cfg} isNew={isNew} product={product} />
  const reloadWarning = '商品已保存，但刷新最新数据失败。为避免重复写入或覆盖，请先加载最新数据后再继续编辑。'
  const body = (
    <div className={p.editor} inert={saving || busy}>
      {!onClose && <PageHeader back="/admin/products" title={isNew ? '新建商品' : view.title || '编辑商品'} />}
      {!isNew && !!view.issues.length && <div className={p.advice}>
        <strong>待核对</strong> {view.issues.join(' · ')}
      </div>}
      <div className={p.sections} inert={needsReload || ambiguousSave}>
        <details ref={basicRef} className={p.options} open={isNew}>
          <summary>商品信息 · {form.active ? (catalogueOnly ? '目录展示' : '上架中') : '已下架'} · 名称、描述与分类</summary>
          <div className={onClose ? s.stack : s.split}>
            <ProductBasicCard form={form} isNew={isNew} setForm={setForm} product={product} slugTouched={slugTouched} onAliasSaved={onAliasSaved}
              onAliasDirty={handleAliasDirty}/>
            {sidebar}
          </div>
        </details>
        <div>
          <ProductImagesCard photos={photos} images={images} setImages={setImages} setAttrConfig={setAttrConfig} setSkus={setSkus} view={view}
            liveUrl={!isNew && product.is_active !== false ? `${cfg.siteUrl}/collections/${product.collection}/${product.slug}` : null}/>
        </div>
        <div className={s.stack} ref={variantsRef}>
          {catalogueOnly && <Notice>目录展示仅显示色号和面料参数。需要开放购买时，请先完善参数和销售规格。</Notice>}
          {!catalogueOnly && <ProductSkuTable product={draftProduct} skus={skus} attrNames={attrNames} fabricMode={isFabric}
            deletedSkuIds={deletedSkuIds} reveal={skuReveal} onUpdate={updateSku} onUpdateAttr={updateSkuAttr} onCommitAttr={commitSkuAttr}
            onRemove={removeSku} onAdd={addSku} onBatch={()=>openBatch(null)}/>}
          {!isNew && !catalogueOnly && <div><Button size="sm" icon="trend" onClick={()=>setCostOpen(true)}>成本与利润</Button></div>}
          <details ref={optionsRef} className={p.options} open={catalogueOnly || (isNew && !skus.length)}>
            <summary>{catalogueOnly ? '目录色号与图片' : '规格选项与批量生成'} · {attrNames.join(' / ') || '添加颜色、宽度或长度'}</summary>
            <ProductOptionsCard attrConfig={attrConfig} setAttrConfig={setAttrConfig} onGenerate={askGenerate} catalogueOnly={catalogueOnly}
              onRenameAttribute={renameAttribute} onRenameOption={renameOption}
              onRemoveAttribute={removeAttribute} onRemoveOption={removeOption}/>
          </details>
          {catalogueOnly && <details className={p.options}>
            <summary>准备开放购买 · 销售规格</summary>
            <ProductSkuTable product={draftProduct} skus={skus} attrNames={attrNames} fabricMode
              deletedSkuIds={deletedSkuIds} reveal={skuReveal} onUpdate={updateSku} onUpdateAttr={updateSkuAttr} onCommitAttr={commitSkuAttr}
              onRemove={removeSku} onAdd={addSku} onBatch={()=>openBatch(null)}/>
          </details>}
          {!!skus.length && !catalogueOnly && <details className={p.options} ref={matrixRef} onToggle={e=>setMatrixOpen(e.currentTarget.open)}>
            <summary>高级批量编辑 · 价格与库存矩阵</summary>
            {matrixOpen && <div className={s.stack}>
              <Segmented value={mode} onChange={setMode} options={[
                {value:'price_gbp',label:'价格矩阵'}, {value:'stock_qty',label:'库存矩阵'},
              ]}/>
              <SkuMatrix skus={skus} names={attrNames} fabric={isFabric} field={mode}
                setSkus={setSkus} onUpdate={updateSku} onList={()=>{matrixRef.current.open=false;reveal(variantsRef)}} onBatch={openBatch}/>
            </div>}
          </details>}
        </div>
        <details ref={specsRef} className={p.options} open={isFabric && (isNew || catalogueOnly)}>
          <summary>{isFabric?'面料参数 · 布种、姆米、门幅与连裁长度':'商品参数 · 材质与规格说明'}</summary>
          <ProductSpecificationsCard specifications={specifications} setSpecifications={setSpecifications} collection={form.collection}
            fabricTypes={fabricTypes} fabricTypesError={fabricTypeError} />
        </details>
        <details className={p.options} ref={moreRef}>
          <summary>{isNew ? '高级设置 · 商品网址' : '高级设置 · 网址、复制和删除'}</summary>
          <div className={s.stack}>
            <ProductSidebar more form={form} setForm={sidebarSetForm} cfg={cfg} isNew={isNew} product={product}
              slugChanged={slugChanged} onDelete={()=>setConfirm({kind:'delete'})}/>
            {!isNew && <Button icon="copy" onClick={()=>setConfirm({kind:'duplicate'})}>复制商品</Button>}
          </div>
        </details>
      </div>
      {!onClose && <SaveBar error={error} dirty={dirty || aliasDirty} saving={saving} disabled={needsReload || (!ambiguousSave && !isNew && !dirty && !aliasDirty)}
        cleanMessage={isNew ? '填好后点保存' : undefined} onSave={trySave} />}
    </div>
  )
  return <>
    {needsReload && !onClose && <Notice tone="warning" style={{ marginBottom: 16 }}>{reloadWarning}</Notice>}
    {onClose ? <Modal drawer open title={view.title || '编辑商品'} width={890} onClose={saving || busy ? undefined : close}
      footer={<>
        {needsReload && <div role="alert" className={s.textDanger}>{reloadWarning}</div>}
        {error && <div role="alert" className={s.textDanger}>{error}</div>}
        <Button disabled={saving || busy} onClick={close}>取消</Button>
        <Button variant="primary" loading={saving} disabled={needsReload || (!ambiguousSave && !dirty && !aliasDirty) || busy} onClick={trySave}>保存</Button>
      </>}>{body}</Modal> : body}
      {costOpen && <ProductProfit scope={{product:draftProduct,skus,draft:dirty}} onSaved={onCostSaved} onClose={()=>setCostOpen(false)}/>}
      <BatchSkuModal key={mode} initialField={mode === 'stock_qty' ? mode : 'price_gbp'} initialFilter={batchScope || {}}
        open={batchOpen} onClose={() => { setBatchOpen(false); setBatchScope(null) }} skus={skus} attrNames={attrNames} fabricMode={form.collection === FABRIC_COLLECTION}
        onApply={(next, msg) => { setSkus(next); toast.success(msg) }} />

      <ConfirmDialog open={confirm?.kind === 'regen'} title="重新生成规格"
        message={`按现在的选项重新生成后，有 ${confirm?.dropping?.length || 0} 个现有规格不在新组合里，保存时会被删除（有订单记录的改为停用）。无法与旧规格一一对应的新组合会以空价格和 0 库存开始。确定吗？`}
        danger confirmLabel="生成" onCancel={() => setConfirm(null)}
        onConfirm={() => { generateSkus(confirm.combos); setConfirm(null) }} />
      <ConfirmDialog open={confirm?.kind === 'price'} title="有规格价格是 0"
        message={`有 ${confirm?.count} 个启用中的规格价格是 0，这些规格不会出现在商品详情页。仍要保存吗？`}
        confirmLabel="仍然保存" onCancel={() => setConfirm(null)} onConfirm={save} />
      <ConfirmDialog open={confirm?.kind === 'delete'} title="删除商品" danger confirmLabel="删除" loading={busy}
        message={`确定删除「${product?.name || ''}」吗？没有订单记录的商品删除后无法恢复；有订单记录的会改为下架。`}
        onCancel={() => setConfirm(null)} onConfirm={doDelete} />
      <ConfirmDialog open={confirm?.kind === 'duplicate'} title="复制商品" confirmLabel="复制" loading={busy}
        message={dirty
          ? '复制的是已保存的版本，当前没保存的修改不会带过去。新商品处于下架状态，规格的价格、库存、图片和成本会一起复制。'
          : '会复制出一个内容相同、处于下架状态的新商品：规格的价格、库存、图片和成本会一起复制，内部中文名也会保留。'}
        onCancel={() => { clearDuplicateAttempt(product?.id); setConfirm(null) }} onConfirm={doDuplicate} />
    </>
}
