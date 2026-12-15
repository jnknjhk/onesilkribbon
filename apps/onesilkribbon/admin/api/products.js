// /api/admin/products
//   GET                        商品列表（服务端分页、搜索、筛选）
//   GET ?view=stock            库存列表（服务端分页、搜索、筛选）
//   GET ?id=x                  单个商品（完整字段）+ 它的全部 SKU（包括已停用的）
//   POST                       { action: 'create' | 'update' | 'delete', product, skus, deletedSkuIds }
import { supabaseAdmin as supabase } from '@osr/core/lib/supabase'
import { verifyAdmin } from '../auth'
import { errorResponse } from '@osr/core/lib/api-error'
import { cleanSearch, fetchAll, pageRange, readSettings, isMissingRpc, isMissingRelation } from './_helpers'
import { parseStockQuantity } from '../lib/stock-quantity'
import { revalidateCatalog } from '../lib/revalidate'
import { recordAdminAction } from '../lib/audit'
import { canAccessInternalProductNames } from '../lib/internal-product-names'
import { storefrontCopy } from '@/lib/storefront-copy'
import { presentation, supplierSearchTerms } from '../pages/products/product-presentation'
import { filterFabricCatalog, fabricTypeChangeError } from '@/lib/fabric-types'
import { readAdminFabricTypes } from '../lib/fabric-types'
import { FABRIC_COLLECTION, fabricPublishErrors, normalizeFabricDraftSkus, normalizeFabricSpecifications } from '@/lib/fabric'

const DEFAULT_LOW_STOCK = 3

// The options card edits customer-facing choices; each SKU must stay a valid,
// unique combination of them. Rejecting stale keys here prevents a product
// whose variants no longer match any selectable option from being published.
function skuAttributeErrors(attributeConfig, skus, active, fabric = false) {
  if (!Array.isArray(attributeConfig) || attributeConfig.length === 0) return []
  const names = []
  const values = new Map()
  for (const attribute of attributeConfig) {
    if (!attribute || typeof attribute !== 'object' || Array.isArray(attribute)) return ['选项配置格式无效']
    const name = String(attribute.name ?? '').trim()
    if (!name) return ['选项名称不能为空']
    if (values.has(name)) return [`选项名称重复：${name}`]
    const options = (Array.isArray(attribute.options) ? attribute.options : [])
      .map(option => String(option && typeof option === 'object' ? option.value ?? '' : option ?? '').trim())
      .filter(Boolean)
    if (!options.length) return [`选项「${name}」还没有选项值`]
    if (new Set(options).size !== options.length) return [`选项「${name}」有重复的选项值`]
    names.push(name)
    values.set(name, new Set(options))
  }

  const seen = new Set()
  for (const sku of skus) {
    const attributes = sku?.attributes ?? {}
    if (typeof attributes !== 'object' || Array.isArray(attributes)) return ['规格选项属性格式无效']
    const unknown = Object.keys(attributes).filter(name => !values.has(name))
    if (unknown.length) {
      return [`规格包含已删除的选项：${unknown.join('、')}，请按选项重新生成规格`]
    }
    // Imported SKUs can have an empty attributes object and encode the choice
    // in sku_code; the storefront recovers those. Only enforce completeness for
    // rows that actually carry configured attributes, so editing a legacy
    // product does not force a destructive SKU regeneration.
    const sellable = active && Number(sku?.price_gbp) > 0
    if (sellable && Object.keys(attributes).length > 0) {
      for (const name of names) {
        const value = attributes[name]
        if (typeof value !== 'string' || !value.trim()) {
          return [`有规格缺少选项「${name}」，请按选项重新生成规格`]
        }
        if (!values.get(name).has(value)) {
          return [`规格「${name}」的值「${value}」已不在选项列表中，请重新生成规格`]
        }
      }
    }
    const complete = names.every(name =>
      typeof attributes[name] === 'string' && attributes[name].trim() && values.get(name).has(attributes[name]))
    if (!complete) continue
    const key = JSON.stringify(names.map(name => [name, attributes[name]]))
    if (seen.has(key)) return ['有重复的规格组合，请按选项重新生成规格']
    seen.add(key)
  }

  // Every option must be reachable from at least one sellable SKU. Fabric
  // catalogues may list colours that are not stocked yet, so only enforce this
  // for ordinary products whose rows all carry configured attributes.
  if (active && !fabric) {
    const sellable = skus.filter(sku => sku && sku.is_active !== false && Number(sku?.price_gbp) > 0)
    const comparable = sellable.filter(sku => Object.keys(sku.attributes || {}).length > 0)
    if (comparable.length > 0 && comparable.length === sellable.length) {
      for (const name of names) {
        const used = new Set(comparable.map(sku => sku.attributes[name]))
        for (const value of values.get(name)) {
          if (!used.has(value)) return [`选项「${name}」的值「${value}」没有对应的启用规格`]
        }
      }
    }
  }
  return []
}

