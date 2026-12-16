// 商品编辑器的纯数据逻辑。放在单独文件里，页面组件只负责状态和布局。

export const optObj = o => (typeof o === 'object' && o !== null ? o : { value: o, image: '' })

const COLOUR_ATTRIBUTE = /^(colou?r|颜色)$/i
const isDefaultColour = value => /^(默认|default)$/i.test(String(value ?? '').trim())
const hasText = value => String(value ?? '').trim() !== ''

export const PRODUCT_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
export const isValidProductSlug = value => {
  const slug = String(value ?? '').trim()
  return slug.length <= 80 && slug !== 'new' && PRODUCT_SLUG_PATTERN.test(slug)
}
export const isValidProductCollection = value => {
  const collection = String(value ?? '').trim()
  return collection.length <= 80 && PRODUCT_SLUG_PATTERN.test(collection)
}
const defaultSlugify = value => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')

// Only auto-fill a new product's URL while the merchant has not edited it, and
// never replace an existing URL with an empty slug (e.g. a Chinese product name).
export function nextNameSlug(currentSlug, name, { isNew = false, slugTouched = false } = {}) {
  if (!isNew || slugTouched) return currentSlug
  const generated = defaultSlugify(name).trim()
  return generated || currentSlug
}

const configuredColourNames = attrConfig => (attrConfig || [])
  .map(attribute => String(attribute?.name ?? '').trim())
  .filter(name => name && COLOUR_ATTRIBUTE.test(name))

// The configured colour attribute is the source of truth; legacy imports may
// also carry a stale alias such as 顏色 alongside it.
export function skuColourValue(sku, attrConfig = []) {
  const attributes = sku?.attributes || {}
  for (const name of configuredColourNames(attrConfig)) {
    const value = String(attributes[name] ?? '').trim()
    if (value && !isDefaultColour(value)) return value
  }
  const direct = String(sku?.colour ?? '').trim()
  if (direct && !isDefaultColour(direct)) return direct
  for (const key of ['颜色', 'Colour', 'Color']) {
    const value = String(attributes[key] ?? '').trim()
    if (value && !isDefaultColour(value)) return value
  }
  for (const [key, raw] of Object.entries(attributes)) {
    if (!COLOUR_ATTRIBUTE.test(key.trim())) continue
    const value = String(raw ?? '').trim()
    if (value && !isDefaultColour(value)) return value
  }
  return ''
}

export function normalizeSkuAttributes(attributes, attrConfig = []) {
  const source = attributes && typeof attributes === 'object' && !Array.isArray(attributes) ? attributes : {}
  const trimmed = {}
  for (const [rawKey, rawValue] of Object.entries(source)) {
    const key = String(rawKey).trim()
    if (!key) continue
    if (!Object.hasOwn(trimmed, key) || (!hasText(trimmed[key]) && hasText(rawValue))) trimmed[key] = rawValue
  }
  const colourNames = configuredColourNames(attrConfig)
  if (!colourNames.length) return trimmed
  const colourKeys = Object.keys(trimmed).filter(key => COLOUR_ATTRIBUTE.test(key))
  const canonical = colourNames.find(name => Object.hasOwn(trimmed, name)) || colourNames[0]
  let value
  for (const key of [canonical, ...colourKeys]) {
    const candidate = String(trimmed[key] ?? '').trim()
    if (candidate && !isDefaultColour(candidate)) { value = trimmed[key]; break }
  }
  if (value === undefined) {
    if (!colourKeys.length) return trimmed
    value = hasText(trimmed[canonical]) ? trimmed[canonical] : ''
  }
  for (const key of colourKeys) delete trimmed[key]
  trimmed[canonical] = value
  return trimmed
}

// A row typed into the SKU table must not keep an untrimmed or alias key that
// the storefront cannot match against the trimmed option names.
export function buildSkuAttributes(sku, attrConfig) {
  return normalizeSkuAttributes(sku?.attributes, attrConfig)
}

