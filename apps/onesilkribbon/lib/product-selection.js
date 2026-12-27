import { matchSku, skuAttributes } from '@/lib/product-variants'

export function productOptionGroups(product, skus = []) {
  if (Array.isArray(product?.attribute_config) && product.attribute_config.length) {
    return product.attribute_config.map(attribute => ({ name: attribute.name, options: attribute.options || [] }))
  }
  const colours = new Set()
  const widths = new Set()
  const lengths = new Set()
  skus.forEach(({ colour, width_mm, length_m }) => {
    if (colour) colours.add(colour)
    if (width_mm) widths.add(width_mm)
    if (length_m) lengths.add(length_m)
  })

  const groups = []
  if (colours.size > 1) groups.push({ name: 'Colour', options: [...colours] })
  if (widths.size > 1) groups.push({ name: 'Width', options: Array.from(widths, width => `${width}mm`) })
  if (lengths.size > 1) groups.push({ name: 'Length', options: Array.from(lengths, length => `${length}m`) })
  return groups
}

export function selectionIsComplete(groups, attributes) {
  return groups.every(group => {
    const selected = attributes[group.name]
    return selected !== undefined && selected !== null && String(selected).trim() !== '' &&
      group.options.some(option => String(option && typeof option === 'object' ? option.value : option) === String(selected))
  })
}

const ATTRIBUTE_LABELS = {
  color: 'Colour',
  colour: 'Colour',
  width: 'Width',
  length: 'Length',
  size: 'Size',
  weight: 'Weight',
  momme: 'Weight',
}

export function displayAttributeLabel(name) {
  const text = String(name || '').trim()
  return ATTRIBUTE_LABELS[text.toLowerCase()] || text
}

export function selectedOptionRows(product, sku) {
  return Object.entries(skuAttributes(product, sku)).flatMap(([name, value]) => {
    if (!['string', 'number'].includes(typeof value)) return []
    const text = String(value).trim()
    if (!text || /^(default|默认)$/i.test(text)) return []
    return [{ label: displayAttributeLabel(name), value: text }]
  })
}

// When selecting a value on one option (e.g. 30 Momme) has no SKU for the
// previously selected secondary option (e.g. 140 cm), smoothly switch to the
// closest compatible SKU that preserves as many other chosen options as possible.
export function selectNextAttributes(product, skus, currentAttrs, attrName, value, currentSku = null) {
  const next = { ...currentAttrs, [attrName]: value }
  if (!value || matchSku(product, skus, next, currentSku)) return next

  const candidates = (skus || []).filter(sku => skuAttributes(product, sku)[attrName] === value)
  if (candidates.length === 0) return next

  const otherEntries = Object.entries(currentAttrs || {}).filter(([k, v]) => k !== attrName && v)
  let best = candidates[0]
  let bestScore = -1
  for (const sku of candidates) {
    const attrs = skuAttributes(product, sku)
    const preserved = otherEntries.reduce((count, [k, v]) => count + (attrs[k] === v ? 1 : 0), 0)
    const inStockBonus = Number(sku.stock_qty) > 0 ? 1 : 0
    const score = preserved * 10 + inStockBonus
    if (score > bestScore) {
      bestScore = score
      best = sku
    }
  }
  return skuAttributes(product, best)
}
