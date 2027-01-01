import { FABRIC_COLLECTION, FABRIC_METRE_STEP, fabricColourDisplayName, fabricQuantityError, fabricSkuColour } from './fabric.js'
import { toPlainParagraphs } from './seo-meta.js'

export const variantUrl = (url, sku) => `${url}?sku=${encodeURIComponent(sku.id)}`
export const validSkus = skus => (skus || []).filter(s => s.is_active !== false && Number.isFinite(Number(s.price_gbp)) && Number(s.price_gbp) > 0)
export function selectInitialSku(skus, requested) {
  return skus.find(s => s.id === requested) ||
    skus.find(s => s.stock_qty === undefined || Number(s.stock_qty) > 0) ||
    skus[0] ||
    null
}

// Deterministic SKU ordering for non-fabric products: lowest price first, then
// tie-break strictly by the product's attribute_config option order (e.g.
// 16 Momme -> 19 Momme -> 22 Momme -> 30 Momme, 114 cm -> 140 cm, 0.5" -> 2.5")
// so equal-priced variants never depend on Postgres physical row order.
export function orderProductSkus(product, skus) {
  const list = Array.isArray(skus) ? [...skus] : []
  if (list.length <= 1) return list
  const attrOrders = (Array.isArray(product?.attribute_config) ? product.attribute_config : [])
    .filter(attr => attr?.name && Array.isArray(attr.options))
    .map(attr => {
      const order = new Map()
      attr.options.forEach((opt, index) => {
        const value = opt && typeof opt === 'object' ? opt.value : opt
        const key = value == null ? '' : String(value).trim()
        if (key && !order.has(key)) order.set(key, index)
      })
      return { name: attr.name, order }
    })
  const attrMap = new Map(list.map(sku => [sku, skuAttributes(product, sku)]))
  const rank = (sku, { name, order }) => {
    const raw = attrMap.get(sku)?.[name]
    const key = raw == null ? '' : String(raw).trim()
    return order.has(key) ? order.get(key) : Number.POSITIVE_INFINITY
  }
  return list.sort((a, b) => {
    const priceDiff = Number(a.price_gbp) - Number(b.price_gbp)
    if (priceDiff !== 0) return priceDiff
    for (const group of attrOrders) {
      const diff = rank(a, group) - rank(b, group)
      if (diff !== 0) return diff
    }
    const widthDiff = (Number(a.width_mm) || 0) - (Number(b.width_mm) || 0)
    if (widthDiff !== 0) return widthDiff
    const lengthDiff = (Number(a.length_m) || 0) - (Number(b.length_m) || 0)
    if (lengthDiff !== 0) return lengthDiff
    return String(a.id || '').localeCompare(String(b.id || ''))
  })
}
export function skuAttributes(product, sku) {
  if (!sku) return {}
  if (Array.isArray(product?.attribute_config) && product.attribute_config.length) {
    return configuredAttributes(product, sku)
  }
  return {
    ...(sku.colour ? { Colour: String(sku.colour) } : {}),
    ...(sku.width_mm ? { Width: `${sku.width_mm}mm` } : {}),
    ...(sku.length_m ? { Length: `${sku.length_m}m` } : {}),
  }
}

