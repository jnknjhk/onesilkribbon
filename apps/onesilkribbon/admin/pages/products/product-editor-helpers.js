// 商品编辑器的纯数据逻辑。放在单独文件里，页面组件只负责状态和布局。

export const optObj = o => (typeof o === 'object' && o !== null ? o : { value: o, image: '' })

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

// PostgreSQL JSONB may return attribute keys in a different order than the editor.
export function attributeKey(attrs) {
  return JSON.stringify(Object.keys(attrs || {}).sort().map(key => [key,attrs[key]]))
}

// 按选项生成 SKU：已有组合保留，新组合追加，不在新组合里的旧 SKU 记为待删除。
export function buildSkuRows(skus, combos) {
  const existing = {}
  skus.forEach(k => { existing[attributeKey(k.attributes)] = k })
  const next = combos.map(attrs => existing[attributeKey(attrs)] || {
    _temp_id: Date.now() + Math.random(),
    attributes: attrs,
    colour_hex: '#D4C5B0',
    price_gbp: '',
    stock_qty: 0,
    is_active: true,
  })
  const keys = new Set(combos.map(c => attributeKey(c)))
  const removedIds = skus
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

export function buildProductPayload({ isNew, product, form, images, attrConfig, specifications, skus, deletedSkuIds }) {
  const cleanConfig = attrConfig
    .filter(a => a.name.trim())
    .map(a => ({
      name: a.name.trim(),
      options: a.options
        .map(optObj)
        .filter(o => String(o.value ?? '').trim())
        .map(o => ({ value: String(o.value).trim(), image: o.image || '' })),
    }))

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
    skus: skus.map(k => ({
      ...(k.id ? { id: k.id, loaded_stock_qty: k._loaded_stock_qty } : {}),
      attributes: k.attributes || {},
      colour: k.attributes?.['颜色'] || k.attributes?.['Colour'] || k.attributes?.['Color'] || k.colour || '默认',
      colour_hex: k.colour_hex || '#D4C5B0',
      width_mm: k.attributes?.['宽度'] ? parseInt(k.attributes['宽度']) : (k.attributes?.['Width'] ? parseInt(k.attributes['Width']) : k.width_mm || null),
      length_m: k.attributes?.['长度'] ? parseInt(k.attributes['长度']) : (k.attributes?.['Length'] ? parseInt(k.attributes['Length']) : k.length_m || null),
      price_gbp: k.price_gbp,
      stock_qty: k.stock_qty,
      is_active: k.is_active,
      images: k.images || [],
    })),
    deletedSkuIds,
  }
}
