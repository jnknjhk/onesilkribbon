const { storefrontCopy } = require('../lib/storefront-copy.js')
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { decodeXML } = require('entities')
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
function load(file, bindings, exported) {
  const source = read(file).replace(/^import .*$/gm, '').replace(/^export (?=const |function |async function)/gm, '')
  return new Function(...Object.keys(bindings), source + `;return ${exported}`)(...Object.values(bindings))
}

const variants = load('lib/product-variants.js', {
  FABRIC_COLLECTION: 'silk-fabric', FABRIC_METRE_STEP: 0.1, fabricQuantityError: () => null, toPlainParagraphs: text => [text],
}, '({ structuredSku, merchantFeedIds, productGroupSchema, variantImage })')
const fabric = load('lib/fabric.js', { storefrontCopy }, '({ sellablePublicProducts })')
const uuidA = '70000000-0000-4000-8000-000000000001'
const uuidB = '70000000-0000-4000-8000-000000000002'
const uuidC = '70000000-0000-4000-8000-000000000003'

test('compliant SKU codes are preserved exactly at the 50-character boundary', () => {
  const fifty = 'a'.repeat(50)
  assert.equal(variants.structuredSku({ id: uuidA, sku_code: fifty }), fifty)
  assert.equal(variants.structuredSku({ id: uuidA, sku_code: 'a' }), 'a')
  assert.equal(variants.structuredSku({ id: uuidA, sku_code: 'ribbon-7mm-10m' }), 'ribbon-7mm-10m')
})

test('over-long, spaced and non-ASCII codes fall back to the stable UUID', () => {
  for (const code of ['a'.repeat(51), 'silk ribbon', '丝带', 'x'.repeat(105)]) {
    assert.equal(variants.structuredSku({ id: uuidA, sku_code: code }), uuidA)
  }
  assert.equal(variants.structuredSku({ id: uuidA, sku_code: null }), uuidA)
})

test('feed identifiers stay unique when codes collide or equal another UUID', () => {
  const ids = variants.merchantFeedIds([
    { id: uuidA, sku_code: 'SAME' },
    { id: uuidB, sku_code: 'SAME' },
    { id: uuidC, sku_code: uuidA },
  ])
  assert.equal(ids.get(uuidA), 'SAME')
  assert.equal(ids.get(uuidB), uuidB)
  assert.equal(ids.get(uuidC), uuidC)
  assert.equal(new Set(ids.values()).size, 3)
  for (const id of ids.values()) assert.match(id, /^[\x21-\x7e]{1,50}$/)
})

function feed({ products, skus }) {
  const supabase = {
    from(table) {
      const q = {
        select: () => q,
        eq: () => q,
        in: () => q,
        order: () => q,
        gt: () => q,
        limit: async pageSize => ({ data: table === 'products' ? products : skus.slice(0, pageSize), error: null }),
        then: (resolve, reject) => Promise.resolve({
          data: table === 'products' ? products : skus, error: null,
        }).then(resolve, reject),
      }
      return q
    },
  }
  const feedBindings = {
    displayImageUrl: src => src,
    storefrontCopy,
    supabaseAdmin: supabase,
    variantUrl: (url, sku) => `${url}?sku=${encodeURIComponent(sku.id)}`,
    variantImage: () => 'https://cdn.example/ribbon.jpg',
    merchantVariantAttributes: () => ({ color: 'Pink' }),
    merchantFeedIds: variants.merchantFeedIds,
    skuLabel: () => 'Pink',
    merchantSkuInStock: () => true,
    readFineSilkFamily: async () => null,
    readWoodSpoolFamily: async () => null,
    readVintageCrinkleFamily: async () => null,
    toPlainParagraphs: text => [text],
    sellablePublicProducts: fabric.sellablePublicProducts,
  }
  const sharedFeed = load('lib/google-feed.js', feedBindings, '({ buildFeedXml, emptyFeedResponse, readFeedActiveProducts, readFeedActiveSkus })')
  const GET = load('app/api/google-feed/route.js', { ...feedBindings, ...sharedFeed }, 'GET')
  return GET()
}