async function lowStockThreshold() {
  try {
    const settings = await readSettings(supabase, ['low_stock_threshold'])
    const value = parseInt(settings.low_stock_threshold, 10)
    return Number.isFinite(value) ? value : DEFAULT_LOW_STOCK
  } catch {
    return DEFAULT_LOW_STOCK
  }
}

function summarizeProduct(product, skus, threshold, fabricTypes = []) {
  const list = skus || []
  const { issues, title, summary: storefront, previews } = presentation(product,list,fabricTypes)
  const { attribute_config: _options, specifications: _specs, ...summary } = product
  return {
    ...summary, issues, storefrontName:title,
    ...storefront,
    out_count: previews.filter(k => k.stock <= 0).length,
    low_count: previews.filter(k => k.stock > 0 && k.stock <= threshold).length,
  }
}

// Read a complete, stable-ordered set even when the API caps rows per response.
async function productSkus(makeQuery) {
  const rows = []
  let expected
  while (rows.length < 100000) {
    const {data, count, error} = await makeQuery().order('id').range(rows.length, rows.length + 999)
    if (error) return {error}
    expected ??= count
    if (!Array.isArray(data) || count == null || expected !== count) break
    rows.push(...data)
    if (rows.length === count) return {data:rows}
    if (!data.length || rows.length > count) break
  }
  return {error:new Error('Incomplete SKU read')}
}

async function skuGroups(ids) {
  const groups = {}
  if (!ids.length) return groups
  const res = await productSkus(() => supabase.from('product_skus')
    .select('id, product_id, stock_qty, price_gbp, is_active, colour, colour_hex, attributes, images, sku_code', {count:'exact'}).in('product_id', ids))
  if (res.error) throw res.error
  for (const sku of res.data) (groups[sku.product_id] ||= []).push(sku)
  return groups
}

