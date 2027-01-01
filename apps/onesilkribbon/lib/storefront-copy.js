import { normalizeMediaUrl, normalizeProductMedia } from './media-url.mjs'

// Keep product and supplier identifiers separate from customer-facing wording.
export function storefrontCopy(value) {
  return typeof value === 'string' ? value
    .replace(/\b([Cc])r(?:ê|e\u0302|&ecirc;)pe\b/g, '$1repe')
    .replace(/\bChina Red\b/gi, 'Classic Red')
    .replace(/\bChazi Yanhong\b/gi, 'Vivid Blossoms')
    .replace(/\b([Bb])outonnière\b/g, '$1uttonhole')
    .replace(/^结账时保存$/, 'Saved at checkout')
    .replace(/^包裹已从工作室发出$/, 'Order dispatched from the studio')
    .replace(/^已确认送达（后台手动标记）$/, 'Delivered (confirmed by studio)') : value
}

// Supplier spellings kept in the catalogue and the customer wording shown on
// the storefront. Search expands both directions so shoppers can type either.
export const STOREFRONT_ALIASES = [
  ['China Red', 'Classic Red'],
  ['Chazi Yanhong', 'Vivid Blossoms'],
  ['Crêpe', 'Crepe'],
  ['Boutonnière', 'Buttonhole'],
]

const SEARCH_REPLACEMENTS = [
  // Include the HTML-escaped form stored in older descriptions.
  { pattern: /\bcr(?:&ecirc;|e\u0302|ê|e)pe\b/gi, targets: ['crêpe', 'Crêpe', 'cr&ecirc;pe'] },
  { pattern: /\b(?:China Red|Classic Red)\b/gi, targets: ['China Red', 'Classic Red'] },
  { pattern: /\b(?:Chazi Yanhong|Vivid Blossoms)\b/gi, targets: ['Chazi Yanhong', 'Vivid Blossoms'] },
  { pattern: /\b(?:Boutonnière|Boutonni&egrave;re|Buttonhole)\b/gi, targets: ['Boutonnière', 'Buttonhole'] },
]

const MAX_SEARCH_SPELLINGS = 12

export function catalogueSearchSpellings(query) {
  if (typeof query !== 'string' || !query) return []
  const variants = new Set([query, storefrontCopy(query)])
  for (const { pattern, targets } of SEARCH_REPLACEMENTS) {
    if (variants.size >= MAX_SEARCH_SPELLINGS) break
    for (const value of [...variants]) {
      for (const target of targets) {
        if (variants.size >= MAX_SEARCH_SPELLINGS) break
        const replaced = value.replace(pattern, target)
        if (replaced !== value) variants.add(replaced)
      }
      if (variants.size >= MAX_SEARCH_SPELLINGS) break
    }
  }
  return [...variants]
}

export function searchTerms(query) {
  return catalogueSearchSpellings(query)
}

export function storefrontSpecifications(specifications) {
  if (Array.isArray(specifications)) {
    return specifications.map(item => (
      item && typeof item === 'object' && !Array.isArray(item) && typeof item.value === 'string'
        ? { ...item, value: storefrontCopy(item.value) }
        : item
    ))
  }
  if (specifications && typeof specifications === 'object') {
    const out = {}
    for (const [key, value] of Object.entries(specifications)) {
      out[key] = typeof value === 'string' ? storefrontCopy(value) : value
    }
    return out
  }
  return specifications
}

export function storefrontProduct(product) {
  if (!product) return product
  return {
    ...normalizeProductMedia(product),
    name: storefrontCopy(product.name),
    ...(Object.hasOwn(product, 'first_image') ? { first_image: normalizeMediaUrl(product.first_image) } : {}),
    ...(Object.hasOwn(product, 'description') ? { description: storefrontCopy(product.description) } : {}),
    ...(Object.hasOwn(product, 'care_instructions') ? { care_instructions: storefrontCopy(product.care_instructions) } : {}),
    ...(Object.hasOwn(product, 'specifications') ? { specifications: storefrontSpecifications(product.specifications) } : {}),
  }
}
