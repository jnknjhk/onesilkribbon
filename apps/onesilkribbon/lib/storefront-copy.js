import { normalizeProductMedia } from './media-url.mjs'

// Keep product and supplier identifiers separate from customer-facing wording.
export function storefrontCopy(value) {
  return typeof value === 'string' ? value
    .replace(/\b([Cc])r(?:ê|e\u0302|&ecirc;)pe\b/g, '$1repe')
    .replace(/\bChina Red\b/gi, 'Classic Red')
    .replace(/\bChazi Yanhong\b/gi, 'Vivid Blossoms')
    .replace(/\b([Bb])outonnière\b/g, '$1uttonhole')
    .replace(/^结账时保存$/, 'Saved at checkout')
    .replace(/^包裹已从工作室发出$/, 'Order dispatched from the studio') : value
}

export function storefrontProduct(product) {
  if (!product) return product
  return {
    ...normalizeProductMedia(product),
    name: storefrontCopy(product.name),
    ...(Object.hasOwn(product, 'description') ? { description: storefrontCopy(product.description) } : {}),
    ...(Object.hasOwn(product, 'care_instructions') ? { care_instructions: storefrontCopy(product.care_instructions) } : {}),
  }
}
