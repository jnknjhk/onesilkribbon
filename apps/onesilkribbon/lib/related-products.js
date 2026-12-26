import {
  FABRIC_COLLECTION,
  fabricMomme,
  fabricTypeSlug,
  fabricTypeSpecification,
  fabricWeightGroup,
} from './fabric.js'

function cyclicSlice(list, currentIndex, limit) {
  if (!Array.isArray(list) || list.length <= 1 || limit <= 0) return []
  const result = []
  const start = currentIndex >= 0 ? (currentIndex + 1) % list.length : 0
  for (let offset = 0; offset < list.length && result.length < limit; offset++) {
    const index = (start + offset) % list.length
    if (currentIndex >= 0 && index === currentIndex) continue
    const item = list[index]
    if (item) result.push(item)
  }
  return result
}

// Deterministically select related products so internal links distribute
// evenly across the catalogue instead of always pointing to the same top items.
// For silk fabrics, prioritize the same fabric type (different weight/width),
// then the same momme weight group, then cyclic collection neighbors.
export function selectRelatedProducts(currentProduct, candidates = [], limit = 4) {
  if (!currentProduct?.id || !Array.isArray(candidates) || limit <= 0) return []
  const list = candidates.filter(Boolean)
  const currentIndex = list.findIndex(item => item.id === currentProduct.id)
  const others = list.filter(item => item.id !== currentProduct.id)
  if (others.length <= limit) {
    return currentIndex >= 0 ? cyclicSlice(list, currentIndex, limit) : others.slice(0, limit)
  }

  if (currentProduct.collection === FABRIC_COLLECTION) {
    const currentType = fabricTypeSlug(fabricTypeSpecification(currentProduct))
    const currentGroup = fabricWeightGroup(fabricMomme(currentProduct))?.id || ''
    const picked = []
    const seen = new Set([currentProduct.id])
    const addFrom = items => {
      for (const item of items) {
        if (picked.length >= limit) break
        if (!item?.id || seen.has(item.id)) continue
        seen.add(item.id)
        picked.push(item)
      }
    }

    if (currentType) {
      const sameType = list.filter(item => fabricTypeSlug(fabricTypeSpecification(item)) === currentType)
      const typeIndex = sameType.findIndex(item => item.id === currentProduct.id)
      addFrom(cyclicSlice(sameType, typeIndex, limit))
    }

    if (picked.length < limit && currentGroup) {
      const rotated = cyclicSlice(list, currentIndex, list.length)
      addFrom(rotated.filter(item => fabricWeightGroup(fabricMomme(item))?.id === currentGroup))
    }

    if (picked.length < limit) {
      addFrom(cyclicSlice(list, currentIndex, list.length))
    }
    return picked
  }

  return cyclicSlice(list, currentIndex, limit)
}