async function productList(searchParams, threshold, includeInternalNames) {
  const { page, pageSize, from, to } = pageRange(searchParams)
  const q = cleanSearch(searchParams.get('q'))
  const collection = searchParams.get('collection') || ''
  const productId = searchParams.get('productId') || ''
  const status = searchParams.get('status') || ''
  const stockFilter = ['low','out','warning'].includes(status)
  const sort = searchParams.get('sort')
  const extras = (q ? ', sku_match:product_skus(), colour_match:product_skus()' : '') +
    (stockFilter ? ', empty_sku:product_skus!inner()' : '')

  const fields = 'id, name, slug, collection, images, is_active, is_featured, created_at, specifications, attribute_config'
  const internalFields = q
    ? ', internal:product_internal_names(internal_name), alias_match:product_internal_names()'
    : ', internal:product_internal_names(internal_name)'
  function filteredProducts(selectedFields, options) {
    let query = supabase.from('products')
      .select(selectedFields + extras + (includeInternalNames ? internalFields : ''), options)
    if (q) {
      const filters = [`name.ilike.%${q}%`, `slug.ilike.%${q}%`]
      for (const term of supplierSearchTerms(q)) filters.push(`name.ilike.%${term}%`)
      query = query.ilike('sku_match.sku_code', `%${q}%`)
      query = query.ilike('colour_match.colour', `%${q}%`)
      filters.push('sku_match.not.is.null','colour_match.not.is.null')
      if (includeInternalNames) {
        query = query.ilike('alias_match.internal_name', `%${q}%`)
        filters.push('alias_match.not.is.null')
      }
      query = query.or(filters.join(','))
    }
    if (collection) query = query.eq('collection', collection)
    if (productId) query = query.eq('id', productId)
    if (status === 'active') query = query.eq('is_active', true)
    if (status === 'inactive') query = query.eq('is_active', false)
    if (stockFilter) query = availability(query.not('is_active','is',false),status,threshold,'empty_sku.')
    if (sort === 'name') return query.order('name').order('id')
    if (sort === 'position') return query.order('sort_order').order('id')
    return query.order('created_at', { ascending: sort === 'old' }).order('id', { ascending: false })
  }

  let catalog
  let fabricTypes = null
  if (collection === FABRIC_COLLECTION) {
    try {
      fabricTypes = await readAdminFabricTypes(supabase)
    } catch (error) {
      if (!isMissingRelation(error)) return errorResponse(error, { tag: 'admin-fabric-types-read' })
    }
    if (fabricTypes) {
      const candidates = await fetchAll(() => filteredProducts('id, specifications'))
      if (candidates.error) return errorResponse(candidates.error, { tag: 'admin-fabric-candidates' })
      catalog = filterFabricCatalog(candidates.data, fabricTypes, searchParams.get('fabricType'))
    }
  }

  if (searchParams.get('view') === 'stock') {
    return stockList(searchParams, threshold, includeInternalNames, catalog, filteredProducts)
  }
  // Filter before pagination only in the health view.
  if (status === 'attention') {
    const candidates = await fetchAll(() => filteredProducts(fields))
    if (candidates.error) throw candidates.error
    const selected = catalog && new Map(catalog.matched.map(row=>[row.id,row.fabric]))
    const rows = selected ? candidates.data.filter(p=>selected.has(p.id)) : candidates.data
    const matches = []
    for (let start=0; start<rows.length; start+=50) {
      const group = rows.slice(start,start+50)
      const byId = await skuGroups(group.map(p=>p.id))
      for (const {internal, alias_match:_match, ...product} of group) {
        if (includeInternalNames) product.internal_name = internal?.internal_name ?? null
        if (selected) product.fabric = selected.get(product.id)
        const result = summarizeProduct(product,byId[product.id],threshold,fabricTypes || [])
        if (result.issues.length) matches.push(result)
      }
    }
    const totalPages = Math.max(1,Math.ceil(matches.length/pageSize))
    const current = Math.min(page,totalPages)
    return Response.json({ products: matches.slice((current-1)*pageSize,current*pageSize),
      total:matches.length, page:current, pageSize, totalPages, fabricCatalog:catalog?.fabricCatalog, lowStockThreshold:threshold })
  }
  const currentPage = catalog ? Math.min(page, Math.max(1, Math.ceil(catalog.matched.length / pageSize))) : page
  const fabricRows = catalog?.matched.slice((currentPage - 1) * pageSize, currentPage * pageSize)
  let pageResult = { data: [] }
  if (!fabricRows) {
    pageResult = await filteredProducts(fields, { count: 'exact' }).range(from, to)
  } else if (fabricRows.length) {
    pageResult = await filteredProducts(fields).in('id', fabricRows.map(row => row.id))
  }
  const { data, error, count } = pageResult
  if (error) return errorResponse(error, { tag: 'admin-products-list' })

  const ids = (data || []).map(p => p.id)
  const byProduct = await skuGroups(ids)
  const fabricByProduct = new Map(fabricRows?.map(({ id, fabric }) => [id, fabric]))
  let rowFabricTypes = fabricTypes
  if (!rowFabricTypes && (data || []).some(p => p.collection === FABRIC_COLLECTION)) {
    try {
      rowFabricTypes = await readAdminFabricTypes(supabase)
    } catch (error) {
      if (!isMissingRelation(error)) return errorResponse(error, { tag: 'admin-fabric-types-read' })
    }
  }
  const total = catalog?.matched.length ?? count ?? 0
  return Response.json({
    products: (data || []).map(({ internal, alias_match: _match, ...product }) => {
      if (includeInternalNames) product.internal_name = internal?.internal_name ?? null
      if (fabricRows) product.fabric = fabricByProduct.get(product.id)
      return summarizeProduct(product, byProduct[product.id], threshold, rowFabricTypes || [])
    }),
    ...(collection === FABRIC_COLLECTION ? { fabricCatalog: catalog?.fabricCatalog ?? null } : {}),
    total, page: currentPage, pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
    lowStockThreshold: threshold,
  })
}

