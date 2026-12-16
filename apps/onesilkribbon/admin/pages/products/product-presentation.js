import {
  FABRIC_COLLECTION, fabricView, fabricSkuColour, fabricGreigeContactRequired, fabricQuantityLimit,
  fabricColourNameMissing, normalizeColourName, orderFabricSkus, productIsPubliclySellable,
} from '../../../lib/fabric.js'
import { validSkus, variantImage, skuAttributes } from '../../../lib/product-variants.js'
import { storefrontCopy } from '../../../lib/storefront-copy.js'

// The database stores supplier wording, while shoppers see storefrontCopy.
const supplierTerms = ['Chazi Yanhong', 'China Red', 'Crêpe', 'Cre\u0302pe', 'Cr&ecirc;pe', 'Boutonnière']
export function supplierSearchTerms(search) {
  const query = search.trim().toLowerCase()
  if (!query) return []
  const terms = []
  for (const source of supplierTerms) {
    const displayed = storefrontCopy(source).toLowerCase()
    if (query.includes(displayed)) terms.push(query.replaceAll(displayed, source))
    else if (displayed.includes(query) && !source.toLowerCase().includes(query)) terms.push(source)
  }
  return terms
}

export const colourField = name => /^(colou?r|颜色)$/i.test(name?.trim())
const clean = value => String(value ?? '').trim()
const key = name => normalizeColourName(name)
const active = sku => sku.is_active !== false

// References remain separate even when multiple slots point to the same photo.
export function collectPhotos(product, skus) {
  const photos = new Map()
  function add(src, ref) {
    const url = clean(src)
    if (!url) return
    if (!photos.has(url)) photos.set(url, { url, refs: [] })
    photos.get(url).refs.push(ref)
  }
  product.images?.forEach((url,index) => add(url,{kind:'product',index,label:index ? '商品图 ' + (index+1) : '主图'}))
  product.attribute_config?.forEach((attr,ai) => attr.options?.forEach((o,index) =>
    add(o?.image,{kind:'option',ai,index,colour:colourField(attr.name),label:o.value || attr.name})))
  skus.forEach((sku,si) => {
    const label = Object.values(sku.attributes || {}).filter(Boolean).join(' / ') || sku.colour || '规格 ' + (si+1)
    sku.images?.forEach((url,index) => add(url,{kind:'sku',si,index,label}))
  })
  return [...photos.values()]
}

