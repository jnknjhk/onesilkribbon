// /api/admin/products
//   GET                        商品列表（服务端分页、搜索、筛选）
//   GET ?view=stock            库存列表（服务端分页、搜索、筛选）
//   GET ?id=x                  单个商品（完整字段）+ 它的全部 SKU（包括已停用的）
//   POST                       { action: 'create' | 'update' | 'delete', product, skus, deletedSkuIds }
import { supabaseAdmin as supabase } from '@osr/core/lib/supabase'
import { verifyAdmin } from '../auth'
import { errorResponse } from '@osr/core/lib/api-error'
import { cleanSearch, sanitizeSearch, fetchAll, pageRange, readSettings, isMissingRpc, isMissingRelation, isMissingColumnError } from './_helpers'
import { parseStockQuantity } from '../lib/stock-quantity'
import { revalidateCatalog } from '../lib/revalidate'
import { recordAdminAction } from '../lib/audit'
import { canAccessInternalProductNames } from '../lib/internal-product-names'
import { storefrontCopy } from '@/lib/storefront-copy'
import { presentation, supplierSearchTerms } from '../pages/products/product-presentation'
import { filterFabricCatalog, fabricTypeChangeError } from '@/lib/fabric-types'
import { readAdminFabricTypes } from '../lib/fabric-types'
import { FABRIC_COLLECTION, FABRIC_COLOUR_NAMES, fabricPublishErrors, normalizeFabricDraftSkus, normalizeFabricSpecifications, productIsPubliclySellable } from '@/lib/fabric'

const DEFAULT_LOW_STOCK = 3
const MAX_PAGE = 10000
const MAX_SKU_READ = 100000
const MAX_STOCK_SEARCH_PRODUCTS = 500
const MAX_ATTENTION_PRODUCTS = 500
const STOCK_SEARCH_CHUNK = 80
const STOCK_SEARCH_CONCURRENCY = 4
const ATTENTION_CHUNK = 50
const ATTENTION_CONCURRENCY = 4
const RESERVED_PRODUCT_SLUGS = new Set(['new'])
const UUID_PATTERN = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const isUuid = value => typeof value === 'string' && UUID_PATTERN.test(value)

// Prices are stored as numeric(10,2); reject extra decimals instead of letting
// the database round them silently, and reject scientific/hex-like strings.
function validPrice(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0 || value > 99999999.99) return false
    const cents = value * 100
    return Math.abs(cents - Math.round(cents)) < 1e-6
  }
  if (typeof value !== 'string') return false
  const text = value.trim()
  if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(text)) return false
  return Number(text) <= 99999999.99
}

// The admin search box shows English colour names from FABRIC_COLOUR_NAMES,
// while fabric SKUs store the supplier's raw colour value and legacy rows may
// keep the old supplier spelling ("China Red") only in SKU attributes. Expand
// English queries (and "Shade N" codes) bidirectionally to every spelling used
// in the catalogue/storefront for SQL/JS matching.
const SEARCH_ALIASES = [
  ['China Red', 'Classic Red'],
  ['Chazi Yanhong', 'Vivid Blossoms'],
  ['Crêpe', 'Crepe'],
  ['Boutonnière', 'Buttonhole'],
]