// Stable identity for a SKU row across filtering/pagination: saved SKUs use
// their database id, new unsaved rows use their client _temp_id.
export function skuRowKey(sku, fallback = '') {
  const value = sku?.id ?? sku?._temp_id
  return value == null || value === '' ? String(fallback) : String(value)
}

export function clampPage(page, totalPages) {
  const total = Math.max(1, Number(totalPages) || 1)
  const current = Number.isFinite(Number(page)) ? Math.trunc(Number(page)) : 1
  return Math.min(Math.max(1, current), total)
}

// Work out which page/search the SKU table needs so a row can be revealed and
// focused by key instead of by its position in the full (paginated) list.
export function planSkuReveal({ skus, query = '', key, pageSize = 100, matches = () => true }) {
  if (key == null || key === '') return { found: false, key, query, page: 1, position: -1, index: -1 }
  const targetKey = String(key)
  const list = Array.isArray(skus) ? skus : []
  const all = list.map((sku, index) => ({ sku, index, key: skuRowKey(sku, index) }))
  const target = all.find(row => row.key === targetKey)
  if (!target) return { found: false, key: targetKey, query, page: 1, position: -1, index: -1 }
  let nextQuery = query
  let visible = all.filter(row => matches(row.sku))
  if (!visible.some(row => row.key === targetKey)) {
    nextQuery = ''
    visible = all
  }
  const position = visible.findIndex(row => row.key === targetKey)
  const page = Math.max(1, Math.floor(position / pageSize) + 1)
  return { found: true, key: targetKey, query: nextQuery, page, position, index: target.index }
}

// Product list search needs at least two characters; a single character is
// treated as an empty query so the URL/list never fetch an incomplete search.
export function activeProductQuery(value) {
  const text = String(value ?? '').trim()
  return text.length === 1 ? '' : text
}

export function productSearchPatch(search, currentQ) {
  const next = activeProductQuery(search)
  if (next === String(currentQ ?? '')) return null
  return { q: next, page: 1 }
}

// Compare editor state slices so focus/blur and other no-op callbacks never
// mark the form dirty or clear the current save warning/request_id.
export function editorValuesEqual(left, right) {
  if (Object.is(left, right)) return true
  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') return false
  try { return JSON.stringify(left) === JSON.stringify(right) } catch { return false }
}

export function applyEditorUpdate(current, update) {
  const next = typeof update === 'function' ? update(current) : update
  if (editorValuesEqual(next, current)) return { value: current, changed: false }
  return { value: next, changed: true }
}

export function editorStateSnapshot({ form, images, specifications, attrConfig, skus, deletedSkuIds }) {
  return JSON.stringify([form, images, specifications, attrConfig, skus, deletedSkuIds])
}

export function parseDimensionValue(value, unit) {
  if (value === null || value === undefined) return null
  const text = String(value).trim()
  if (!text) return null
  const match = text.match(/^(\d+)\s*(mm|m)?$/i)
  if (!match) return null
  if (match[2] && match[2].toLowerCase() !== unit) return null
  const number = Number(match[1])
  return Number.isSafeInteger(number) && number > 0 ? number : null
}

function dimensionsValue(attributes, names, unit, fallback) {
  const source = attributes || {}
  const entries = Object.entries(source)
  for (const name of names) {
    if (!hasText(source[name])) continue
    return parseDimensionValue(source[name], unit)
  }
  const match = entries.find(([key, value]) => names.some(name => name.toLowerCase() === key.trim().toLowerCase()) && hasText(value))
  if (match) return parseDimensionValue(match[1], unit)
  return parseDimensionValue(fallback, unit)
}

// Width/Length options can be inches or yards in imported products. Only write
// the integer mm/m columns when the option is unambiguously in that unit.
export const widthMmValue = (attributes, fallback) => dimensionsValue(attributes, ['宽度', 'Width'], 'mm', fallback)
export const lengthMValue = (attributes, fallback) => dimensionsValue(attributes, ['长度', 'Length'], 'm', fallback)

// 加载时记下库存，保存时交给后端判断"库存是不是被改过"
export const loadSku = k => ({ ...k, attributes: k.attributes || {}, _loaded_stock_qty: k.stock_qty })

