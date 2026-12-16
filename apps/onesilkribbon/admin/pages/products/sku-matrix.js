import { parseStockQuantity } from '../../lib/stock-quantity.js'

export function matrixModel(skus, names, filters = {}) {
  const axes = [...new Set([...names, ...skus.flatMap(k => Object.keys(k.attributes || {}))])]
  const value = (k, name) => String(k.attributes?.[name] ?? '')
  let items = skus.map((sku, index) => ({sku, index}))
  const dimensions = axes.slice(2).map(name => {
    const options = [...new Set(items.map(({sku}) => value(sku, name)))]
    const selected = options.includes(filters[name]) ? filters[name] : options[0]
    items = items.filter(({sku}) => value(sku, name) === selected)
    return {name, options, selected}
  })
  const rows = new Map()
  const cols = new Set()
  for (const {sku, index} of items) {
    const row = axes.length ? value(sku, axes[0]) : sku.sku_code || sku.colour || '默认'
    const col = axes.length > 1 ? value(sku, axes[1]) : '数值'
    if (!rows.has(row)) rows.set(row, new Map())
    if (rows.get(row).has(col)) return { dimensions, duplicate:true }
    rows.get(row).set(col, index)
    cols.add(col)
  }
  // Sparse legacy variants can otherwise produce millions of empty cells.
  if (rows.size * cols.size > 10000) return {dimensions, sparse:true}
  const columns = [...cols]
  return { dimensions, axes, columns, rows: [...rows.keys()],
    indices: [...rows.values()].map(map => columns.map(col => map.get(col))) }
}

export function matrixValue(value, field, fabric) {
  const v = String(value).trim()
  if (field === 'stock_qty') return parseStockQuantity(v, {allowFraction:fabric})
  return /^\d+(?:\.\d{1,2})?$/.test(v) && Number.isSafeInteger(Math.round(Number(v) * 100)) ? Number(v) : null
}

// Build a preview first. Never shift values around disabled or missing combinations.
export function planMatrix({model, skus, field, fabric, text, row, col, fill}) {
  const cells = String(text).replace(/\r/g,'').replace(/\n+$/,'').split('\n').map(line => line.split('\t'))
  const changes = []
  function put(r, c, raw) {
    if (!raw.trim()) return
    const index = model.indices[r]?.[c]
    const sku = skus[index]
    if (!sku || sku.is_active === false) {
      if (fill) return
      throw Error('粘贴区域超出范围，或含未创建、已停用的规格。请检查表格。')
    }
    const next = matrixValue(raw, field, fabric)
    if (next == null) throw Error(field === 'price_gbp' ? '价格须为非负数，最多两位小数' : fabric ? '库存按 0.1 米填写' : '库存须为非负整数')
    const before = sku[field]
    if (before == null || before === '' || Number(before) !== next) changes.push({
      index, before, next, label:[model.rows[r],model.columns[c]].join(' / '),
    })
  }
  if (fill === 'row') model.columns.forEach((_, c) => put(row, c, text))
  else if (fill === 'col') model.rows.forEach((_, r) => put(r, col, text))
  else cells.forEach((line, r) => line.forEach((v,c) => put(row + r, col + c,v)))
  if (!changes.length) throw Error('没有可应用的变化')
  return changes
}

export function applyMatrix(skus, field, changes) {
  const next = [...skus]
  for (const {index, next:value} of changes) next[index] = {...skus[index], [field]:value}
  return next
}

// Batch filter semantics: the absence of a key means "all"; a present key with
// '' means the blank (未填写) attribute value. Never drop '' entries.
export const BATCH_FILTER_ALL = ''

export function normalizeBatchFilter(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const entries = []
  for (const [name, raw] of Object.entries(value)) {
    if (!name || raw == null || typeof raw === 'object') continue
    entries.push([name, String(raw)])
  }
  return Object.fromEntries(entries)
}

// The select control uses '' for "全部"; real option values (including blank
// 未填写) are JSON-encoded so they can never collide with that sentinel.
export function encodeBatchFilterOption(value) {
  return JSON.stringify(String(value))
}

export function decodeBatchFilterOption(encoded) {
  return JSON.parse(encoded)
}

export function setBatchFilterOption(filter, name, encoded) {
  const next = { ...normalizeBatchFilter(filter) }
  if (encoded === BATCH_FILTER_ALL) delete next[name]
  else next[name] = decodeBatchFilterOption(encoded)
  return next
}

export function batchFilterTargets(skus, filter = {}) {
  const active = normalizeBatchFilter(filter)
  return (Array.isArray(skus) ? skus : []).filter(sku =>
    Object.entries(active).every(([attr, value]) => String(sku?.attributes?.[attr] ?? '') === value))
}

export function batchFilterSummary(filter = {}) {
  return Object.entries(normalizeBatchFilter(filter))
    .map(([name, value]) => `${name}=${value === '' ? '未填写' : value}`)
    .join('，')
}