function searchAliasVariants(value) {
  const variants = new Set()
  const add = item => {
    const text = String(item || '').trim()
    if (text) variants.add(text)
  }
  add(value)
  const copy = typeof storefrontCopy === 'function' ? storefrontCopy : item => item
  for (const item of [...variants]) add(copy(item))
  for (const [supplier, customer] of SEARCH_ALIASES) {
    for (const item of [...variants]) {
      for (const [from, to] of [[supplier, customer], [customer, supplier]]) {
        const pattern = new RegExp(from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi')
        if (pattern.test(item)) add(item.replace(pattern, to))
      }
    }
  }
  return [...variants]
}

function colourSearchTerms(search) {
  const query = sanitizeSearch(search).toLowerCase()
  if (!query) return []
  const queryVariants = searchAliasVariants(query).map(value => value.toLowerCase())
  const entries = typeof FABRIC_COLOUR_NAMES !== 'undefined' && Array.isArray(FABRIC_COLOUR_NAMES)
    ? FABRIC_COLOUR_NAMES : []
  const terms = new Set()
  const shade = query.match(/^shade\s*(\d+)#?$/)
  if (shade) terms.add(`${shade[1]}#`)
  if (/^\d+#?$/.test(query)) terms.add(query.endsWith('#') ? query : `${query}#`)
  for (const entry of entries) {
    const raw = String(entry?.raw || '').trim()
    const english = String(entry?.english || '').trim()
    if (!raw || !english) continue
    const labels = new Set([...searchAliasVariants(english), ...searchAliasVariants(raw)]
      .map(label => label.toLowerCase()))
    const matched = queryVariants.some(variant =>
      [...labels].some(label => label.includes(variant) || variant.includes(label)))
    if (!matched) continue
    for (const candidate of [raw, english, ...searchAliasVariants(english), ...searchAliasVariants(raw)]) {
      const clean = sanitizeSearch(candidate)
      if (clean) terms.add(clean)
    }
    if (terms.size >= 32) break
  }
  return [...terms]
}

function expandedSearchTerms(search) {
  const base = sanitizeSearch(search)
  if (!base) return []
  const terms = new Set([base])
  if (typeof supplierSearchTerms === 'function') {
    for (const term of supplierSearchTerms(base) || []) {
      const clean = sanitizeSearch(term)
      if (clean) terms.add(clean)
    }
  }
  for (const term of colourSearchTerms(base)) {
    const clean = sanitizeSearch(term)
    if (clean) terms.add(clean)
  }
  for (const variant of searchAliasVariants(base)) {
    const clean = sanitizeSearch(variant)
    if (clean) terms.add(clean)
  }
  return [...terms]
}

const SEARCH_ID_CHUNK = 100

// Paginated ID fetch that stops when a page adds no new rows (protects against
// a misbehaving/limited response repeating the same page forever).
async function fetchAllUniqueRows(makeQuery, keyOf) {
  const out = []
  const seen = new Set()
  let from = 0
  for (let page = 0; page < 500; page++) {
    const { data, error } = await makeQuery().range(from, from + 999)
    if (error) return { data: out, error }
    if (!Array.isArray(data)) return { data: out, error: new Error('Invalid paginated response') }
    if (data.length === 0) return { data: out, error: null }
    let added = 0
    for (const row of data) {
      const key = keyOf(row)
      if (key === null || key === undefined || seen.has(key)) continue
      seen.add(key)
      out.push(row)
      added++
    }
    if (added === 0) return { data: out, error: null }
    from += data.length
  }
  return { data: out, error: new Error('Pagination safety limit reached; result is incomplete') }
}

function searchOrFilters(columns, terms) {
  const filters = []
  const seen = new Set()
  for (const term of terms) {
    const pattern = `%${cleanSearch(term)}%`
    if (pattern === '%%') continue
    for (const column of columns) {
      const filter = `${column}.ilike.${pattern}`
      if (seen.has(filter)) continue
      seen.add(filter)
      filters.push(filter)
    }
  }
  return filters
}

async function fetchProductIdMatches(terms, useSearchColumns) {
  const columns = useSearchColumns ? ['name', 'slug', 'search_text'] : ['name', 'slug']
  const filters = searchOrFilters(columns, terms)
  if (!filters.length) return { data: [], error: null }
  return fetchAllUniqueRows(() => supabase.from('products').select('id')
    .or(filters.join(','))
    .order('id'), row => row?.id)
}

async function fetchSkuProductIdMatches(terms, useSearchColumns) {
  const columns = useSearchColumns ? ['sku_code', 'colour_search', 'search_text'] : ['sku_code', 'colour']
  const filters = searchOrFilters(columns, terms)
  if (!filters.length) return { data: [], error: null }
  return fetchAllUniqueRows(() => supabase.from('product_skus').select('product_id,id')
    .or(filters.join(','))
    .order('id'), row => row?.id ?? row?.sku_code ?? JSON.stringify(row))
}

async function fetchAliasProductIdMatches(terms) {
  const filters = searchOrFilters(['internal_name'], terms)
  if (!filters.length) return { data: [], error: null }
  return fetchAllUniqueRows(() => supabase.from('product_internal_names').select('product_id')
    .or(filters.join(','))
    .order('product_id'), row => row?.product_id)
}

// PostgREST cannot reference embedded relation columns inside a parent .or()
// filter tree, so search runs as base-table queries on products, product_skus
// and product_internal_names and unions the resulting product ids. The
// migration-55 generated columns are used when present; before that migration
// the queries fall back to the base name/slug/sku_code/colour columns.
async function findSearchProductIds(rawSearch, includeInternalNames, { limit = 0 } = {}) {
  const terms = expandedSearchTerms(rawSearch)
  if (!terms.length) return { ids: new Set(), overflow: false }

  let productsRes = await fetchProductIdMatches(terms, true)
  if (productsRes.error && isMissingColumnError(productsRes.error)) {
    productsRes = await fetchProductIdMatches(terms, false)
  }
  if (productsRes.error) throw productsRes.error
  const productIds = productsRes.data.map(row => row?.id).filter(Boolean)
  if (limit > 0 && productIds.length > limit) return { ids: null, overflow: true }
  const ids = new Set(productIds)

  let skusRes = await fetchSkuProductIdMatches(terms, true)
  if (skusRes.error && isMissingColumnError(skusRes.error)) {
    skusRes = await fetchSkuProductIdMatches(terms, false)
  }
  if (skusRes.error) throw skusRes.error
  for (const row of skusRes.data) if (row?.product_id) ids.add(row.product_id)
  if (limit > 0 && ids.size > limit) return { ids: null, overflow: true }

  if (includeInternalNames) {
    const aliasRes = await fetchAliasProductIdMatches(terms)
    if (aliasRes.error) {
      if (!isMissingRelation(aliasRes.error)) throw aliasRes.error
    } else {
      for (const row of aliasRes.data) if (row?.product_id) ids.add(row.product_id)
    }
    if (limit > 0 && ids.size > limit) return { ids: null, overflow: true }
  }
  return { ids, overflow: false }
}

function compareProductText(a, b) {
  const left = String(a ?? '')
  const right = String(b ?? '')
  return left < right ? -1 : left > right ? 1 : 0
}

function sortProductRows(rows, sort) {
  const list = [...rows]
  const byId = (a, b) => compareProductText(a.id, b.id)
  if (sort === 'name') {
    list.sort((a, b) => compareProductText(a.name, b.name) || byId(a, b))
    return list
  }
  if (sort === 'position') {
    const order = value => {
      if (value === null || value === undefined || value === '') return null
      const number = Number(value)
      return Number.isFinite(number) ? number : null
    }
    list.sort((a, b) => {
      const left = order(a.sort_order)
      const right = order(b.sort_order)
      if (left === null && right !== null) return 1
      if (left !== null && right === null) return -1
      if (left !== null && right !== null && left !== right) return left - right
      return byId(a, b)
    })
    return list
  }
  const time = value => {
    const parsed = Date.parse(value)
    return Number.isFinite(parsed) ? parsed : 0
  }
  const direction = sort === 'old' ? 1 : -1
  list.sort((a, b) => {
    const diff = time(a.created_at) - time(b.created_at)
    if (diff !== 0) return diff * direction
    return -compareProductText(a.id, b.id)
  })
  return list
}

function productSelectFields(selectedFields, includeInternalNames, stockFilter, { skipStockFilter = false } = {}) {
  const extras = stockFilter && !skipStockFilter ? ', empty_sku:product_skus!inner()' : ''
  const internal = includeInternalNames ? ', internal:product_internal_names(internal_name)' : ''
  return selectedFields + extras + internal
}

function applyProductBaseFilters(query, { collection, productId, status }) {
  if (collection) query = query.eq('collection', collection)
  if (productId) query = query.eq('id', productId)
  if (status === 'active') query = query.eq('is_active', true)
  if (status === 'inactive') query = query.eq('is_active', false)
  return query
}

function applyProductFilters(query, { collection, productId, status, threshold, stockFilter, skipStockFilter = false }) {
  query = applyProductBaseFilters(query, { collection, productId, status })
  if (stockFilter && !skipStockFilter) {
    query = availability(query.not('is_active', 'is', false), status, threshold, 'empty_sku.', collection)
  }
  return query
}

async function fetchProductsByIds(ids, selectedFields, filters, {
  includeInternalNames = false, skipStockFilter = false, limit = 0,
} = {}) {
  const list = [...(ids || [])]
  const rows = []
  if (!list.length) return { data: rows, error: null }
  const fields = productSelectFields(selectedFields, includeInternalNames, filters.stockFilter, { skipStockFilter })
  for (let start = 0; start < list.length; start += SEARCH_ID_CHUNK) {
    const chunk = list.slice(start, start + SEARCH_ID_CHUNK)
    let query = supabase.from('products').select(fields).in('id', chunk)
    query = applyProductFilters(query, { ...filters, skipStockFilter })
    const { data, error } = await query
    if (error) return { data: rows, error }
    if (!Array.isArray(data)) return { data: rows, error: new Error('Invalid products response') }
    rows.push(...data)
    if (limit > 0 && rows.length >= limit) break
  }
  return { data: rows, error: null }
}

function skuReadLimitError() {
  const error = new Error('SKU result exceeds the 100000 row limit; narrow the search or open a single product')
  error.code = 'sku_result_too_large'
  error.status = 422
  return error
}

function productApiError(error, options) {
  if (error?.code === 'sku_result_too_large') {
    return Response.json({
      code: 'sku_result_too_large',
      error: '商品规格数量超过 10 万行上限，请缩小搜索范围或直接打开单个商品',
    }, { status: 422 })
  }
  return errorResponse(error, options)
}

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
  let exceededLimit = true
  while (rows.length < MAX_SKU_READ) {
    const {data, count, error} = await makeQuery().order('id').range(rows.length, rows.length + 999)
    if (error) return {error}
    expected ??= count
    if (count != null && count > MAX_SKU_READ) return {error: skuReadLimitError()}
    if (!Array.isArray(data) || count == null || expected !== count) { exceededLimit = false; break }
    rows.push(...data)
    if (rows.length === count) return {data:rows}
    if (!data.length || rows.length > count) { exceededLimit = false; break }
  }
  return {error: exceededLimit ? skuReadLimitError() : new Error('Incomplete SKU read')}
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
  const rawSearch = sanitizeSearch(searchParams.get('q'))
  const collection = searchParams.get('collection') || ''
  const productId = searchParams.get('productId') || ''
  const status = searchParams.get('status') || ''
  const stockFilter = ['low','out','warning'].includes(status)
  const sort = searchParams.get('sort')
  const filters = { collection, productId, status, threshold, stockFilter }

  const fields = 'id, name, slug, collection, images, is_active, is_featured, created_at, sort_order, specifications, attribute_config'
  function filteredProducts(selectedFields, options, { skipStockFilter = false } = {}) {
    const selected = productSelectFields(selectedFields, includeInternalNames, stockFilter, { skipStockFilter })
    let query = supabase.from('products').select(selected, options)
    query = applyProductFilters(query, { ...filters, skipStockFilter })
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
      if (rawSearch) {
        let candidates
        try {
          const { ids } = await findSearchProductIds(rawSearch, includeInternalNames)
          candidates = await fetchProductsByIds(ids, 'id, name, created_at, sort_order, specifications', filters, { includeInternalNames: false })
        } catch (error) {
          return errorResponse(error, { tag: 'admin-fabric-candidates' })
        }
        if (candidates.error) return errorResponse(candidates.error, { tag: 'admin-fabric-candidates' })
        catalog = filterFabricCatalog(sortProductRows(candidates.data, sort), fabricTypes, searchParams.get('fabricType'))
      } else {
        const candidates = await fetchAll(() => filteredProducts('id, specifications'))
        if (candidates.error) return errorResponse(candidates.error, { tag: 'admin-fabric-candidates' })
        catalog = filterFabricCatalog(candidates.data, fabricTypes, searchParams.get('fabricType'))
      }
    }
  }

  if (searchParams.get('view') === 'stock') {
    return stockList(searchParams, threshold, includeInternalNames, catalog)
  }
  // Filter before pagination only in the health view.
  if (status === 'attention') {
    let candidates
    if (rawSearch) {
      try {
        const { ids } = await findSearchProductIds(rawSearch, includeInternalNames)
        candidates = await fetchProductsByIds(ids, fields, filters, {
          includeInternalNames, limit: MAX_ATTENTION_PRODUCTS + 1,
        })
      } catch (error) {
        return errorResponse(error, { tag: 'admin-attention-candidates' })
      }
    } else {
      candidates = await filteredProducts(fields).range(0, MAX_ATTENTION_PRODUCTS)
    }
    if (candidates.error) throw candidates.error
    if (!Array.isArray(candidates.data)) throw new Error('Invalid products response')
    if (candidates.data.length > MAX_ATTENTION_PRODUCTS) {
      return Response.json({
        error: `待完善商品超过 ${MAX_ATTENTION_PRODUCTS} 个，请先按商品系列筛选后再查看`,
      }, { status: 400 })
    }
    const candidateRows = rawSearch ? sortProductRows(candidates.data, sort) : candidates.data
    const selected = catalog && new Map(catalog.matched.map(row=>[row.id,row.fabric]))
    const rows = selected ? candidateRows.filter(p=>selected.has(p.id)) : candidateRows
    const groups = []
    for (let start=0; start<rows.length; start+=ATTENTION_CHUNK) {
      groups.push(rows.slice(start,start+ATTENTION_CHUNK))
    }
    const matches = []
    for (let start=0; start<groups.length; start+=ATTENTION_CONCURRENCY) {
      const batch = groups.slice(start,start+ATTENTION_CONCURRENCY)
      const skuMaps = await Promise.all(batch.map(group => skuGroups(group.map(p=>p.id))))
      batch.forEach((group, index) => {
        const byId = skuMaps[index]
        for (const {internal, empty_sku:_empty, alias_match:_match, ...product} of group) {
          if (includeInternalNames) product.internal_name = internal?.internal_name ?? null
          if (selected) product.fabric = selected.get(product.id)
          const result = summarizeProduct(product,byId[product.id],threshold,fabricTypes || [])
          if (result.issues.length) matches.push(result)
        }
      })
    }
    const totalPages = Math.max(1,Math.ceil(matches.length/pageSize))
    const current = Math.min(page,totalPages)
    return Response.json({ products: matches.slice((current-1)*pageSize,current*pageSize),
      total:matches.length, page:current, pageSize, totalPages, fabricCatalog:catalog?.fabricCatalog, lowStockThreshold:threshold })
  }
  let stockIds = null
  if (needsSplitStockFilter(filters)) {
    const { ids: matchingIds, error: stockError } = await stockFilteredProductIds(filters)
    if (stockError) return errorResponse(stockError, { tag: 'admin-products-list' })
    stockIds = matchingIds
  }
  const currentPage = catalog ? Math.min(page, Math.max(1, Math.ceil(catalog.matched.length / pageSize))) : page
  const fabricRows = catalog?.matched.slice((currentPage - 1) * pageSize, currentPage * pageSize)
  let pageResult = { data: [] }
  let searchTotal = null
  if (!catalog && rawSearch) {
    try {
      const { ids } = await findSearchProductIds(rawSearch, includeInternalNames)
      const matchingIds = stockIds ? new Set([...ids].filter(id => stockIds.has(id))) : ids
      if (matchingIds.size) {
        const all = await fetchProductsByIds(matchingIds, fields, filters, {
          includeInternalNames, skipStockFilter: Boolean(stockIds),
        })
        if (all.error) return errorResponse(all.error, { tag: 'admin-products-list' })
        const sorted = sortProductRows(all.data, sort)
        searchTotal = sorted.length
        pageResult = { data: sorted.slice(from, to + 1) }
      } else {
        searchTotal = 0
        pageResult = { data: [] }
      }
    } catch (error) {
      return errorResponse(error, { tag: 'admin-products-list' })
    }
  } else if (!fabricRows) {
    if (stockIds) {
      if (!stockIds.size) {
        pageResult = { data: [], count: 0 }
      } else {
        const all = await fetchProductsByIds(stockIds, fields, filters, {
          includeInternalNames, skipStockFilter: true,
        })
        if (all.error) return errorResponse(all.error, { tag: 'admin-products-list' })
        const sorted = sortProductRows(all.data, sort)
        pageResult = { data: sorted.slice(from, to + 1), count: sorted.length }
      }
    } else {
      pageResult = await filteredProducts(fields, { count: 'exact' }).range(from, to)
    }
  } else if (fabricRows.length) {
    pageResult = await filteredProducts(fields).in('id', fabricRows.map(row => row.id))
  }
  const { data, error, count } = pageResult
  if (error) return errorResponse(error, { tag: 'admin-products-list' })

  let rows = data || []
  if (catalog && fabricRows?.length) {
    const byId = new Map(rows.map(row => [row.id, row]))
    rows = fabricRows.map(row => byId.get(row.id)).filter(Boolean)
  }
  const ids = rows.map(p => p.id)
  const byProduct = await skuGroups(ids)
  const fabricByProduct = new Map(fabricRows?.map(({ id, fabric }) => [id, fabric]))
  let rowFabricTypes = fabricTypes
  if (!rowFabricTypes && rows.some(p => p.collection === FABRIC_COLLECTION)) {
    try {
      rowFabricTypes = await readAdminFabricTypes(supabase)
    } catch (error) {
      if (!isMissingRelation(error)) return errorResponse(error, { tag: 'admin-fabric-types-read' })
    }
  }
  const total = catalog?.matched.length ?? (searchTotal !== null ? searchTotal : count ?? 0)
  return Response.json({
    products: rows.map(({ internal, empty_sku: _empty, alias_match: _match, ...product }) => {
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
// Fabric is sold in whole-metre cuts, so < 1 m is already sold out on the
// storefront; keep low/out filters collection-aware for explicit fabric lists.
function availability(query, status, threshold, prefix = '', collection = '') {
  const qty = prefix + 'stock_qty'
  const fabric = collection === FABRIC_COLLECTION
  query = query.not(prefix + 'is_active', 'is', false).gt(prefix + 'price_gbp', 0)
  if (status === 'low') {
    return fabric ? query.gte(qty, 1).lte(qty, threshold) : query.gt(qty, 0).lte(qty, threshold)
  }
  const options = prefix ? { referencedTable: prefix.slice(0,-1) } : undefined
  if (fabric && (status === 'out' || (status === 'warning' && threshold < 1))) {
    return query.or('stock_qty.is.null,stock_qty.lt.1', options)
  }
  const limit = status === 'out' ? 0 : threshold
  return query.or('stock_qty.is.null,stock_qty.lte.' + limit, options)
}

// Global product stock filters cannot express a cross-relation collection
// condition inside one PostgREST .or(), so fabric (< 1 m = out) and non-fabric
// thresholds run as two collection-scoped queries and their product ids are
// unioned in memory. Warning stays a single threshold query when threshold >= 1
// (since <= threshold already covers < 1 m fabric rows), and splits only when
// threshold < 1 so sold-out 0.1–0.9 m fabric SKUs are still included.
function needsSplitStockFilter(filters) {
  return Boolean(filters.stockFilter) && !filters.skipStockFilter && !filters.collection &&
    (filters.status === 'low' || filters.status === 'out' || (filters.status === 'warning' && filters.threshold < 1))
}

async function stockFilteredProductIds(filters) {
  const branch = (collection, scopeCollection) => fetchAllUniqueRows(() => {
    let query = applyProductBaseFilters(
      supabase.from('products').select('id, empty_sku:product_skus!inner(id)'),
      filters
    )
    query = scopeCollection(query)
    query = availability(query.not('is_active', 'is', false), filters.status, filters.threshold, 'empty_sku.', collection)
    return query.order('id')
  }, row => row?.id)
  const [fabric, other] = await Promise.all([
    branch(FABRIC_COLLECTION, query => query.eq('collection', FABRIC_COLLECTION)),
    branch('', query => query.neq('collection', FABRIC_COLLECTION)),
  ])
  if (fabric.error) return { ids: null, error: fabric.error }
  if (other.error) return { ids: null, error: other.error }
  return { ids: new Set([...fabric.data, ...other.data].map(row => row?.id).filter(Boolean)), error: null }
}

// SKU-level inventory filter on product_skus (joined to products) that knows
// which rows belong to the fabric collection. PostgREST does not allow an
// embedded column (products.collection) inside a top-level .or() on
// product_skus, so without an explicit collection filter the fabric (< 1 m)
// and non-fabric (<= 0) branches run as two separate collection-scoped queries
// and the results are merged in memory.
function compareStockRows(a, b, byQuantity) {
  if (byQuantity) {
    const qty = row => row.stock_qty === null || row.stock_qty === undefined || row.stock_qty === ''
      ? -Infinity : Number(row.stock_qty)
    const av = qty(a)
    const bv = qty(b)
    if (av !== bv) return av < bv ? -1 : 1
  }
  return String(a.sku_code ?? '').localeCompare(String(b.sku_code ?? '')) || String(a.id).localeCompare(String(b.id))
}

// Keep normal inventory pages server-paginated. For a filtered fabric category or
// name search, reuse the product matches and avoid a long URL or a 100-row cutoff.
async function stockList(params, threshold, includeInternalNames, catalog) {
  const { page, pageSize, from, to } = pageRange(params)
  const status = params.get('status')
  const collection = params.get('collection')
  const productId = params.get('productId')
  const rawSearch = sanitizeSearch(params.get('q'))
  const q = rawSearch.toLowerCase()
  const byQuantity = params.get('sort') === 'qty'
  const colourTerms = q ? colourSearchTerms(rawSearch).map(term => sanitizeSearch(term).toLowerCase()).filter(Boolean) : []
  const searchTerms = q ? expandedSearchTerms(rawSearch).map(term => term.toLowerCase()).filter(Boolean) : []
  const internal = includeInternalNames ? ',internal:product_internal_names(internal_name)' : ''
  const stockFilter = ['out','low','warning'].includes(status)

  function selectSkus(searchColumns) {
    return 'id,product_id,colour,colour_hex,attributes,stock_qty,price_gbp,is_active,sku_code,' +
      (searchColumns ? 'colour_search,search_text,' : '') +
      'products!inner(name,slug,is_active,collection' + (searchColumns ? ',search_text' : '') + internal + ')'
  }

  function baseQuery({ searchColumns = true } = {}) {
    let rows = supabase.from('product_skus').select(selectSkus(searchColumns), { count: 'exact' })
    if (productId) rows = rows.eq('product_id', productId)
    if (collection) rows = rows.eq('products.collection', collection)
    if (status === 'active' || status === 'inactive') rows = rows.eq('products.is_active', status === 'active')
    return rows
  }

  // Returns the PostgREST query builders for availability. All predicates are
  // on product_skus base columns; collection filtering uses the embedded
  // products.collection filter parameter outside any .or() tree.
  function availabilityQueries(makeBase) {
    if (!stockFilter) return [makeBase()]
    const common = builder => builder.not('products.is_active', 'is', false)
      .not('is_active', 'is', false).gt('price_gbp', 0)
    if (status === 'warning') {
      if (threshold >= 1) return [common(makeBase()).or('stock_qty.is.null,stock_qty.lte.' + threshold)]
      if (collection === FABRIC_COLLECTION) return [common(makeBase()).or('stock_qty.is.null,stock_qty.lt.1')]
      if (collection) return [common(makeBase()).or('stock_qty.is.null,stock_qty.lte.' + threshold)]
      return [
        common(makeBase()).eq('products.collection', FABRIC_COLLECTION).or('stock_qty.is.null,stock_qty.lt.1'),
        common(makeBase()).neq('products.collection', FABRIC_COLLECTION).or('stock_qty.is.null,stock_qty.lte.' + threshold),
      ]
    }
    if (collection === FABRIC_COLLECTION) {
      const query = common(makeBase())
      if (status === 'low') return [query.gte('stock_qty', 1).lte('stock_qty', threshold)]
      return [query.or('stock_qty.is.null,stock_qty.lt.1')]
    }
    if (collection) {
      const query = common(makeBase())
      if (status === 'low') return [query.gt('stock_qty', 0).lte('stock_qty', threshold)]
      return [query.or('stock_qty.is.null,stock_qty.lte.0')]
    }
    const fabricQuery = common(makeBase()).eq('products.collection', FABRIC_COLLECTION)
    const otherQuery = common(makeBase()).neq('products.collection', FABRIC_COLLECTION)
    if (status === 'low') {
      return [
        fabricQuery.gte('stock_qty', 1).lte('stock_qty', threshold),
        otherQuery.gt('stock_qty', 0).lte('stock_qty', threshold),
      ]
    }
    return [
      fabricQuery.or('stock_qty.is.null,stock_qty.lt.1'),
      otherQuery.or('stock_qty.is.null,stock_qty.lte.0'),
    ]
  }

  async function scanAvailability({ ids = null, searchColumns = true } = {}) {
    const branchCount = availabilityQueries(() => baseQuery({ searchColumns })).length
    const settled = await Promise.all(Array.from({ length: branchCount }, (_, index) =>
      productSkus(() => {
        const query = availabilityQueries(() => baseQuery({ searchColumns }))[index]
        return ids ? query.in('product_id', ids) : query
      })))
    const rows = []
    for (const result of settled) {
      if (result.error) return { data: [], error: result.error }
      rows.push(...result.data)
    }
    return { data: rows, error: null }
  }

  async function scanProductChunks(productIds, { searchColumns = true } = {}) {
    const ids = [...productIds]
    const chunks = []
    for (let i = 0; i < ids.length; i += STOCK_SEARCH_CHUNK) chunks.push(ids.slice(i, i + STOCK_SEARCH_CHUNK))
    const collected = []
    for (let i = 0; i < chunks.length; i += STOCK_SEARCH_CONCURRENCY) {
      const settled = await Promise.all(chunks.slice(i, i + STOCK_SEARCH_CONCURRENCY)
        .map(chunkIds => scanAvailability({ ids: chunkIds, searchColumns })))
      for (const chunk of settled) {
        if (chunk.error) return { data: [], error: chunk.error }
        collected.push(...chunk.data)
      }
    }
    return { data: collected, error: null }
  }

  let skus, total
  if (q.length === 1) {
    return Response.json({
      skus: [], total: 0, page, pageSize, totalPages: 1,
      lowStockThreshold: threshold, fabricCatalog: catalog?.fabricCatalog ?? null,
      hint: '请输入至少 2 个字符进行搜索',
    })
  }
  if (q || catalog?.fabricCatalog?.type) {
    let matches
    if (catalog) {
      matches = { data: catalog.matched, error: null }
    } else {
      const searchResult = await findSearchProductIds(rawSearch, includeInternalNames, { limit: MAX_STOCK_SEARCH_PRODUCTS })
      if (searchResult.overflow) {
        return Response.json({
          error: `匹配的商品超过 ${MAX_STOCK_SEARCH_PRODUCTS} 个，请缩小搜索范围或选择商品系列后再搜索`,
        }, { status: 400 })
      }
      const matched = await fetchProductsByIds(searchResult.ids, 'id', {
        collection, productId, status, threshold, stockFilter,
      }, { includeInternalNames: false, skipStockFilter: true })
      matches = matched
    }
    if (matches.error) throw matches.error
    if (!Array.isArray(matches.data)) throw new Error('Invalid products response')
    if (matches.data.length > MAX_STOCK_SEARCH_PRODUCTS) {
      return Response.json({
        error: `匹配的商品超过 ${MAX_STOCK_SEARCH_PRODUCTS} 个，请缩小搜索范围或选择商品系列后再搜索`,
      }, { status: 400 })
    }
    const ids = matches.data.map(p => p.id).filter(Boolean)
    let scanned = await scanProductChunks(ids, { searchColumns: true })
    if (scanned.error && isMissingColumnError(scanned.error)) {
      scanned = await scanProductChunks(ids, { searchColumns: false })
    }
    if (scanned.error) throw scanned.error
    const results = []
    for (const row of scanned.data) {
      const product = row.products || {}
      const values = [product.name,storefrontCopy(product.name),product.slug,product.internal?.internal_name,
        row.colour,row.colour_search,row.search_text,row.sku_code,product.search_text]
      if (row.attributes && typeof row.attributes === 'object' && !Array.isArray(row.attributes)) {
        for (const [name, value] of Object.entries(row.attributes)) {
          if (/^(colou?r|颜色)$/i.test(name)) values.push(value)
        }
      }
      const lowerValues = values
        .filter(value => value !== null && value !== undefined && typeof value !== 'object')
        .map(value => String(value).toLowerCase())
      const colourText = String(row.colour_search || row.colour || '').toLowerCase()
      const colourMatch = colourTerms.some(term => colourText.includes(term))
      const textMatch = searchTerms.some(term => lowerValues.some(value => value.includes(term)))
      if (!q || colourMatch || textMatch) results.push(row)
    }
    results.sort((a,b) => compareStockRows(a,b,byQuantity))
    total = results.length
    skus = results.slice(from,to + 1)
  } else if (byQuantity || (stockFilter && ['low','out'].includes(status) && !collection)) {
    // Scan on immutable id order, then sort in memory so multi-page scans cannot
    // duplicate or skip rows when stock changes between requests. The split
    // fabric/non-fabric availability branches are merged here too.
    let result = await scanAvailability({ searchColumns: true })
    if (result.error && isMissingColumnError(result.error)) {
      result = await scanAvailability({ searchColumns: false })
    }
    if (result.error) throw result.error
    const results = [...result.data].sort((a,b) => compareStockRows(a,b,byQuantity))
    total = results.length
    skus = results.slice(from,to + 1)
  } else {
    const runPage = async searchColumns => availabilityQueries(() => baseQuery({ searchColumns }))[0]
      .order('sku_code').range(from, to)
    let result = await runPage(true)
    if (result.error && isMissingColumnError(result.error)) result = await runPage(false)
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
    const requestedPage = parseInt(searchParams.get('page'), 10)
    if (Number.isFinite(requestedPage) && requestedPage > MAX_PAGE) {
      return Response.json({ error: `页码不能超过 ${MAX_PAGE}` }, { status: 400 })
    }
    const id = searchParams.get('id')
    if (id) {
      if (!isUuid(id)) return Response.json({ error: '无效的商品编号' }, { status: 400 })
      const [{ data: product, error }, { data: skus, error: skuError }, includeInternalNames] = await Promise.all([
        supabase.from('products').select('*').eq('id', id).maybeSingle(),
        productSkus(() => supabase.from('product_skus').select('*',{count:'exact'}).eq('product_id', id).order('created_at')),
        canAccessInternalProductNames(supabase, admin),
      ])
      if (error || skuError) return productApiError(error || skuError, { tag: 'admin-products-get-one' })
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
      const joinColumns = 'id, empty_sku:product_skus!inner(id)'
      // Fabric sold by the metre is out below 1 m and low from 1 m up to the
      // threshold; non-fabric uses > 0 / <= 0. PostgREST cannot mix the
      // embedded collection predicate into one .or(), so low/out counts run one
      // query per collection and sum the exact headers.
      const countMatching = status => {
        if (status === 'low' || status === 'out') {
          const branch = (collection, scopeCollection) => availability(
            scopeCollection(count(joinColumns).not('is_active','is',false)),
            status, threshold, 'empty_sku.', collection
          )
          return [
            branch(FABRIC_COLLECTION, query => query.eq('collection', FABRIC_COLLECTION)),
            branch('', query => query.neq('collection', FABRIC_COLLECTION)),
          ]
        }
        return [availability(count(joinColumns).not('is_active','is',false), status, threshold, 'empty_sku.')]
      }
      const [allResult, activeResult, inactiveResult, outResults, lowResults] = await Promise.all([
        count(), count().eq('is_active', true), count().eq('is_active', false),
        Promise.all(countMatching('out')), Promise.all(countMatching('low')),
      ])
      const results = [allResult, activeResult, inactiveResult, ...outResults, ...lowResults]
      const failure = results.find(r => r.error)
      if (failure) return errorResponse(failure.error, {tag:'admin-product-counts'})
      const sum = list => list.reduce((total, result) => total + (Number.isInteger(result.count) ? result.count : 0), 0)
      const { count: all } = allResult
      const { count: active } = activeResult
      const { count: inactive } = inactiveResult
      return Response.json({ all, active, inactive, out: sum(outResults), low: sum(lowResults) })
    }
    if (searchParams.get('view') === 'stock' && !searchParams.has('status')) {
      const legacy = searchParams.get('filter')
      if (legacy === 'low' || legacy === 'out') searchParams.set('status',legacy === 'low' ? 'warning' : 'out')
    }
    const productId = searchParams.get('productId')
    if (productId && !isUuid(productId)) return Response.json({ error: '无效的商品编号' }, { status: 400 })
    const [threshold, includeInternalNames] = await Promise.all([
      lowStockThreshold(), canAccessInternalProductNames(supabase, admin),
    ])
    return await productList(searchParams, threshold, includeInternalNames)
  } catch (err) {
    return productApiError(err, { tag: 'admin-products-get' })
  }
}

export async function PATCH(req) {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })
  if (!await canAccessInternalProductNames(supabase, admin)) return Response.json({ error: '无权管理内部中文名' }, { status: 403 })

  const body = await req.json().catch(() => null)
  if (!isUuid(body?.id)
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
  if (text.includes('request_conflict')) return Response.json({ error: '保存请求编号与商品不匹配，请刷新页面后重试' }, { status: 409 })
  if (text.includes('product_not_found')) return Response.json({ error: '商品不存在，请刷新后重试' }, { status: 404 })
  if (text.includes('stock_conflict')) return Response.json({ error: '规格或库存已被其他操作修改，请刷新后检查，避免覆盖新订单库存' }, { status: 409 })
  if (text.includes('sku_not_found') || text.includes('sku_conflict')) return Response.json({ error: '规格已变化或不属于此商品，请刷新后检查' }, { status: 409 })
  if (text.includes('invalid_stock')) return Response.json({ error: '库存无效：库存不能为负数，最多保留一位小数（仅真丝面料可按 0.1 米填写）' }, { status: 400 })
  if (text.includes('invalid_price')) return Response.json({ error: '价格无效：价格须为非负数、不超过 99999999.99，且最多两位小数' }, { status: 400 })
  if (text.includes('invalid_duplicate_from')) return Response.json({ error: '复制来源商品编号无效，请从商品列表重新复制' }, { status: 400 })
  if (text.includes('invalid_slug')) return Response.json({ error: '商品网址只能使用小写字母、数字和连字符，不能使用保留词' }, { status: 400 })
  if (text.includes('invalid_collection')) return Response.json({ error: '商品系列只能使用小写字母、数字和连字符' }, { status: 400 })
  if (text.includes('invalid_images')) return Response.json({ error: '商品图片 images 必须是图片地址字符串数组' }, { status: 400 })
  if (text.includes('invalid_attribute_config')) return Response.json({ error: '规格选项 attribute_config 必须是数组' }, { status: 400 })
  if (text.includes('invalid_attributes')) return Response.json({ error: '规格选项属性 attributes 必须是对象' }, { status: 400 })
  if (text.includes('sku_duplicate') || text.includes('invalid_')) return Response.json({ error: '规格列表有无效或重复记录，请刷新后重试' }, { status: 400 })
  return errorResponse(error, { tag: 'admin-products-atomic' })
}

export async function POST(req) {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  let shouldRevalidate = false
  try {
    const body = await req.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body)) return Response.json({ error: '无效的商品信息' }, { status: 400 })
    const { action, product, skus, deletedSkuIds } = body
    if (!product || typeof product !== 'object' || Array.isArray(product) ||
        (action !== 'create' && !isUuid(product.id))) {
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
      let requestId = null
      if (Object.hasOwn(body, 'request_id') && body.request_id !== undefined && body.request_id !== null) {
        if (!isUuid(body.request_id)) {
          return Response.json({
            error: '保存请求编号无效，请刷新商品页面后重试',
            fields: ['保存请求编号 request_id'],
          }, { status: 400 })
        }
        requestId = body.request_id.toLowerCase()
      }
      let duplicateFrom = null
      if (Object.hasOwn(product, 'duplicate_from') && product.duplicate_from !== undefined && product.duplicate_from !== null) {
        if (!isUuid(product.duplicate_from)) {
          return Response.json({
            error: '复制来源商品编号无效，请从商品列表重新复制',
            fields: ['复制来源商品 duplicate_from'],
          }, { status: 400 })
        }
        duplicateFrom = product.duplicate_from.toLowerCase()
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
      if (Object.hasOwn(product, 'images') &&
          (!Array.isArray(product.images) || product.images.some(image => typeof image !== 'string'))) {
        return Response.json({
          error: '商品图片 images 必须是图片地址数组；如需清空请传空数组 []，不能传 null、对象或其他类型',
          fields: ['商品图片 images'],
        }, { status: 400 })
      }
      if (Object.hasOwn(product, 'attribute_config') && !Array.isArray(product.attribute_config)) {
        return Response.json({
          error: '规格选项 attribute_config 必须是数组；如需清空请传空数组 []，不能传 null、对象或字符串',
          fields: ['规格选项 attribute_config'],
        }, { status: 400 })
      }
      if (action === 'create' || Object.hasOwn(product, 'name')) {
        if (typeof product.name !== 'string' || !product.name.trim() || [...product.name.trim()].length > 200) {
          return Response.json({
            error: '商品名称必须是 1–200 个字符的文本',
            fields: ['商品名称 name'],
          }, { status: 400 })
        }
      }
      let normalizedSlug
      if (action === 'create' || Object.hasOwn(product, 'slug')) {
        const slug = typeof product.slug === 'string' ? product.slug.trim() : ''
        if (!slug || slug.length > 80 || RESERVED_PRODUCT_SLUGS.has(slug) || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
          return Response.json({
            error: '商品网址只能使用小写字母、数字和连字符，不能以连字符开头或结尾，不能使用保留词，最长 80 个字符',
            fields: ['商品网址 slug'],
          }, { status: 400 })
        }
        normalizedSlug = slug
      }
      if (Object.hasOwn(product, 'description') &&
          (typeof product.description !== 'string' || product.description.length > 20000)) {
        return Response.json({
          error: '商品描述必须是文本，且不超过 20000 个字符',
          fields: ['商品描述 description'],
        }, { status: 400 })
      }
      let normalizedCollection
      if (Object.hasOwn(product, 'collection')) {
        const collection = typeof product.collection === 'string' ? product.collection.trim() : ''
        if (!collection || collection.length > 80 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(collection)) {
          return Response.json({
            error: '商品系列只能使用小写字母、数字和连字符，不能包含空格或特殊字符，最长 80 个字符',
            fields: ['商品系列 collection'],
          }, { status: 400 })
        }
        normalizedCollection = collection
      }
      if (Object.hasOwn(product, 'care_instructions') &&
          product.care_instructions !== null && typeof product.care_instructions !== 'string') {
        return Response.json({
          error: '洗护说明 care_instructions 必须是文本或清空（null）',
          fields: ['洗护说明 care_instructions'],
        }, { status: 400 })
      }
      let requestedActive
      if (product.is_active === undefined || product.is_active === null) requestedActive = undefined
      else if (typeof product.is_active === 'boolean') requestedActive = product.is_active
      else if (product.is_active === 'true' || product.is_active === 'false') requestedActive = product.is_active === 'true'
      else {
        return Response.json({
          error: '上架状态 is_active 必须是 true 或 false',
          fields: ['上架状态 is_active'],
        }, { status: 400 })
      }

      // The editor sends collection/is_active/specifications. Other callers may
      // omit them, so resolve the effective state from the existing row before
      // deciding whether this save is a draft or a publication.
      let existingProduct = null
      const needsExisting = action === 'update' &&
        (product.collection === undefined || requestedActive === undefined || !hasSpecifications ||
          product.collection === FABRIC_COLLECTION || product.attribute_config === undefined)
      if (needsExisting) {
        const { data, error } = await supabase.from('products')
          .select('collection,is_active,specifications,attribute_config')
          .eq('id', product.id)
          .maybeSingle()
        if (error) return errorResponse(error, { tag: 'admin-products-publish-check' })
        existingProduct = data
      }

      const effectiveCollection = normalizedCollection !== undefined
        ? normalizedCollection
        : existingProduct?.collection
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
        if (!sku || typeof sku !== 'object' || Array.isArray(sku)) return sku
        const normalizeBlank = isFabric || sku.is_active === false
        const patch = {}
        if (normalizeBlank && typeof sku.price_gbp === 'string' && sku.price_gbp.trim() === '') patch.price_gbp = 0
        if ((normalizeBlank && typeof sku.stock_qty === 'string' && sku.stock_qty.trim() === '') ||
            (!sku.id && (sku.stock_qty === null || sku.stock_qty === undefined))) patch.stock_qty = 0
        return Object.keys(patch).length ? { ...sku, ...patch } : sku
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
            (sku.id != null && (!isUuid(sku.id) || ids.has(sku.id)))) {
          return Response.json({ error: '规格列表有无效或重复记录，请刷新后重试' }, { status: 400 })
        }
        if (sku.id) ids.add(sku.id)
        if (sku.id && !Object.hasOwn(sku, 'loaded_stock_qty')) {
          return Response.json({ error: '缺少加载时的库存，请刷新商品页面后再保存' }, { status: 409 })
        }
        if (Object.hasOwn(sku, 'attributes') &&
            (!sku.attributes || typeof sku.attributes !== 'object' || Array.isArray(sku.attributes))) {
          return Response.json({
            error: '规格选项属性 attributes 必须是对象，不能传 null、数组或字符串',
            fields: ['规格选项 attributes'],
          }, { status: 400 })
        }
        if (!validPrice(sku.price_gbp) ||
            (parseStockQuantity(sku.stock_qty, { allowFraction: isFabric }) === null && !(sku.id && sku.stock_qty === null && sku.loaded_stock_qty === null)) ||
            (Object.hasOwn(sku, 'loaded_stock_qty') && sku.loaded_stock_qty !== null && parseStockQuantity(sku.loaded_stock_qty, { allowNegative: true, allowFraction: isFabric }) === null)) {
          if (isFabric) {
            const label = sku.attributes?.Colour || sku.attributes?.Color || sku.attributes?.颜色 || sku.colour || '未命名'
            return Response.json({
              error: `面料 SKU「${label}」的每米价或库存无效。价格须为非负数且最多两位小数，库存须为 0 或按 0.1 米填写。`,
              fields: ['SKU 每米价/库存'],
            }, { status: 400 })
          }
          return Response.json({ error: '规格价格或库存无效；价格须为非负数且最多两位小数，库存请填写 0 或正整数' }, { status: 400 })
        }
      }
      if ((deletedSkuIds || []).some(id => !isUuid(id) || ids.has(id))) {
        return Response.json({ error: '待删除规格与保存列表冲突，请刷新后重试' }, { status: 400 })
      }
      if (effectiveActive && !isFabric) {
        if (!productIsPubliclySellable(effectiveProduct, normalizedSkus)) {
          return Response.json({
            error: '上架商品至少需要一个启用且价格大于 0 的规格；请先添加规格，或将商品设为下架草稿',
            fields: ['规格列表'],
          }, { status: 400 })
        }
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
            ...(normalizedSlug === undefined ? {} : { slug: normalizedSlug }),
            ...(normalizedCollection === undefined ? {} : { collection: normalizedCollection }),
            ...(duplicateFrom ? { duplicate_from: duplicateFrom } : {}),
            is_active: effectiveActive,
          }
        : {
            ...product,
            ...(normalizedSlug === undefined ? {} : { slug: normalizedSlug }),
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
        const versionedArgs = requestId
          ? { ...saveArgs, p_loaded_updated_at: loadedUpdatedAt, p_request_id: requestId }
          : { ...saveArgs, p_loaded_updated_at: loadedUpdatedAt }
        saved = await supabase.rpc('admin_save_product_versioned', versionedArgs)
        if (saved.error && isMissingRpc(saved.error)) {
          // Deploy order is application first, migration second; keep saving
          // during that window and enforce the check once the migration lands.
          console.warn('admin_save_product_versioned is not applied; saving without version check')
          if (requestId) {
            saved = await supabase.rpc('admin_save_product_versioned', {
              ...saveArgs, p_loaded_updated_at: loadedUpdatedAt,
            })
            if (saved.error && isMissingRpc(saved.error)) {
              saved = await supabase.rpc('admin_save_product', { ...saveArgs, p_request_id: requestId })
              if (saved.error && isMissingRpc(saved.error)) {
                saved = await supabase.rpc('admin_save_product', saveArgs)
              }
            }
          } else {
            saved = await supabase.rpc('admin_save_product', saveArgs)
          }
        }
      } else if (requestId) {
        saved = await supabase.rpc('admin_save_product', { ...saveArgs, p_request_id: requestId })
        if (saved.error && isMissingRpc(saved.error)) {
          // Old database without the idempotency overload: keep saving normally.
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