// `_originalName` / `_originalValue` track what the saved SKUs still use, so an
// option can be renamed (even through a blank intermediate) without orphaning
// every SKU attribute. They are editor-only and stripped from the payload.
export function loadAttributeConfig(value) {
  return (value || []).map(a => ({
    ...a,
    _originalName: a.name,
    options: (a.options || []).map(option => {
      const value = optObj(option)
      return { ...value, _originalValue: value.value }
    }),
  }))
}

export function renameSkuAttribute(skus, previous, next) {
  if (!previous || !next || previous === next) return skus
  return skus.map(sku => {
    const attributes = sku.attributes
    if (!attributes || !Object.hasOwn(attributes, previous) || Object.hasOwn(attributes, next)) return sku
    const renamed = {}
    for (const [name, value] of Object.entries(attributes)) renamed[name === previous ? next : name] = value
    return { ...sku, attributes: renamed }
  })
}

export function renameSkuOption(skus, attributeName, previous, next, { colour = false } = {}) {
  if (!attributeName || !previous || !next || previous === next) return skus
  return skus.map(sku => sku.attributes?.[attributeName] === previous
    ? {
        ...sku,
        attributes: { ...sku.attributes, [attributeName]: next },
        ...(colour ? { colour: next, _shadeEdited: true } : {}),
      }
    : sku)
}

export function removeSkuAttribute(skus, name) {
  if (!name) return skus
  return skus.map(sku => {
    if (!sku.attributes || !Object.hasOwn(sku.attributes, name)) return sku
    const { [name]: _removed, ...attributes } = sku.attributes
    return { ...sku, attributes }
  })
}

// Deleting an option value deletes the combinations that used it; existing
// rows are reported so the save can deactivate rows that have order history.
export function removeSkuOption(skus, attributeName, value) {
  if (!attributeName || !value) return { next: skus, removedIds: [] }
  const removed = skus.filter(sku => sku.attributes?.[attributeName] === value)
  return {
    next: skus.filter(sku => sku.attributes?.[attributeName] !== value),
    removedIds: removed.map(sku => sku.id).filter(Boolean),
  }
}

// A value typed directly into a SKU row must become a configured option or it
// is invisible on the product page. If the old value belonged only to this
// row, rename that option (keeping its image); otherwise add a new one.
export function commitSkuOption(attrConfig, skus, { rowIndex, name, value, previous, shade = false }) {
  const next = String(value ?? '').trim()
  const before = String(previous ?? '').trim()
  if (!next || before === next) return attrConfig
  const attr = attrConfig.find(a => a.name.trim() === name)
  if (!attr) {
    return shade ? [...attrConfig, { name, options: [{ value: next, image: '', _originalValue: next }] }] : attrConfig
  }
  const options = attr.options.map(optObj)
  if (options.some(option => option.value.trim() === next)) return attrConfig
  const previousUsed = Boolean(before) && skus.some((row, j) =>
    j !== rowIndex && String(row.attributes?.[name] ?? (shade ? row.colour : '') ?? '').trim() === before)
  if (before && !previousUsed && options.some(option => option.value.trim() === before)) {
    return attrConfig.map(a => a === attr
      ? { ...a, options: options.map(option => option.value.trim() === before
          ? { ...option, value: next, _originalValue: next }
          : option) }
      : a)
  }
  return attrConfig.map(a => a === attr
    ? { ...a, options: [...options, { value: next, image: '', _originalValue: next }] }
    : a)
}