// The dashboard includes sold-out variants. The two inventory chips are disjoint.
function availability(query, status, threshold, prefix = '') {
  const qty = prefix + 'stock_qty'
  query = query.not(prefix + 'is_active', 'is', false).gt(prefix + 'price_gbp', 0)
  if (status === 'low') return query.gt(qty, 0).lte(qty, threshold)
  const limit = status === 'out' ? 0 : threshold
  const options = prefix ? { referencedTable: prefix.slice(0,-1) } : undefined
  return query.or('stock_qty.is.null,stock_qty.lte.' + limit, options)
}

// Keep normal inventory pages server-paginated. For a filtered fabric category or
// name search, reuse the product matches and avoid a long URL or a 100-row cutoff.
async function stockList(params, threshold, includeInternalNames, catalog, filteredProducts) {
  const { page, pageSize, from, to } = pageRange(params)
  const status = params.get('status')
  const collection = params.get('collection')
  const productId = params.get('productId')
  const q = cleanSearch(params.get('q')).toLowerCase()
  const byQuantity = params.get('sort') === 'qty'
  const internal = includeInternalNames ? ',internal:product_internal_names(internal_name)' : ''
  function query() {
    let rows = supabase.from('product_skus')
      .select('id,product_id,colour,colour_hex,attributes,stock_qty,price_gbp,is_active,sku_code,products!inner(name,slug,is_active,collection' + internal + ')', {count:'exact'})
    if (productId) rows = rows.eq('product_id',productId)
    if (collection) rows = rows.eq('products.collection',collection)
    if (status === 'active' || status === 'inactive') rows = rows.eq('products.is_active', status === 'active')
    if (['out','low','warning'].includes(status)) {
      rows = availability(rows.not('products.is_active','is',false),status,threshold)
    }
    if (byQuantity) rows = rows.order('stock_qty',{ascending:true,nullsFirst:true})
    return rows.order('sku_code')
  }
  let skus, total
  if (q || catalog?.fabricCatalog?.type) {
    const matches = catalog ? {data:catalog.matched} : await fetchAll(() => filteredProducts('id'))
    if (matches.error) throw matches.error
    const ids = matches.data.map(p => p.id)
    const results = []
    for (let i = 0; i < ids.length; i += 80) {
      const chunk = await productSkus(() => query().in('product_id',ids.slice(i,i+80)))
      if (chunk.error) throw chunk.error
      for (const row of chunk.data) {
        const product = row.products
        if (!q || [product.name,storefrontCopy(product.name),product.slug,product.internal?.internal_name,row.colour,row.sku_code]
          .some(value => String(value || '').toLowerCase().includes(q))) results.push(row)
      }
    }
    results.sort((a,b) => (byQuantity && Number(a.stock_qty) - Number(b.stock_qty)) ||
      String(a.sku_code).localeCompare(String(b.sku_code)) || a.id.localeCompare(b.id))
    total = results.length
    skus = results.slice(from,to + 1)
  } else {
    const result = await query().order('id').range(from,to)
    if (result.error) throw result.error
    skus = result.data
    total = result.count
  }
  return Response.json({
    skus, total, page, pageSize, totalPages:Math.max(1,Math.ceil(total / pageSize)),
    lowStockThreshold:threshold, fabricCatalog:catalog?.fabricCatalog ?? null,
  })
}