test('feed g:id keeps compliant codes, replaces over-long ones, stays unique and maps to structured data', async () => {
  const products = [{
    id: '80000000-0000-4000-8000-000000000001', name: 'Ribbon', slug: 'ribbon',
    collection: 'fine-silk-ribbons', description: 'Silk', images: ['https://cdn.example/ribbon.jpg'],
    attribute_config: [], specifications: [], is_active: true,
  }]
  const skus = [
    { id: uuidA, product_id: products[0].id, sku_code: 'ribbon-7mm-10m', colour: 'Pink', price_gbp: 10, stock_qty: 2, images: [], attributes: {}, is_active: true },
    { id: uuidB, product_id: products[0].id, sku_code: 'x'.repeat(105), colour: 'Pink', price_gbp: 10, stock_qty: 2, images: [], attributes: {}, is_active: true },
  ]
  const quotedId = 'r'.repeat(47) + '"'
  skus.push({ ...skus[0], id: uuidC, sku_code: quotedId })
  const xml = await (await feed({ products, skus })).text()
  const ids = [...xml.matchAll(/<g:id>(.*?)<\/g:id>/g)].map(match => decodeXML(match[1]))
  assert.deepEqual(ids, ['ribbon-7mm-10m', uuidB, quotedId])
  assert.ok(xml.includes('<g:id>' + 'r'.repeat(47) + '&quot;</g:id>'))
  assert.equal(new Set(ids).size, 3)
  for (const id of ids) assert.ok(id.length >= 1 && id.length <= 50)
  // A 105-character MPN is omitted rather than publishing an invalid value.
  assert.equal((xml.match(/<g:mpn>/g) || []).length, 2)
  assert.match(xml, /<g:mpn>ribbon-7mm-10m<\/g:mpn>/)

  // Structured data uses the same identifier for the already-compliant SKU.
  const group = variants.productGroupSchema(products[0], skus, 'https://onesilkribbon.com/collections/fine-silk-ribbons/ribbon')
  assert.equal(group.hasVariant[0].sku, 'ribbon-7mm-10m')
  assert.equal(group.hasVariant[1].sku, uuidB)
})

test('the feed never publishes duplicate g:id values', async () => {
  const products = [{
    id: '80000000-0000-4000-8000-000000000002', name: 'Ribbon', slug: 'ribbon-2',
    collection: 'fine-silk-ribbons', description: 'Silk', images: ['https://cdn.example/ribbon.jpg'],
    attribute_config: [], specifications: [], is_active: true,
  }]
  const skus = [
    { id: uuidA, product_id: products[0].id, sku_code: 'DUPLICATE', colour: 'Pink', price_gbp: 10, stock_qty: 1, images: [], attributes: {}, is_active: true },
    { id: uuidB, product_id: products[0].id, sku_code: 'DUPLICATE', colour: 'Pink', price_gbp: 10, stock_qty: 1, images: [], attributes: {}, is_active: true },
  ]
  const xml = await (await feed({ products, skus })).text()
  const ids = [...xml.matchAll(/<g:id>(.*?)<\/g:id>/g)].map(match => match[1])
  assert.equal(ids.length, 2)
  assert.equal(new Set(ids).size, 2)
})