function configuredAttributes(product, sku) {
  const saved = { ...(sku.attributes || {}) }
  const hasValue = value => ['string', 'number'].includes(typeof value) && String(value).trim() !== ''
  if (product.attribute_config.every(attribute => hasValue(saved[attribute.name]))) return saved
  // Older imports encoded configured values in the SKU code but omitted the
  // attributes object. Recover only a unique configured combination, allowing
  // whitespace differences such as the imported "5Yard" versus "5 Yard".
  if (!product.slug || typeof sku.sku_code !== 'string' || !sku.sku_code.startsWith(product.slug + '-')) return saved
  const code = sku.sku_code.replace(/\s+/g, '')
  let combinations = 1
  const groups = product.attribute_config.map(attribute => ({
    name: attribute.name,
    values: [...new Set((attribute.options || []).map(option =>
      option && typeof option === 'object' ? option.value : option,
    ).filter(hasValue).map(String))],
  }))
  for (const group of groups) {
    combinations *= group.values.length
    if (!group.values.length || combinations > 1000) return saved
  }
  const matches = []
  const find = (index, entries, values) => {
    if (matches.length > 1) return
    if (index === groups.length) {
      if (code === `${product.slug}-${values.join('-')}`.replace(/\s+/g, '')) matches.push(entries)
      return
    }
    const group = groups[index]
    for (const value of group.values) {
      if (hasValue(saved[group.name]) && String(saved[group.name]) !== value) continue
      find(index + 1, [...entries, [group.name, value]], [...values, value])
    }
  }
  find(0, [], [])
  return matches.length === 1
    ? { ...saved, ...Object.fromEntries(matches[0].filter(([name]) => !hasValue(saved[name]))) }
    : saved
}
export function matchSku(product, skus, attrs, current) {
  const selections = Object.entries(attrs)
  let selected = null
  skus.some(sku => {
    const values = skuAttributes(product, sku)
    if (!selections.every(([key, value]) => !value || values[key] === value)) return false
    if (sku.id === current?.id) {
      selected = sku
      return true
    }
    selected ??= sku
    return false
  })
  return selected
}
export function merchantVariantAttributes(product, sku) {
  const clean = value => {
    const text = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
    return /^(默认|default)$/i.test(text) ? '' : text
  }
  const attributes = Object.entries(skuAttributes(product, sku))
  const valueFor = names => clean(attributes.find(([name, value]) => names.includes(name.trim().toLowerCase()) && clean(value))?.[1])
  // Custom attributes are what customers select on the product page. Older
  // imported SKUs can have COLOR/WIDTH there while the legacy columns are empty.
  const legacyColour = clean(sku.colour)
  const legacyColourIsDimension = attributes.some(([name, value]) =>
    ['width', 'length', 'size', '宽度', '长度', '尺寸'].includes(name.trim().toLowerCase()) && clean(value) === legacyColour,
  )
  const color = product.collection === FABRIC_COLLECTION
    ? fabricColourDisplayName(fabricSkuColour(sku) || 'Natural')
    : valueFor(['color', 'colour', '颜色']) || (legacyColourIsDimension ? '' : legacyColour)
  const width = valueFor(['width', '宽度']) || (Number(sku.width_mm) > 0 ? `${sku.width_mm}mm` : '')
  const length = valueFor(['length', '长度']) || (Number(sku.length_m) > 0 ? `${sku.length_m}m` : '')
  const weight = valueFor(['weight', 'momme', '克重', '姆米'])
  const dimensions = [width, length].filter(Boolean).join(' × ')
  const size = valueFor(['size', '尺寸', '尺码']) || [dimensions, weight].filter(Boolean).join(' · ')
  return { ...(color ? { color } : {}), ...(size ? { size } : {}) }
}
export function skuLabel(sku, product = {}) {
  return Object.values(merchantVariantAttributes(product, sku)).join(', ')
}
export function variantImage(product, sku) {
  const firstImage = images => Array.isArray(images) ? images.find(image => typeof image === 'string' && image.trim()) : null
  const skuImage = firstImage(sku.images)
  if (skuImage) return skuImage
  const attributes = skuAttributes(product, sku)
  const norm = value => typeof value === 'string' || typeof value === 'number'
    ? String(value).normalize('NFKC').trim().toLowerCase()
    : ''
  let hasFabricColourPhotos = false
  for (const attribute of product.attribute_config || []) {
    const options = attribute.options || []
    const exact = options.find(value => value && typeof value === 'object' && value.value === attributes[attribute.name])
    if (typeof exact?.image === 'string' && exact.image.trim()) return exact.image
    const isColourAttr = /^(colou?r|颜色)$/i.test(String(attribute.name || '').trim())
    if (isColourAttr) {
      const candidates = [
        attributes[attribute.name],
        sku.colour,
        typeof fabricSkuColour === 'function' ? fabricSkuColour(sku) : '',
      ].map(norm).filter(Boolean)
      if (candidates.length) {
        const fuzzy = options.find(value =>
          value && typeof value === 'object' && candidates.includes(norm(value.value)),
        )
        if (typeof fuzzy?.image === 'string' && fuzzy.image.trim()) return fuzzy.image
      }
      if (product.collection === 'silk-fabric') {
        hasFabricColourPhotos ||= options.some(value => typeof value?.image === 'string' && value.image.trim())
      }
    }
  }
  if (hasFabricColourPhotos) return null
  return firstImage(product.images) || null
}
export function structuredMpn(sku) {
  return typeof sku?.sku_code === 'string' && sku.sku_code.length <= 70 && /^[\x21-\x7e]+$/.test(sku.sku_code)
    ? sku.sku_code
    : undefined
}
export function structuredSku(sku) {
  // Legacy display codes can be long product slugs or contain spaces. Do not
  // truncate them: two different variants could then get the same identifier.
  // The stored sku_code is never rewritten; only the published identifier
  // falls back to the stable UUID.
  const valid = value => typeof value === 'string' && /^[\x21-\x7e]{1,50}$/.test(value)
  return valid(sku.sku_code) ? sku.sku_code : valid(sku.id) ? sku.id : undefined
}

// Feed-level identifiers must be unique as well as compliant. SKU codes are
// unique in the database, but an old code could equal another row's UUID. Keep
// compliant codes, otherwise use the UUID; skip only if neither is available.
export function merchantFeedIds(skus) {
  const ids = new Map()
  const reservedUuids = new Set((skus || []).map(sku => sku?.id).filter(Boolean))
  const used = new Set()
  for (const sku of skus || []) {
    if (!sku || !sku.id) continue
    const code = structuredSku({ sku_code: sku.sku_code, id: sku.id })
    let id = code === sku.sku_code && !reservedUuids.has(sku.sku_code) && !used.has(code) ? code : null
    if (!id && !used.has(sku.id)) id = structuredSku({ id: sku.id })
    if (id) { used.add(id); ids.set(sku.id, id) }
  }
  return ids
}
export function merchantSkuInStock(product, sku) {
  return product.collection === FABRIC_COLLECTION
    ? !fabricQuantityError(product, sku, 1)
    : Number(sku.stock_qty) > 0
}