// Legacy rows may store specifications as an object (or even a JSON string).
// Normalize before rendering so filter/map never throws and no data is dropped.
export function normalizeSpecifications(value) {
  if (typeof value === 'string') {
    try { return normalizeSpecifications(JSON.parse(value)) } catch { return [] }
  }
  if (Array.isArray(value)) {
    return value.flatMap(item => {
      if (typeof item === 'string') {
        const separator = item.indexOf(':')
        return separator > 0
          ? [{ key: item.slice(0, separator).trim(), value: item.slice(separator + 1).trim() }]
          : [{ key: item.trim(), value: '' }]
      }
      if (item && typeof item === 'object') {
        return [{ key: String(item.key ?? item.name ?? ''), value: String(item.value ?? item.content ?? '') }]
      }
      return []
    })
  }
  if (value && typeof value === 'object') {
    return Object.entries(value).map(([key, item]) => ({
      key,
      value: item && typeof item === 'object' ? JSON.stringify(item) : String(item ?? ''),
    }))
  }
  return []
}

export function initialSpecifications(product, isNew) {
  const specifications = isNew ? [] : normalizeSpecifications(product?.specifications)
  return specifications.length > 0 ? specifications : [{ key: '', value: '' }]
}

// A blank price cannot be published; zero is allowed after confirmation.
export function unpricedSkus(skus) {
  const active = (skus || []).filter(sku => sku.is_active !== false)
  return {
    blank: active.filter(sku => String(sku.price_gbp ?? '').trim() === ''),
    zero: active.filter(sku => {
      const value = String(sku.price_gbp ?? '').trim()
      return value !== '' && !(parseFloat(value) > 0)
    }),
  }
}

export const SELLABLE_SKU_ERROR = '上架商品至少需要一个启用且价格大于 0 的规格；请先添加规格，或将商品设为下架草稿'

// Client mirror of the API publication rule: active non-catalogue listings need
// at least one enabled SKU with a positive price. Drafts and catalogue-only
// fabric listings stay allowed.
export function sellableSkuError({ active, catalogueOnly = false } = {}, skus = []) {
  if (!active || catalogueOnly) return ''
  const hasSellable = (Array.isArray(skus) ? skus : []).some(sku =>
    sku && sku.is_active !== false && Number(sku.price_gbp) > 0)
  return hasSellable ? '' : SELLABLE_SKU_ERROR
}