export async function GET(req) {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const { searchParams } = new URL(req.url)
    const id = searchParams.get('id')
    if (id) {
      const [{ data: product, error }, { data: skus, error: skuError }, includeInternalNames] = await Promise.all([
        supabase.from('products').select('*').eq('id', id).maybeSingle(),
        productSkus(() => supabase.from('product_skus').select('*',{count:'exact'}).eq('product_id', id).order('created_at')),
        canAccessInternalProductNames(supabase, admin),
      ])
      if (error || skuError) return errorResponse(error || skuError, { tag: 'admin-products-get-one' })
      if (!product) return Response.json({ error: '找不到这个商品，可能已经被删除' }, { status: 404 })
      if (includeInternalNames) {
        const { data: alias, error: aliasError } = await supabase.from('product_internal_names')
          .select('internal_name').eq('product_id', id).maybeSingle()
        if (aliasError) return errorResponse(aliasError, { tag: 'admin-product-name-read' })
        product.internal_name = alias?.internal_name ?? ''
      }
      return Response.json({ product, skus: skus || [] })
    }

    if (searchParams.get('view') === 'counts') {
      const count = (columns = 'id') => supabase.from('products').select(columns, {count:'exact',head:true})
      const threshold = await lowStockThreshold()
      const countMatching = status => availability(count('id, empty_sku:product_skus!inner(id)').not('is_active','is',false),status,threshold,'empty_sku.')
      const results = await Promise.all([
        count(), count().eq('is_active', true), count().eq('is_active', false),
        countMatching('out'), countMatching('low'),
      ])
      const failure = results.find(r => r.error)
      if (failure) return errorResponse(failure.error, {tag:'admin-product-counts'})
      const [all,active,inactive,out,low] = results.map(r => r.count)
      return Response.json({all,active,inactive,out,low})
    }
    if (searchParams.get('view') === 'stock' && !searchParams.has('status')) {
      const legacy = searchParams.get('filter')
      if (legacy === 'low' || legacy === 'out') searchParams.set('status',legacy === 'low' ? 'warning' : 'out')
    }
    const [threshold, includeInternalNames] = await Promise.all([
      lowStockThreshold(), canAccessInternalProductNames(supabase, admin),
    ])
    return await productList(searchParams, threshold, includeInternalNames)
  } catch (err) {
    return errorResponse(err, { tag: 'admin-products-get' })
  }
}

export async function PATCH(req) {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })
  if (!await canAccessInternalProductNames(supabase, admin)) return Response.json({ error: '无权管理内部中文名' }, { status: 403 })

  const body = await req.json().catch(() => null)
  if (typeof body?.id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(body.id)
    || typeof body.internal_name !== 'string' || [...body.internal_name.trim()].length > 100) {
    return Response.json({ error: '请填写有效的内部中文名（最多 100 字）' }, { status: 400 })
  }
  const internalName = body.internal_name.trim()
  const { data: product, error: productError } = await supabase.from('products').select('id').eq('id', body.id).maybeSingle()
  if (productError) return errorResponse(productError, { tag: 'admin-product-name-product' })
  if (!product) return Response.json({ error: '找不到这个商品' }, { status: 404 })

  const names = supabase.from('product_internal_names')
  const { error } = internalName
    ? await names.upsert({ product_id: body.id, internal_name: internalName }, { onConflict: 'product_id' })
    : await names.delete().eq('product_id', body.id)
  if (error) return errorResponse(error, { tag: 'admin-product-name-save' })
  await recordAdminAction(admin, 'product.internal_name.update', { targetType: 'product', targetId: body.id })
  return Response.json({ internal_name: internalName })
}