export function presentation(product, skus = [], fabricTypes = []) {
  const isFabric = product.collection === FABRIC_COLLECTION
  const selling = skus.filter(active)
  const visible = validSkus(skus).sort((a,b) => Number(a.price_gbp) - Number(b.price_gbp))
  const fabric = isFabric ? fabricView(product,orderFabricSkus(product,visible),fabricTypes).fabric : null
  const title = storefrontCopy(product.name)
  const cover = product.images?.[0]
  const colours = fabric?.colours || []
  const hasPhotos = colours.some(c => c.image)
  // The storefront sells fabric in whole-metre cuts; less than 1 m in stock is
  // already sold out there, so admin stock badges must agree.
  const fabricStock = stock => {
    const available = Number(stock) || 0
    if (available < 1) return 0
    if (fabric?.maxCutM != null && fabricQuantityLimit(available, fabric.maxCutM) < 1) return 0
    return available
  }
  const previews = fabric ? colours.map(c => ({
    label:c.name, raw:c.rawName, price:c.price, stock:fabricStock(c.stock),
    image:fabricGreigeContactRequired(product,c) ? '/images/fabric/greige-contact.webp' :
      c.image || (!hasPhotos && !fabric.catalogueOnly ? cover : null),
  })) : visible.map((sku,i) => ({
    label:Object.values(skuAttributes(product,sku)).join(' / ') || '规格 ' + (i+1),
    price:Number(sku.price_gbp), stock:Number(sku.stock_qty || 0), image:variantImage(product,sku),
  }))
  const issues = []
  if (!clean(cover)) issues.push('缺少主图')
  if (!fabric?.catalogueOnly) {
    if (!selling.length) issues.push('无启用规格')
    if (selling.some(k => !(Number(k.price_gbp)>0))) issues.push('缺少有效价格')
    if (selling.some(k => !clean(k.stock_qty) || !Number.isSafeInteger(Number(k.stock_qty)*(isFabric?10:1)) || Number(k.stock_qty)<0)) issues.push('库存异常')
  }
  // Active listings that fail the shared public-sellability predicate would be
  // absent from sitemap/collections/search/feed; surface that in the admin too.
  const listingActive = product?.is_active !== false && product?.active !== false
  if (listingActive && !productIsPubliclySellable(product, skus)) issues.push('缺少可售规格')
  const shades = new Map()
  const hexes = new Map()
  const colourOptions = product.attribute_config?.find(a => colourField(a.name))?.options || []
  const photoOptions = new Set(colourOptions.filter(o => clean(o?.image)).map(o => key(o.value)))
  if (fabric?.catalogueOnly) colours.forEach(c => shades.set(key(c.rawName),!!c.image))
  let invalidHex = false
  for (const sku of selling) {
    const shade = key(fabricSkuColour(sku))
    if (!shade) continue
    shades.set(shade,!!(shades.get(shade) || sku.images?.some(clean) || photoOptions.has(shade)))
    const hex = clean(sku.colour_hex).toLowerCase()
    if (!/^#[a-f0-9]{6}$/.test(hex)) { if (hex || isFabric) invalidHex = true; continue }
    if (!hexes.has(hex)) hexes.set(hex,new Set())
    hexes.get(hex).add(shade)
  }
  const missing = [...shades.values()].filter(v=>!v).length
  if (missing && (isFabric || shades.size>1)) issues.push('缺少 ' + missing + ' 张颜色图')
  if (invalidHex) issues.push('色值异常')
  if ([...hexes.values()].some(set => set.size>1)) issues.push('不同颜色共用色值')
  if (shades.size && isFabric && shades.size < selling.filter(k=>fabricSkuColour(k)).length) issues.push('颜色名称重复')
  if (isFabric) {
    // Match fabricPublishErrors: every active colour needs a shade, the shade
    // must be unique after the shared normalisation, and mapped colours need an
    // English display name (unmapped supplier Chinese names cannot be published).
    const colourRaws = fabric?.catalogueOnly
      ? colours.map(c => c.rawName)
      : selling.map(k => fabricSkuColour(k))
    if (colourRaws.some(raw => !clean(raw))) issues.push('缺少色号')
    if (colourRaws.some(raw => clean(raw) && fabricColourNameMissing(raw))) issues.push('颜色英文名缺失')
  }
  if (title !== product.name) issues.push('前台名称不同')
  const configured = (product.attribute_config || []).filter(attribute => clean(attribute?.name))
  if (configured.length && selling.some(sku => {
    const values = skuAttributes(product, sku)
    return configured.some(attribute => {
      const options = (attribute.options || []).map(option => clean(option?.value ?? option)).filter(Boolean)
      return !options.includes(clean(values[attribute.name]))
    })
  })) issues.push('规格与选项不一致')
  // Derive the list from the same colours and variants used by the customer preview.
  const prices = fabric?.catalogueOnly ? [fabric.cataloguePrice].filter(Boolean) : previews.map(row=>row.price)
  const summary = {
    catalogueOnly: !!fabric?.catalogueOnly,
    sku_count: previews.length,
    stock_total: Math.round(previews.reduce((sum,row)=>sum+(row.stock || 0),0)*10)/10,
    min_price: prices.length ? Math.min(...prices) : null,
    max_price: prices.length ? Math.max(...prices) : null,
  }
  return {title, issues, previews, fabric, summary}
}

export function promote(images,url) {
  return [url,...images.filter(img => clean(img)!==url)]
}

export function updatePhoto(ref, url, {setImages,setAttrConfig,setSkus}) {
  const patch = images => images.flatMap((img,i) => i!==ref.index ? [img] : url ? [url] : [])
  if (ref.kind==='product') setImages(patch)
  if (ref.kind==='option') setAttrConfig(attrs=>attrs.map((a,i)=>i!==ref.ai ? a : {
    ...a, options:a.options.map((o,j)=>j!==ref.index ? o : {...o,image:url}),
  }))
  if (ref.kind==='sku') setSkus(rows=>rows.map((k,i)=>i!==ref.si ? k : {...k,images:patch(k.images)}))
}