// RFC 4122 v4 request id for idempotent product saves. Uses the platform
// randomUUID when available and falls back to getRandomValues/Math.random for
// older browsers and test harnesses.
export function randomRequestId(cryptoImpl = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined) {
  try {
    const uuid = cryptoImpl?.randomUUID?.()
    if (uuid) return String(uuid).toLowerCase()
  } catch {}
  try {
    if (cryptoImpl?.getRandomValues) {
      const bytes = new Uint8Array(16)
      cryptoImpl.getRandomValues(bytes)
      bytes[6] = (bytes[6] & 0x0f) | 0x40
      bytes[8] = (bytes[8] & 0x3f) | 0x80
      const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
    }
  } catch {}
  const hex = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20)}`
}

// Reuse the same request_id while retrying the exact same logical payload;
// any edit (new signature) or a completed save starts a fresh attempt.
export function requestIdForAttempt(previous, signature, generate = randomRequestId) {
  if (previous && previous.requestId && previous.signature === signature) return previous
  return { signature, requestId: generate() }
}

export function buildCombos(attrConfig) {
  const valid = attrConfig.filter(a => a.name.trim() && a.options.some(o => optObj(o).value.trim()))
  return valid.reduce((acc, attr) => {
    const name = attr.name.trim()
    const opts = attr.options.map(o => optObj(o).value.trim()).filter(Boolean)
    if (acc.length === 0) return opts.map(o => ({ [name]: o }))
    const out = []
    for (const combo of acc) for (const opt of opts) out.push({ ...combo, [name]: opt })
    return out
  }, [])
}

// Configured option names/values must be unique and non-empty; otherwise the
// payload silently drops rows or the product page renders duplicate controls.
export function optionConfigError(attrConfig) {
  const list = Array.isArray(attrConfig) ? attrConfig : []
  const names = new Set()
  for (let ai = 0; ai < list.length; ai++) {
    const attr = list[ai] || {}
    const name = String(attr.name ?? '').trim()
    const options = Array.isArray(attr.options) ? attr.options : []
    const filled = options.map(optObj).filter(option => hasText(option.value) || hasText(option.image))
    if (!name) {
      if (filled.length) return `第 ${ai + 1} 个选项还没有填写选项名称`
      continue
    }
    if (names.has(name)) return `选项名称重复：${name}`
    names.add(name)
    const values = new Set()
    let usable = 0
    for (const option of options) {
      const value = String(optObj(option).value ?? '').trim()
      const image = String(optObj(option).image ?? '').trim()
      if (image && !value) return `选项「${name}」有图片缺少选项值，请填写选项值或移除图片`
      if (!value) continue
      usable++
      if (values.has(value)) return `选项「${name}」有重复的选项值：${value}`
      values.add(value)
    }
    if (!usable) return `选项「${name}」还没有选项值`
  }
  return ''
}

// Attribute config exactly as it will be sent to the API: blank-name rows are
// dropped and option values are trimmed. Shared by buildProductPayload and the
// client duplicate check so both validate the same option set as the server.
function cleanAttributeConfig(attrConfig) {
  return (Array.isArray(attrConfig) ? attrConfig : [])
    .filter(attribute => attribute && typeof attribute === 'object' && !Array.isArray(attribute) &&
      String(attribute.name ?? '').trim())
    .map(attribute => ({
      name: String(attribute.name).trim(),
      options: (Array.isArray(attribute.options) ? attribute.options : [])
        .map(optObj)
        .filter(option => String(option.value ?? '').trim())
        .map(option => ({ value: String(option.value).trim(), image: option.image || '' })),
    }))
}

// Duplicate combinations slip through when a row is added or edited by hand
// instead of using "generate from options". Mirror the server's
// skuAttributeErrors rules on the SAME cleaned config and normalized SKU
// attributes that buildProductPayload sends: no configured options means no
// duplicate check, legacy rows with empty attributes are left alone, and
// incomplete rows (e.g. inactive drafts missing an option value) are skipped
// because the API accepts them until they become a complete, valid combination.
export function duplicateSkuRowError(skus, attrConfig = []) {
  const list = Array.isArray(skus) ? skus : []
  if (!Array.isArray(attrConfig) || attrConfig.length === 0) return null
  const cleanConfig = cleanAttributeConfig(attrConfig)
  if (!cleanConfig.length) return null
  const names = []
  const values = new Map()
  for (const attribute of cleanConfig) {
    const name = attribute.name
    if (values.has(name)) return null
    const options = attribute.options.map(option => option.value)
    if (!options.length || new Set(options).size !== options.length) return null
    names.push(name)
    values.set(name, new Set(options))
  }
  if (!names.length) return null
  const seen = new Map()
  for (let index = 0; index < list.length; index++) {
    const attributes = normalizeSkuAttributes(list[index]?.attributes, cleanConfig)
    const complete = names.every(name =>
      typeof attributes[name] === 'string' && attributes[name].trim() && values.get(name).has(attributes[name]))
    if (!complete) continue
    const key = JSON.stringify(names.map(name => [name, attributes[name]]))
    if (seen.has(key)) {
      const first = seen.get(key)
      return { index, firstIndex: first, message: `第 ${index + 1} 行与第 ${first + 1} 行规格相同` }
    }
    seen.set(key, index)
  }
  return null
}

// Published fabric colours must each be explicit and unique; the storefront
// otherwise hides duplicate shades and displays an empty shade as Natural.
// Normalise exactly like lib/fabric.js normalizeColourName (NFKC + collapse
// whitespace) so the pre-save check matches fabricPublishErrors.
const normalizeShadeKey = value =>
  String(value ?? '').trim().normalize('NFKC').toLowerCase().replace(/\s+/g, ' ')

export function fabricShadeError(skus, attrConfig = []) {
  const seen = new Set()
  for (const sku of (skus || []).filter(row => row?.is_active !== false)) {
    const shade = normalizeShadeKey(skuColourValue(sku, attrConfig))
    if (!shade || seen.has(shade)) return '请为每个启用的颜色填写不同的色号或名称'
    seen.add(shade)
  }
  return ''
}

// Map server-side validation fields back to the editor section to reveal.
export function describeSaveError(error) {
  const message = String(error?.message || '未知错误')
  const fields = Array.isArray(error?.data?.fields)
    ? error.data.fields.filter(field => typeof field === 'string' && field.trim())
    : []
  const text = [message, ...fields].join(' ')
  let section = 'variants'
  if (/规格参数|specifications|面料品类|Fabric type|姆米|门幅|最大连续裁剪/i.test(text)) section = 'specifications'
  else if (/选项|attribute_config/.test(text)) section = 'options'
  else if (/网址|slug/i.test(text)) section = 'slug'
  else if (/商品名称|名称/.test(text)) section = 'basic'
  const missing = fields.filter(field => !message.includes(field))
  const suffix = missing.length ? `（${missing.join('；')}）` : ''
  return { message: `保存失败：${message}${suffix}`, section, fields }
}

// ApiError carries a numeric HTTP status: the server definitely rejected the
// request or rolled the transaction back. A missing status means the response
// was lost: keep the editor mounted with edits intact and reuse the same
// request_id on retry, which makes the retry idempotent on the server.
export function saveFailureRecovery(error, { isNew = false } = {}) {
  const ambiguous = typeof error?.status !== 'number'
  if (!ambiguous) return { ambiguous: false, reload: false, message: '保存失败：' + (error?.message || '未知错误') }
  if (isNew) return {
    ambiguous: true,
    reload: false,
    message: '保存请求没有收到服务器响应，商品可能已经创建。修改仍保留在当前页面；请直接再次保存重试（会沿用同一个保存请求编号，不会重复创建）。',
  }
  return {
    ambiguous: true,
    reload: false,
    message: '保存请求没有收到服务器响应，商品可能已经保存。修改仍保留在当前页面；请直接再次保存重试（会沿用同一个保存请求编号，不会重复写入）。如果仍然失败，请刷新页面核对是否已保存。',
  }
}

// PostgreSQL JSONB may return attribute keys in a different order than the editor.
export function attributeKey(attrs) {
  return JSON.stringify(Object.keys(attrs || {}).sort().map(key => [key,attrs[key]]))
}

function attributeDiffCount(left, right) {
  const a = left || {}
  const b = right || {}
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  let differences = 0
  for (const key of keys) {
    if (String(a[key] ?? '') !== String(b[key] ?? '')) differences++
    if (differences > 1) break
  }
  return differences
}

// 按选项生成 SKU：已有组合保留，新组合追加，不在新组合里的旧 SKU 记为待删除。
// 若旧行与新组合仅有一项属性不同且一一对应（例如修正一个选项值或新增唯一一档），
// 新行继承旧行的价格/库存/图片等，避免整批重置。reusable 保存之前被移除的行，
// 重新加回选项时可直接复用并保留原 id。
export function buildSkuRows(skus, combos, reusable = []) {
  const current = Array.isArray(skus) ? skus : []
  const pool = [...(Array.isArray(reusable) ? reusable : []), ...current]
  const existing = {}
  pool.forEach(k => { existing[attributeKey(k.attributes)] = k })
  const exact = combos.map(attrs => existing[attributeKey(attrs)] || null)
  const matchedOld = new Set(exact.filter(Boolean))
  const remainingOld = current.filter(k => !matchedOld.has(k))
  const remainingNewIndices = []
  combos.forEach((attrs, index) => { if (!exact[index]) remainingNewIndices.push(index) })
  const candidates = remainingNewIndices.map(index =>
    remainingOld.reduce((matches, row, oldIndex) => {
      if (attributeDiffCount(row.attributes, combos[index]) <= 1) matches.push(oldIndex)
      return matches
    }, []))
  const oldMatches = new Map()
  candidates.forEach(matches => new Set(matches).forEach(oldIndex =>
    oldMatches.set(oldIndex, (oldMatches.get(oldIndex) || 0) + 1)))
  const inheritedByIndex = new Map()
  remainingNewIndices.forEach((index, position) => {
    const unique = candidates[position].find(oldIndex => oldMatches.get(oldIndex) === 1)
    if (unique !== undefined) inheritedByIndex.set(index, remainingOld[unique])
  })
  const next = combos.map((attrs, index) => {
    if (exact[index]) return exact[index]
    const base = {
      _temp_id: Date.now() + Math.random(),
      attributes: attrs,
      colour_hex: '#D4C5B0',
      price_gbp: '',
      stock_qty: 0,
      is_active: true,
    }
    const inherited = inheritedByIndex.get(index)
    if (!inherited) return base
    for (const field of ['colour_hex', 'price_gbp', 'stock_qty', 'images', 'is_active', 'width_mm', 'length_m', '_shadeEdited']) {
      if (!Object.hasOwn(inherited, field)) continue
      if (field === 'stock_qty' && (inherited[field] == null ||
          (typeof inherited[field] === 'string' && inherited[field].trim() === ''))) {
        base.stock_qty = 0
        continue
      }
      base[field] = Array.isArray(inherited[field]) ? [...inherited[field]] : inherited[field]
    }
    const colourKey = Object.keys(attrs).find(key => COLOUR_ATTRIBUTE.test(String(key).trim()))
    const colour = colourKey ? attrs[colourKey] : inherited.colour
    if (colour) base.colour = colour
    return base
  })
  const keys = new Set(combos.map(c => attributeKey(c)))
  const removedIds = current
    .filter(k => k.id && !keys.has(attributeKey(k.attributes)))
    .map(k => k.id)
  return { next, removedIds }
}

export function createSku(attrConfig) {
  const attrs = {}
  attrConfig.forEach(a => { if (a.name.trim()) attrs[a.name.trim()] = '' })
  return {
    _temp_id: Date.now() + Math.random(),
    attributes: attrs,
    colour_hex: '#D4C5B0',
    price_gbp: '',
    stock_qty: 0,
    is_active: true,
  }
}

// Match the API's SKU stock normalization before the client format check:
// fabric rows (and inactive rows) treat a blank/whitespace stock string as 0,
// and fabric drafts treat null/undefined stock as 0 too.
export function normalizedSkuStock(sku, { fabric = false, draft = false } = {}) {
  const isBlank = value => value === null || value === undefined ||
    (typeof value === 'string' && value.trim() === '')
  let stock = sku?.stock_qty
  if (draft && isBlank(stock)) stock = 0
  const normalizeBlank = fabric || sku?.is_active === false
  if ((normalizeBlank && typeof stock === 'string' && stock.trim() === '') ||
      (!sku?.id && (stock === null || stock === undefined))) stock = 0
  return stock
}

export function buildProductPayload({ isNew, product, form, images, attrConfig, specifications, skus, deletedSkuIds }) {
  const cleanConfig = cleanAttributeConfig(attrConfig)

  return {
    action: isNew ? 'create' : 'update',
    product: {
      ...(isNew ? {} : { id: product.id, loaded_updated_at: product.updated_at || null }),
      name: form.name.trim(),
      slug: form.slug.trim(),
      description: form.description.trim(),
      collection: form.collection,
      is_active: form.active,
      is_featured: form.featured || false,
      sort_order: parseInt(form.sort_order) || 0,
      images,
      attribute_config: cleanConfig,
      specifications: normalizeSpecifications(specifications)
        .filter(spec => spec.key.trim() && spec.value.trim()),
    },
    skus: skus.map(k => {
      const attributes = normalizeSkuAttributes(k.attributes, cleanConfig)
      return {
        ...(k.id ? { id: k.id, loaded_stock_qty: k._loaded_stock_qty } : {}),
        attributes,
        colour: skuColourValue({ ...k, attributes }, cleanConfig) || '默认',
        colour_hex: k.colour_hex || '#D4C5B0',
        width_mm: widthMmValue(attributes, k.width_mm),
        length_m: lengthMValue(attributes, k.length_m),
        price_gbp: k.price_gbp,
        stock_qty: k.stock_qty,
        is_active: k.is_active,
        images: k.images || [],
      }
    }),
    deletedSkuIds,
  }
}
