import { FABRIC_TYPE_OPTIONS, canonicalFabricType, fabricMomme, fabricTypeSpecification } from '../../lib/fabric.js'

export const FABRIC_CATEGORY_ENDPOINT = '/api/admin/fabric-categories'
export const UNCLASSIFIED_CATEGORY = 'unclassified'
export const UNKNOWN_FABRIC_TYPE = 'unknown'
export const FABRIC_MOVE_LIMIT = 100

const typeLabels = new Map(FABRIC_TYPE_OPTIONS.map(({ value, label }) => [value, label.split(' — ')[0]]))

export function adminFabricTypeLabel(type) {
  return typeLabels.get(type) || type
}

export function filterFabricCatalog(products, { categories, overrides }, requestedCategory, requestedType) {
  const byCategory = new Map(categories.map(category => [category.id, { ...category, count: 0 }]))
  const rules = new Map(categories.flatMap(category => category.types.map(type => [type, category.id])))
  const category = byCategory.has(requestedCategory) || requestedCategory === UNCLASSIFIED_CATEGORY ? requestedCategory : ''
  const type = typeLabels.has(requestedType) || requestedType === UNKNOWN_FABRIC_TYPE ? requestedType : ''
  const countsByType = new Map()
  const matched = []
  let unclassified = 0

  for (const product of products) {
    const rawType = fabricTypeSpecification(product)
    const canonicalType = canonicalFabricType(rawType)
    const manual = Object.hasOwn(overrides, product.id)
    const group = byCategory.get(manual ? overrides[product.id] : rules.get(canonicalType))
    const categoryId = group?.id || UNCLASSIFIED_CATEGORY
    if (group) group.count++
    else unclassified++

    if (category && category !== categoryId) continue
    const typeId = canonicalType || UNKNOWN_FABRIC_TYPE
    countsByType.set(typeId, (countsByType.get(typeId) || 0) + 1)
    if (type && type !== typeId) continue
    matched.push({
      id: product.id,
      fabric: {
        category: group?.name || '待分类',
        type: adminFabricTypeLabel(canonicalType || rawType),
        momme: fabricMomme(product),
        manual,
      },
    })
  }

  const types = [...typeLabels, [UNKNOWN_FABRIC_TYPE, '布种待确认']]
    .filter(([id]) => countsByType.has(id) || id === type)
    .map(([id, label]) => ({ id, label, count: countsByType.get(id) || 0 }))

  return {
    matched,
    fabricCatalog: { category, type, categories: [...byCategory.values()], unclassified, total: products.length, types },
  }
}