test('feed declares missing identifiers and Google taxonomy for ribbons, fabric and studio tools', async () => {
  const ribbonProduct = {
    id: '80000000-0000-4000-8000-000000000011', name: 'Hand-Frayed Ribbon', slug: 'hand-frayed-ribbon',
    collection: 'hand-frayed-silk-ribbons', description: 'Silk', images: ['https://cdn.example/ribbon.jpg'],
    attribute_config: [], specifications: [], is_active: true,
  }
  const ribbonSku = { id: uuidA, product_id: ribbonProduct.id, sku_code: 'ribbon-1', colour: 'Pink', price_gbp: 10, stock_qty: 2, images: [], attributes: {}, is_active: true }
  const ribbonXml = await (await feed({ products: [ribbonProduct], skus: [ribbonSku] })).text()
  assert.match(ribbonXml, /<g:identifier_exists>false<\/g:identifier_exists>/)
  assert.match(ribbonXml, /<g:google_product_category>505412<\/g:google_product_category>/)
  assert.match(ribbonXml, /<g:product_type>Silk Ribbons &gt; Hand-Frayed Silk Ribbons<\/g:product_type>/)

  const fabricProduct = {
    id: '80000000-0000-4000-8000-000000000012', name: 'Crepe Satin · 19 Momme · 114 cm', slug: 'crepe-satin-19-momme-114-cm',
    collection: 'silk-fabric', description: 'Silk', images: ['https://cdn.example/fabric.jpg'],
    attribute_config: [{ name: 'Colour', options: [{ value: '孔雀蓝' }] }],
    specifications: [{ key: 'Fabric type', value: 'Crêpe Satin' }, { key: 'Weight', value: '19 momme' }, { key: 'Width', value: '114 cm' }],
    is_active: true,
  }
  const fabricSku = { id: uuidB, product_id: fabricProduct.id, sku_code: 'fabric-1', colour: '孔雀蓝', price_gbp: 21.99, stock_qty: 10, images: [], attributes: {}, is_active: true }
  const fabricXml = await (await feed({ products: [fabricProduct], skus: [fabricSku] })).text()
  assert.match(fabricXml, /<g:identifier_exists>false<\/g:identifier_exists>/)
  assert.match(fabricXml, /<g:google_product_category>47<\/g:google_product_category>/)
  assert.match(fabricXml, /<g:product_type>Silk Fabric &gt; Crepe Satin<\/g:product_type>/)

  const toolProduct = {
    ...ribbonProduct, id: '80000000-0000-4000-8000-000000000013', collection: 'studio-tools', slug: 'spool', name: 'Spool',
  }
  const toolSku = { ...ribbonSku, id: uuidC, product_id: toolProduct.id, sku_code: 'tool-1' }
  const toolXml = await (await feed({ products: [toolProduct], skus: [toolSku] })).text()
  assert.match(toolXml, /<g:identifier_exists>false<\/g:identifier_exists>/)
  assert.match(toolXml, /<g:product_type>Studio Tools &gt; Wooden Spools &amp; Embroidery Frames<\/g:product_type>/)
  assert.match(toolXml, /<g:google_product_category>6154<\/g:google_product_category>/, 'wooden spools use the Thread & Yarn Spools taxonomy category')

  const hoopProduct = {
    ...ribbonProduct, id: '80000000-0000-4000-8000-000000000014', collection: 'studio-tools', slug: 'adjustable-beechwood-embroidery-hoop', name: 'Adjustable Beechwood Embroidery Hoop',
  }
  const hoopXml = await (await feed({ products: [hoopProduct], skus: [{ ...ribbonSku, id: uuidC, product_id: hoopProduct.id, sku_code: 'hoop-1' }] })).text()
  assert.match(hoopXml, /<g:google_product_category>6158<\/g:google_product_category>/, 'embroidery hoops use Frames, Hoops & Stretchers')

  const broochProduct = {
    ...ribbonProduct, id: '80000000-0000-4000-8000-000000000015', collection: 'handcrafted-adornments', slug: 'blue-morning-glory-brooch', name: 'Blue Morning Glory Brooch',
  }
  const broochXml = await (await feed({ products: [broochProduct], skus: [{ ...ribbonSku, id: uuidC, product_id: broochProduct.id, sku_code: 'brooch-1' }] })).text()
  assert.match(broochXml, /<g:google_product_category>197<\/g:google_product_category>/, 'brooches use Brooches & Lapel Pins')
})