function absoluteSchemaUrl(src, baseUrl) {
  if (typeof src !== 'string') return null
  const trimmed = src.trim()
  if (!trimmed) return null
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    try { return new URL(trimmed, baseUrl).href } catch { return null }
  }
  return null
}

export function productGroupSchema(product, skus, url, shippingDetails, returnPolicy, family, imageUrl = src => src, offerMarket = null) {
  const variants = validSkus(skus)
  const fixedAttributes = { ...(family?.colour ? { color: family.colour } : {}), ...(family?.size ? { size: family.size } : {}) }
  const attributes = variants.map(sku => ({ ...merchantVariantAttributes(product, sku), ...fixedAttributes }))
  const description = toPlainParagraphs(product.description).join(' ')
  const excerpt = description.length > 240 ? description.slice(0, 240).replace(/\s+\S*$/, '').trim() : description
  const variesBy = ['color', 'size'].filter(key =>
    fixedAttributes[key] || (attributes.length > 1 && attributes.every(value => value[key]) && new Set(attributes.map(value => value[key])).size > 1)
  ).map(key => `https://schema.org/${key}`)
  const marketSuffix = offerMarket?.country && offerMarket.country !== 'GB'
    ? `&market=${encodeURIComponent(offerMarket.country)}`
    : ''
  const offerCurrency = offerMarket?.currency || 'GBP'
  const formatOfferPrice = typeof offerMarket?.formatPrice === 'function'
    ? offerMarket.formatPrice
    : amount => Number(amount).toFixed(2)
  const groupName = offerMarket?.localizeName
    ? offerMarket.localizeName(family?.name || product.name)
    : (family?.name || product.name)
  const productDisplayName = offerMarket?.localizeName
    ? offerMarket.localizeName(product.name)
    : product.name
  const groupDescription = offerMarket?.localizedDescription || description
  const groupExcerpt = groupDescription.length > 240 ? groupDescription.slice(0, 240).replace(/\s+\S*$/, '').trim() : groupDescription
  return {
    '@context': 'https://schema.org', '@type': 'ProductGroup',
    ...(family ? {} : { '@id': url + '#product-group', url }),
    name: groupName, description: groupDescription,
    productGroupID: family?.id || product.id, brand: { '@type': 'Brand', name: 'One Silk Ribbon' },
    image: Array.isArray(product.images) ? product.images.map(src => absoluteSchemaUrl(imageUrl(src), url)).filter(Boolean) : [],
    ...(variesBy.length ? { variesBy } : {}),
    hasVariant: [...variants.map((s, index) => {
      const image = absoluteSchemaUrl(imageUrl(variantImage(product, s)), url)
      const rawAttributes = attributes[index]
      const variantAttributes = {
        ...(rawAttributes.color ? { color: offerMarket?.localizeColor ? offerMarket.localizeColor(rawAttributes.color) : rawAttributes.color } : {}),
        ...(rawAttributes.size ? { size: offerMarket?.localizeSize ? offerMarket.localizeSize(rawAttributes.size) : rawAttributes.size } : {}),
      }
      const label = family
        ? (family.size ? variantAttributes.color : variantAttributes.size)
        : Object.values(variantAttributes).join(', ')
      const name = [productDisplayName, label].filter(Boolean).join(' — ')
      const mpn = structuredMpn(s)
      // Large multi-colour variant groups inherit the full description from
      // ProductGroup; repeating the 240-char excerpt across 50+ variants bloats HTML.
      const variantDescription = variants.length > 10 ? name : [name, groupExcerpt].filter(Boolean).join('. ')
      const offerUrl = variantUrl(url, s) + marketSuffix
      return {
        '@type': 'Product', '@id': variantUrl(url, s) + '#product',
        name, description: variantDescription,
        sku: structuredSku(s), ...(mpn ? { mpn } : {}),
        ...variantAttributes,
        // A representative variant image is sufficient here. Repeating a
        // 31-photo gallery for every size/colour makes the HTML much larger;
        // the full gallery remains on the group and in the product UI.
        image: image ? [image] : [],
        offers: {
          '@type': 'Offer', url: offerUrl, priceCurrency: offerCurrency, price: formatOfferPrice(s.price_gbp),
          availability: merchantSkuInStock(product, s) ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
          itemCondition: 'https://schema.org/NewCondition',
          seller: { '@id': 'https://onesilkribbon.com/#organization' },
          shippingDetails, hasMerchantReturnPolicy: returnPolicy,
          ...(product.collection === 'silk-fabric'
            ? { eligibleQuantity: { '@type': 'QuantitativeValue', unitCode: 'MTR', minValue: 1, stepValue: FABRIC_METRE_STEP } }
            : {}),
        },
      }
    }), ...(family?.siblingUrls || []).map(siblingUrl => ({ '@type': 'Product', url: siblingUrl }))],
  }
}
