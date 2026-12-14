import { FABRIC_COLLECTION, fabricView, fabricSkuColour, fabricGreigeContactRequired, orderFabricSkus } from '../../../lib/fabric.js'
import { variantImage, skuAttributes } from '../../../lib/product-variants.js'
import { storefrontCopy } from '../../../lib/storefront-copy.js'

export const colourField = name => /^(colou?r|颜色)$/i.test(name?.trim())
const clean = value => String(value ?? '').trim()
const key = name => clean(name).normalize('NFKC').toLowerCase().replace(/\s+/g,' ')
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

export function presentation(product, skus = []) {
  const isFabric = product.collection === FABRIC_COLLECTION
  const selling = skus.filter(active)
  const fabric = isFabric ? fabricView(product,orderFabricSkus(product,skus)).fabric : null
  const title = storefrontCopy(product.name)
  const cover = product.images?.[0]
  const colours = fabric?.colours || []
  const hasPhotos = colours.some(c => c.image)
  const previews = fabric ? colours.map(c => ({
    label:c.name, raw:c.rawName, price:c.price,
    image:fabricGreigeContactRequired(product,c) ? '/images/fabric/greige-contact.webp' :
      c.image || (!hasPhotos && !fabric.catalogueOnly ? cover : null),
  })) : selling.filter(k => Number(k.price_gbp)>0).map((sku,i) => ({
    label:Object.values(skuAttributes(product,sku)).join(' / ') || '规格 ' + (i+1),
    price:sku.price_gbp, image:variantImage(product,sku),
  }))
  const issues = []
  if (!clean(cover)) issues.push('缺少主图')
  if (!fabric?.catalogueOnly) {
    if (!selling.length) issues.push('无启用规格')
    if (selling.some(k => !(Number(k.price_gbp)>0))) issues.push('缺少有效价格')
    if (selling.some(k => !clean(k.stock_qty) || !Number.isSafeInteger(Number(k.stock_qty)*(isFabric?10:1)) || Number(k.stock_qty)<0)) issues.push('库存异常')
  }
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
  if (title !== product.name) issues.push('前台名称不同')
  return {title, issues, previews, fabric}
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