function atomicProductError(error) {
  const text = `${error?.message || ''} ${error?.details || ''}`
  if (error?.code === '23505') {
    if (/slug/i.test(text)) return Response.json({ error: '这个商品网址已经被另一个商品用了，请换一个' }, { status: 409 })
    return Response.json({ error: '商品或 SKU 编码重复，请重试' }, { status: 409 })
  }
  if (text.includes('product_conflict')) return Response.json({ error: '这个商品已在另一个页面或设备上被修改。请刷新后重新编辑，以免覆盖新改动。' }, { status: 409 })
  if (text.includes('product_not_found')) return Response.json({ error: '商品不存在，请刷新后重试' }, { status: 404 })
  if (text.includes('stock_conflict')) return Response.json({ error: '规格或库存已被其他操作修改，请刷新后检查，避免覆盖新订单库存' }, { status: 409 })
  if (text.includes('sku_not_found') || text.includes('sku_conflict')) return Response.json({ error: '规格已变化或不属于此商品，请刷新后检查' }, { status: 409 })
  if (text.includes('sku_duplicate') || text.includes('invalid_')) return Response.json({ error: '规格列表有无效或重复记录，请刷新后重试' }, { status: 400 })
  return errorResponse(error, { tag: 'admin-products-atomic' })
}

