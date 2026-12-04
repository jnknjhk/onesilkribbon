import { skuAttributes } from '@/lib/product-variants'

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

export function selectedOptionRows(product, sku) {
  const labels = { color: 'Colour', colour: 'Colour', width: 'Width', length: 'Length', size: 'Size' }
  return Object.entries(skuAttributes(product, sku)).flatMap(([name, value]) => {
    if (!['string', 'number'].includes(typeof value)) return []
    const text = String(value).trim()
    if (!text || /^(default|默认)$/i.test(text)) return []
    return [{ label: labels[name.trim().toLowerCase()] || name, value: text }]
  })
}