export async function POST(req) {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  let shouldRevalidate = false
  try {
    const body = await req.json()
    if (!body || typeof body !== 'object' || Array.isArray(body)) return Response.json({ error: '无效的商品信息' }, { status: 400 })
    const { action, product, skus, deletedSkuIds } = body
    if (!product || typeof product !== 'object' || Array.isArray(product) ||
        (action !== 'create' && (typeof product.id !== 'string' || !product.id))) {
      return Response.json({ error: '无效的商品信息' }, { status: 400 })
    }
    if (action === 'create' || action === 'update') {
      if (!Array.isArray(skus) || skus.length > 2000 ||
          (deletedSkuIds !== undefined && (!Array.isArray(deletedSkuIds) || deletedSkuIds.length > 2000))) {
        return Response.json({ error: '规格列表不完整，请刷新后重试' }, { status: 400 })
      }
      const loadedUpdatedAt = action === 'update' ? product.loaded_updated_at ?? null : null
      if (loadedUpdatedAt !== null &&
          (typeof loadedUpdatedAt !== 'string' || Number.isNaN(Date.parse(loadedUpdatedAt)))) {
        return Response.json({ error: '商品版本信息无效，请刷新后重试' }, { status: 400 })
      }
      // An explicit null/object/string is not a valid specification list. Do this
      // before reading the existing row so a malformed request can never be
      // validated against old data and then saved as an empty array.
      if (Object.hasOwn(product, 'specifications') && !Array.isArray(product.specifications)) {
        return Response.json({
          error: '规格参数 specifications 必须是数组；如需清空请传空数组 []，不能传 null、对象或字符串',
          fields: ['规格参数 specifications'],
        }, { status: 400 })
      }
      const hasSpecifications = Object.hasOwn(product, 'specifications')

      // The editor sends collection/is_active/specifications. Other callers may
      // omit them, so resolve the effective state from the existing row before
      // deciding whether this save is a draft or a publication.
      let existingProduct = null
      const needsExisting = action === 'update' &&
        (product.collection === undefined || product.is_active === undefined || !hasSpecifications ||
          product.collection === FABRIC_COLLECTION || product.attribute_config === undefined)
      if (needsExisting) {
        const { data, error } = await supabase.from('products')
          .select('collection,is_active,specifications,attribute_config')
          .eq('id', product.id)
          .maybeSingle()
        if (error) return errorResponse(error, { tag: 'admin-products-publish-check' })
        existingProduct = data
      }

      const effectiveCollection = Object.hasOwn(product, 'collection')
        ? product.collection
        : existingProduct?.collection
      const requestedActive = product.is_active === undefined
        ? undefined
        : !(product.is_active === false || product.is_active === 'false')
      const effectiveActive = requestedActive === undefined
        ? (existingProduct ? existingProduct.is_active !== false : true)
        : requestedActive
      const effectiveSpecifications = hasSpecifications
        ? product.specifications
        : (existingProduct?.specifications ?? [])
      const isFabric = effectiveCollection === FABRIC_COLLECTION
      let fabricTypes = []
      if (isFabric) {
        try {
          fabricTypes = await readAdminFabricTypes(supabase)
        } catch (error) {
          if (isMissingRelation(error)) {
            return Response.json({ error: '布种管理尚未启用，请先执行数据库迁移后再保存真丝面料商品' }, { status: 503 })
          }
          throw error
        }
      }
      // Recognised legacy Fabric type values are stored in their standard
      // English form; unrecognised values stay untouched so publication can
      // point the merchant at the dropdown.
      const normalizedSpecifications = isFabric
        ? normalizeFabricSpecifications(effectiveSpecifications, fabricTypes)
        : effectiveSpecifications
      const effectiveProduct = {
        ...(existingProduct || {}),
        ...product,
        collection: effectiveCollection,
        is_active: effectiveActive,
        specifications: normalizedSpecifications,
      }
      const fabricDraft = isFabric && !effectiveActive
      const normalizedSkus = (fabricDraft ? normalizeFabricDraftSkus(skus) : skus).map(sku => {
        if (!sku || typeof sku !== 'object' || Array.isArray(sku) || (sku.is_active !== false && !isFabric)) return sku
        return {
          ...sku,
          ...(typeof sku.price_gbp === 'string' && sku.price_gbp.trim() === '' ? { price_gbp: 0 } : {}),
          ...(typeof sku.stock_qty === 'string' && sku.stock_qty.trim() === '' ? { stock_qty: 0 } : {}),
        }
      })

      if (isFabric && effectiveActive) {
        const typeChangeError = fabricTypeChangeError(effectiveProduct, existingProduct, fabricTypes)
        if (typeChangeError) {
          return Response.json({ error: typeChangeError, fields: ['面料品类 Fabric type'] }, { status: 400 })
        }
        const publishErrors = fabricPublishErrors(effectiveProduct, normalizedSkus, fabricTypes)
        if (publishErrors.length) {
          return Response.json({
            error: `面料上架前请补全或修正：${publishErrors.join('、')}`,
            fields: publishErrors,
          }, { status: 400 })
        }
      }

      const ids = new Set()
      for (const sku of normalizedSkus) {
        if (!sku || typeof sku !== 'object' || Array.isArray(sku) ||
            (sku.id != null && (typeof sku.id !== 'string' || !sku.id || ids.has(sku.id)))) {
          return Response.json({ error: '规格列表有无效或重复记录，请刷新后重试' }, { status: 400 })
        }
        if (sku.id) ids.add(sku.id)
        if (sku.id && !Object.hasOwn(sku, 'loaded_stock_qty')) {
          return Response.json({ error: '缺少加载时的库存，请刷新商品页面后再保存' }, { status: 409 })
        }
        const price = Number(sku.price_gbp)
        if (!['number', 'string'].includes(typeof sku.price_gbp) || String(sku.price_gbp).trim() === '' ||
            !Number.isFinite(price) || price < 0 || price > 99999999.99 ||
            (parseStockQuantity(sku.stock_qty, { allowFraction: isFabric }) === null && !(sku.id && sku.stock_qty === null && sku.loaded_stock_qty === null)) ||
            (Object.hasOwn(sku, 'loaded_stock_qty') && sku.loaded_stock_qty !== null && parseStockQuantity(sku.loaded_stock_qty, { allowNegative: true, allowFraction: isFabric }) === null)) {
          if (isFabric) {
            const label = sku.attributes?.Colour || sku.attributes?.Color || sku.attributes?.颜色 || sku.colour || '未命名'
            return Response.json({
              error: `面料 SKU「${label}」的每米价或库存无效。库存须为 0 或按 0.1 米填写。`,
              fields: ['SKU 每米价/库存'],
            }, { status: 400 })
          }
          return Response.json({ error: '规格价格或库存无效；库存请填写 0 或正整数' }, { status: 400 })
        }
      }
      if ((deletedSkuIds || []).some(id => typeof id !== 'string' || !id || ids.has(id))) {
        return Response.json({ error: '待删除规格与保存列表冲突，请刷新后重试' }, { status: 400 })
      }

      const effectiveAttributeConfig = product.attribute_config !== undefined
        ? product.attribute_config
        : existingProduct?.attribute_config
      const attributeErrors = skuAttributeErrors(effectiveAttributeConfig, normalizedSkus, effectiveActive, isFabric)
      if (attributeErrors.length) {
        return Response.json({
          error: attributeErrors[0],
          fields: ['规格选项'],
        }, { status: 400 })
      }

      // 2026-11-06-product-save-atomic.sql 已应用到所有环境；数据库事务是唯一保存路径。
      // 新建时不能把调用方误传的 id 带进去，否则 RPC 会把它当成更新。
      // Send the same effective state that was validated. This matters when an
      // update omits specifications/is_active/collection: the API keeps the old
      // values, and the RPC must receive those values rather than its own
      // defaults. Non-array legacy specifications are left untouched so the RPC
      // preserves them instead of coercing them through admin_json_array().
      const rpcProduct = action === 'create'
        ? {
            ...Object.fromEntries(Object.entries(product).filter(([key]) => key !== 'id')),
            is_active: effectiveActive,
          }
        : {
            ...product,
            is_active: effectiveActive,
            ...(effectiveCollection === undefined ? {} : { collection: effectiveCollection }),
          }
      if (hasSpecifications || !existingProduct || existingProduct.specifications == null ||
          Array.isArray(existingProduct.specifications)) {
        rpcProduct.specifications = Array.isArray(normalizedSpecifications) ? normalizedSpecifications : []
      }
      const saveArgs = {
        p_product: rpcProduct,
        p_skus: normalizedSkus || [],
        p_deleted_sku_ids: [...new Set(deletedSkuIds || [])],
      }
      let saved
      if (action === 'update' && loadedUpdatedAt) {
        saved = await supabase.rpc('admin_save_product_versioned', {
          ...saveArgs, p_loaded_updated_at: loadedUpdatedAt,
        })
        if (saved.error && isMissingRpc(saved.error)) {
          // Deploy order is application first, migration second; keep saving
          // during that window and enforce the check once the migration lands.
          console.warn('admin_save_product_versioned is not applied; saving without version check')
          saved = await supabase.rpc('admin_save_product', saveArgs)
        }
      } else {
        saved = await supabase.rpc('admin_save_product', saveArgs)
      }
      const { data, error } = saved
      if (error) return atomicProductError(error)
      if (action === 'create') {
        if (!data?.id) return errorResponse(new Error('Product save returned no id'), { tag: 'admin-products-atomic' })
        shouldRevalidate = true
        await recordAdminAction(admin, 'product.create', {
          targetType: 'product', targetId: data.id, detail: { name: product.name },
        })
        return Response.json({ id: data.id })
      }
      shouldRevalidate = true
      await recordAdminAction(admin, 'product.update', {
        targetType: 'product', targetId: product.id,
        detail: { name: product.name, skus: skus.length, deletedSkus: (deletedSkuIds || []).length },
      })
      return Response.json({ ok: true, deleted: data?.deleted || 0, deactivated: data?.deactivated || 0 })
    }

    if (action === 'delete') {
      const { data, error } = await supabase.rpc('admin_delete_product', { p_product_id: product.id })
      if (error) return atomicProductError(error)
      if (data?.softDeleted) {
        shouldRevalidate = true
        await recordAdminAction(admin, 'product.delete', {
          targetType: 'product', targetId: product.id,
          detail: { softDeleted: true, orderItems: data.orderItemCount || 0 },
        })
        return Response.json({
          ok: true, softDeleted: true,
          message: `这个商品有 ${data.orderItemCount} 条历史订单记录，已改为下架而不是删除，订单历史保留完整。`,
        })
      }
      shouldRevalidate = true
      await recordAdminAction(admin, 'product.delete', {
        targetType: 'product', targetId: product.id, detail: { softDeleted: false },
      })
      return Response.json({ ok: true })
    }

    return Response.json({ error: 'Unknown action' }, { status: 400 })
  } catch (err) {
    return errorResponse(err, { tag: 'admin-products-post' })
  } finally {
    // 只有真正写入成功才刷新前台缓存；校验失败或 RPC 报错时不应该让缓存白白失效。
    if (shouldRevalidate) {
      try { revalidateCatalog() } catch {}
    }
  }
}
