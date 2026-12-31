const { storefrontCopy, storefrontProduct } = require('../lib/storefront-copy.js')
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')
const load = source => import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'))
const helper = import('../lib/product-variants.js')
const fabricLib = import('../lib/fabric.js')
const seoMeta = import('../lib/seo-meta.js')
const product = { id: 'product-1', name: 'Ribbon', slug: 'ribbon', collection: 'fine-silk-ribbons', images: ['https://example.org/ribbon.jpg'] }
const skus = [
  { id: 'sku-1', sku_code: 'R1', colour: 'Gold', width_mm: 5, length_m: 1, price_gbp: 3, stock_qty: 2 },
  { id: 'sku-2', sku_code: 'R2', colour: 'Gold', width_mm: 5, length_m: 10, price_gbp: 25, stock_qty: 0, images: ['https://example.org/long.jpg'] },
]

test('variant URLs and initial selection identify the exact SKU, including out-of-stock variants', async () => {
  const { variantUrl, selectInitialSku } = await helper
  assert.equal(variantUrl('https://example.org/ribbon', skus[1]), 'https://example.org/ribbon?sku=sku-2')
  assert.equal(selectInitialSku(skus, 'sku-2'), skus[1])
  assert.equal(selectInitialSku(skus, 'another-product-sku'), skus[0])
  assert.equal(selectInitialSku([], 'sku-2'), null)
})

test('changing length selects the right SKU and impossible combinations cannot keep a stale SKU', async () => {
  const { skuAttributes, matchSku } = await helper
  assert.deepEqual(skuAttributes(product, skus[1]), { Colour: 'Gold', Width: '5mm', Length: '10m' })
  assert.equal(matchSku(product, skus, { Colour: 'Gold', Width: '5mm', Length: '10m' }, skus[0]), skus[1])
  assert.equal(matchSku(product, skus, { Width: '99mm' }, skus[0]), null)
  const custom = { ...product, attribute_config: [{ name: 'Size' }] }
  const customSku = { ...skus[0], attributes: { Size: 'Small' } }
  assert.deepEqual(skuAttributes(custom, customSku), { Size: 'Small' })
  assert.equal(matchSku(custom, [customSku], { Size: 'Small' }, customSku), customSku)
})

test('ProductGroup offers preserve per-SKU prices, images and stock without fabricated policies', async () => {
  const { productGroupSchema } = await helper
  const schema = productGroupSchema(product, [...skus, { id: 'invalid', price_gbp: 0 }, { id: 'disabled', price_gbp: 1, is_active: false }], 'https://example.org/ribbon')
  assert.equal(schema['@type'], 'ProductGroup')
  assert.equal(schema.hasVariant.length, 2)
  assert.equal(schema.hasVariant[1].offers['@type'], 'Offer')
  assert.equal(schema.hasVariant[1].offers.price, '25.00')
  assert.equal(schema.hasVariant[1].offers.availability, 'https://schema.org/OutOfStock')
  assert.equal(schema.hasVariant[1].offers.url, 'https://example.org/ribbon?sku=sku-2')
  assert.deepEqual(schema.hasVariant[1].image, skus[1].images)
  assert.doesNotMatch(JSON.stringify(schema), /merchantReturnDays|priceValidUntil|Mulberry Silk|AggregateOffer/)
})

test('legacy oversized, whitespace and invalid SKU codes fall back to existing unique IDs without truncation', async () => {
  const { productGroupSchema, structuredSku } = await helper
  const prefix = 'r'.repeat(50)
  const legacy = [
    { ...skus[0], id: '5dcb4fd8-4601-4000-8000-000000000001', sku_code: prefix + '-one' },
    { ...skus[1], id: '5dcb4fd8-4601-4000-8000-000000000002', sku_code: prefix + '-two' },
    { ...skus[0], id: '5dcb4fd8-4601-4000-8000-000000000003', sku_code: 'cinnamon-rose-0.5"-1 Yard' },
  ]
  const before = JSON.stringify(legacy)
  const group = productGroupSchema(product, legacy, 'https://example.org/ribbon')
  assert.deepEqual(group.hasVariant.map(v => v.sku), legacy.map(s => s.id))
  assert.equal(new Set(group.hasVariant.map(v => v.sku)).size, 3)
  assert.deepEqual(group.hasVariant.map(v => v.offers.url), legacy.map(s => `https://example.org/ribbon?sku=${s.id}`))
  assert.deepEqual(group.hasVariant.map(v => v.offers.price), ['3.00', '25.00', '3.00'])
  assert.equal(JSON.stringify(legacy), before, 'stored codes and purchasing records are not rewritten')
  assert.equal(structuredSku({ ...skus[0], sku_code: prefix }), prefix)
  for (const sku_code of ['', ' leading', 'line\nbreak', 'zero\u0000byte', '\ud800']) {
    assert.equal(structuredSku({ ...skus[0], sku_code }), skus[0].id)
  }
  assert.equal(structuredSku({ id: 'also invalid', sku_code: prefix + 'x' }), undefined)
})

test('the seller links to the real organization policy without invented return terms or reviews', async () => {
  const { productGroupSchema } = await helper
  const { CHECKOUT_COUNTRIES } = await import('../lib/checkout-countries.js')
  const layout = read('app/layout.jsx')
  const block = layout.slice(layout.indexOf('const organizationSchema ='), layout.indexOf('export const metadata'))
  const graph = new Function('CHECKOUT_COUNTRIES', block + '; return organizationSchema')(CHECKOUT_COUNTRIES)['@graph']
  const organization = graph.find(item => item['@type'] === 'Organization')
  assert.equal(organization.areaServed.length, 60)
  assert.deepEqual(organization.hasMerchantReturnPolicy, {
    '@type': 'MerchantReturnPolicy', merchantReturnLink: 'https://onesilkribbon.com/shipping-returns',
  })
  const group = productGroupSchema(product, skus, 'https://example.org/ribbon')
  assert.equal(group.hasVariant[0].offers.seller['@id'], organization['@id'])
  assert.equal(group.hasVariant[0].offers.hasMerchantReturnPolicy, undefined, 'no incomplete policy overrides the organization')
  assert.doesNotMatch(JSON.stringify([organization, group]), /merchantReturnDays|MerchantReturnUnlimitedWindow|MerchantReturnNotPermitted|aggregateRating|"review"/)
})

test('confirmed standard catalogue returns reach every offer with a finite window and customer-paid postage', async () => {
  const { productReturnPolicy, STANDARD_RETURN_DAYS } = await load(read('lib/merchant-return-policy.js'))
  const { productGroupSchema } = await helper
  assert.equal(STANDARD_RETURN_DAYS, 14)
  for (const collection of ['fine-silk-ribbons', 'hand-frayed-silk-ribbons', 'vintage-inspired-ribbons', 'studio-tools', 'handcrafted-adornments']) {
    const policy = productReturnPolicy()
    const group = productGroupSchema({ ...product, collection }, skus, 'https://example.org/ribbon', undefined, policy)
    for (const variant of group.hasVariant) {
      const actual = variant.offers.hasMerchantReturnPolicy
      assert.equal(actual['@type'], 'MerchantReturnPolicy', collection)
      assert.equal(actual.applicableCountry, 'GB', collection)
      assert.equal(actual.returnPolicyCategory, 'https://schema.org/MerchantReturnFiniteReturnWindow', collection)
      assert.equal(actual.merchantReturnDays, 14, collection)
      assert.equal(actual.returnMethod, 'https://schema.org/ReturnByMail', collection)
      assert.equal(actual.returnFees, 'https://schema.org/ReturnFeesCustomerResponsibility', collection)
      assert.equal(actual.returnShippingFeesAmount, undefined, 'customer buys postage; no invented fee')
    }
    assert.deepEqual(group.hasVariant.map(v => v.offers.price), ['3.00', '25.00'])
    assert.doesNotMatch(JSON.stringify(group), /MerchantReturnNotPermitted|MerchantReturnUnlimitedWindow|aggregateRating|"review"/)
  }
})

let feedModuleVersion = 0
async function feedXml(feedProduct, feedSkus, family = null, spoolFamily = null, vintageFamily = null) {
  const variants = await helper
  globalThis.__seoVariants = variants
  globalThis.__seoFabric = {
    fabricSkuColour: (await fabricLib).fabricSkuColour,
    sellablePublicProducts: (await fabricLib).sellablePublicProducts,
  }
  globalThis.__seoMeta = await seoMeta
  globalThis.__storefrontCopy = storefrontCopy
  globalThis.__seoFamily = family
  globalThis.__seoSpoolFamily = spoolFamily
  globalThis.__seoVintageFamily = vintageFamily
  const byId = feedSkus.map(s => ({ ...s, product_id: feedProduct.id })).sort((a, b) => a.id.localeCompare(b.id))
  globalThis.__seoDb = { from: table => ({ select: () => ({
    eq: async () => ({ data: [feedProduct] }),
    in: () => ({ eq: () => ({ order: () => ({ limit: size => ({
      then: resolve => resolve({ data: byId.slice(0, size) }),
      gt: async (_column, cursor) => ({ data: byId.filter(sku => sku.id > cursor).slice(0, size) }),
    }) }) }) }),
  }) }) }
  try {
    const sharedFeed = read('lib/google-feed.js')
      .replace("import { storefrontCopy } from '@/lib/storefront-copy'", 'const storefrontCopy = globalThis.__storefrontCopy')
      .replace("import { toPlainParagraphs } from '@/lib/seo-meta'", 'const { toPlainParagraphs } = globalThis.__seoMeta')
      .replace("import { displayImageUrl } from '@/lib/display-image'", 'const displayImageUrl = src => src')
      .replace("import { fabricSkuColour, sellablePublicProducts } from '@/lib/fabric'", 'const { fabricSkuColour, sellablePublicProducts } = globalThis.__seoFabric')
      .replace("import { variantUrl, variantImage, merchantVariantAttributes, merchantFeedIds, skuLabel, merchantSkuInStock } from '@/lib/product-variants'", 'const { variantUrl, variantImage, merchantVariantAttributes, merchantFeedIds, skuLabel, merchantSkuInStock } = globalThis.__seoVariants')
      .replace(/^export /gm, '')
    const source = read('app/api/google-feed/route.js')
      .replace("import { supabaseAdmin } from '@osr/core/lib/supabase'", 'const supabaseAdmin = globalThis.__seoDb')
      .replace("import { readFineSilkFamily } from '@/lib/fine-silk-ribbons'", 'const readFineSilkFamily = async () => globalThis.__seoFamily')
      .replace("import { readWoodSpoolFamily } from '@/lib/wooden-spools'", 'const readWoodSpoolFamily = async () => globalThis.__seoSpoolFamily')
      .replace("import { readVintageCrinkleFamily } from '@/lib/vintage-crinkle-ribbons'", 'const readVintageCrinkleFamily = async () => globalThis.__seoVintageFamily')
      .replace(/^import .*from '@\/lib\/google-feed'$/m, sharedFeed)
    const { GET } = await load(`${source}\n// isolated fixture ${++feedModuleVersion}`)
    const response = await GET()
    assert.equal(response.status, 200)
    return await response.text()
  } finally { delete globalThis.__seoDb; delete globalThis.__seoVariants; delete globalThis.__seoFabric; delete globalThis.__seoMeta; delete globalThis.__seoFamily; delete globalThis.__seoSpoolFamily; delete globalThis.__seoVintageFamily; delete globalThis.__storefrontCopy }
}

test('feed advertises matching variant URLs, sizes and prices', async () => {
  const xml = await feedXml(product, skus)
  assert.match(xml, /\?sku=sku-1<\/link>/)
  assert.match(xml, /\?sku=sku-2<\/link>/)
  assert.match(xml, /<g:price>25.00 GBP<\/g:price>/)
  assert.match(xml, /<g:size>5mm × 10m<\/g:size>/)
})

test('split vintage crinkle colours share one ProductGroup and Google feed item_group_id', async () => {
  const vintageProduct = {
    id: 'v-black',
    name: 'Black 10mm Vintage Crinkle Silk Ribbon',
    slug: 'vintage-crinkle-silk-ribbon-black',
    description: '10mm hand-distressed mulberry silk ribbon on a wooden spool.',
    collection: 'vintage-inspired-ribbons',
    images: ['https://onesilkribbon.com/storage/v1/object/public/media/product/vintage.jpg'],
    attribute_config: [],
    specifications: [],
  }
  const vintageSku = {
    id: '31eb903f-50e2-47de-bd98-3cc477e1f632',
    sku_code: 'vintage-black-10mm',
    colour: 'Black',
    width_mm: null,
    length_m: null,
    price_gbp: 19.9,
    stock_qty: 99,
    images: [],
    attributes: {},
  }
  const vintageFamily = {
    id: 'c1dd69fd-2262-4dc3-9fd9-5f25397d228e',
    name: '10mm Vintage Crinkle Silk Ribbon on Wooden Spool',
    colours: { 'v-black': 'Black', 'v-berry': 'Berry Red' },
  }
  const xml = await feedXml(vintageProduct, [vintageSku], null, null, vintageFamily)
  assert.ok(xml.includes('<g:item_group_id>c1dd69fd-2262-4dc3-9fd9-5f25397d228e</g:item_group_id>'))
  assert.ok(xml.includes('<g:color>Black</g:color>'))
  assert.ok(xml.includes('<title>Black 10mm Vintage Crinkle Silk Ribbon</title>'))
  assert.ok(xml.includes('vintage-crinkle-silk-ribbon-black?sku=31eb903f-50e2-47de-bd98-3cc477e1f632</link>'))

  const { productGroupSchema } = await helper
  const group = productGroupSchema(
    vintageProduct,
    [vintageSku],
    'https://onesilkribbon.com/collections/vintage-inspired-ribbons/vintage-crinkle-silk-ribbon-black',
    undefined,
    undefined,
    {
      id: vintageFamily.id,
      name: vintageFamily.name,
      colour: 'Black',
      siblingUrls: ['https://onesilkribbon.com/collections/vintage-inspired-ribbons/vintage-crinkle-silk-ribbon-berry-red?sku=berry'],
    },
  )
  assert.equal(group.productGroupID, 'c1dd69fd-2262-4dc3-9fd9-5f25397d228e')
  assert.deepEqual(group.variesBy, ['https://schema.org/color'])
  assert.equal(group.hasVariant.length, 2)
  assert.equal(group.hasVariant[0].color, 'Black')
  assert.equal(group.hasVariant[1].url, 'https://onesilkribbon.com/collections/vintage-inspired-ribbons/vintage-crinkle-silk-ribbon-berry-red?sku=berry')
})

test('fabric feed items declare a one-metre unit price', async () => {
  const fabricProduct = { ...product, id: 'fabric-1', name: 'Silk Crêpe de Chine', description: '<p>Soft &amp; lustrous.</p><p>Light &amp;nbsp; drape &eacute;cru.</p>', slug: 'silk-crepe-de-chine', collection: 'silk-fabric' }
  const fabricSku = { ...skus[0], id: 'fabric-sku', sku_code: 'F1', colour: '03#特黑色', width_mm: null, length_m: null, price_gbp: 28, stock_qty: 10 }
  const xml = await feedXml(fabricProduct, [fabricSku])
  assert.match(xml, /<g:price>28.00 GBP<\/g:price>/)
  assert.match(xml, /<g:unit_pricing_measure>1 m<\/g:unit_pricing_measure>/)
  assert.match(xml, /<g:unit_pricing_base_measure>1 m<\/g:unit_pricing_base_measure>/)
  assert.ok(xml.includes('<g:color>Jet Black</g:color>'))
  assert.ok(xml.includes('<g:description>Soft &amp; lustrous. Light drape écru.</g:description>'))
  const { productGroupSchema } = await helper
  const group = productGroupSchema(fabricProduct, [fabricSku], 'https://example.org/fabric')
  assert.equal(group.hasVariant[0].color, 'Jet Black')
  assert.equal(group.description, 'Soft & lustrous. Light drape écru.')
})

test('imported fabric summaries use real specifications and keep original merchant copy', async () => {
  const { fabricProductMetaDescription } = await seoMeta
  const chiffon = { collection: 'silk-fabric', name: 'Chiffon', description: 'Chiffon fabric. Browse its catalogue colour options.', specifications: { 'Fabric type': 'Chiffon', Weight: '5 momme', Width: '114 cm' } }
  assert.match(fabricProductMetaDescription(chiffon), /5 momme, 114 cm.*sheer finish/)
  assert.equal(fabricProductMetaDescription({ ...chiffon, description: 'Silk chiffon with a fine grain.' }), '')
  assert.equal(fabricProductMetaDescription({ ...chiffon, collection: 'fine-silk-ribbons' }), '')
})

test('feed emits all active SKU pages beyond the REST response cap', async () => {
  const manySkus = Array.from({ length: 1040 }, (_, index) => ({ ...skus[0], id: `sku-${String(index).padStart(4, '0')}` }))
  const xml = await feedXml(product, manySkus)
  assert.equal((xml.match(/<item>/g) || []).length, 1040)
  assert.match(xml, /\?sku=sku-1039<\/link>/)
})

test('split colours keep the former merchant group and give each available SKU its new landing page', async () => {
  const { productGroupSchema } = await helper
  const colourProduct = { ...product, name: 'Gold Mulberry Silk Ribbon', slug: 'mulberry-silk-ribbon-gold' }
  const path = `https://onesilkribbon.com/collections/fine-silk-ribbons/${colourProduct.slug}`
  const sibling = 'https://onesilkribbon.com/collections/fine-silk-ribbons/mulberry-silk-ribbon-pink?sku=pink'
  const family = { id: 'original-group', name: 'Mulberry Silk Ribbon', colour: 'Gold', colours: { [colourProduct.id]: 'Gold' }, siblingUrls: [sibling] }
  const schema = productGroupSchema(colourProduct, skus, path, undefined, undefined, family)
  assert.equal(schema.productGroupID, family.id)
  assert.equal(schema.url, undefined)
  assert.equal(schema.hasVariant[0].offers.url, `${path}?sku=sku-1`)
  assert.deepEqual(schema.hasVariant.at(-1), { '@type': 'Product', url: sibling })
  const xml = await feedXml(colourProduct, skus, family)
  assert.match(xml, /<g:item_group_id>original-group<\/g:item_group_id>/)
  assert.match(xml, /<g:id>R1<\/g:id>/)
  assert.match(xml, /<g:color>Gold<\/g:color>/)
  assert.ok(xml.includes(`${path}?sku=sku-1`))
})

test('wooden spool size pages keep the original group, fixed size and both selectable finishes', async () => {
  const { productGroupSchema } = await helper
  const spool = { ...product, collection: 'studio-tools', name: 'Artisan Wooden Ribbon Spool – 2.3 × 3 cm', slug: 'artisan-wooden-spool-2-3-x-3cm' }
  const variants = ['Espresso', 'Original Wood'].map((colour, index) => ({ ...skus[index], colour, length_m: null, width_mm: null }))
  const url = `https://onesilkribbon.com/collections/studio-tools/${spool.slug}`
  const family = { id: 'old-spool-group', size: '2.3cm*3cm', sizes: { [spool.id]: '2.3cm*3cm' } }
  const schema = productGroupSchema(spool, variants, url, undefined, undefined, family)
  assert.deepEqual(schema.variesBy, ['https://schema.org/color', 'https://schema.org/size'])
  assert.deepEqual(schema.hasVariant.map(variant => [variant.color, variant.size]), [['Espresso', family.size], ['Original Wood', family.size]])
  const xml = await feedXml(spool, variants, null, family)
  assert.match(xml, /<g:item_group_id>old-spool-group<\/g:item_group_id>/)
  assert.match(xml, /<g:size>2\.3cm\*3cm<\/g:size>/)
  assert.match(xml, /<g:color>Espresso<\/g:color>/)
  assert.ok(xml.includes(`${url}?sku=sku-1`))
})

test('custom COLOR and WIDTH variants expose the missing merchant fields in both JSON-LD and feed', async () => {
  const { productGroupSchema } = await helper
  const customProduct = { ...product, description: '<p>Pure silk ribbon for embroidery.</p>', attribute_config: [{ name: 'COLOR' }, { name: 'WIDTH' }] }
  const variants = [
    { ...skus[0], colour: '默认', width_mm: null, length_m: null, attributes: { COLOR: 'Peach Sorbet', WIDTH: '2mm' } },
    { ...skus[1], colour: '默认', width_mm: null, length_m: null, attributes: { COLOR: 'Berry Red', WIDTH: '13mm' } },
  ]
  const group = productGroupSchema(customProduct, variants, 'https://example.org/ribbon')
  assert.deepEqual(group.variesBy, ['https://schema.org/color', 'https://schema.org/size'])
  assert.deepEqual(group.hasVariant.map(v => [v.color, v.size]), [['Peach Sorbet', '2mm'], ['Berry Red', '13mm']])
  assert.match(group.hasVariant[0].name, /Peach Sorbet, 2mm/)
  assert.match(group.hasVariant[1].description, /Berry Red, 13mm.*Pure silk ribbon for embroidery\./)
  assert.equal(group.hasVariant[1].offers.price, '25.00')
  assert.equal(group.hasVariant[1].offers.availability, 'https://schema.org/OutOfStock')
  const xml = await feedXml(customProduct, variants)
  assert.match(xml, /<g:color>Peach Sorbet<\/g:color>/)
  assert.match(xml, /<g:size>13mm<\/g:size>/)
  assert.match(xml, /<title>Ribbon - Berry Red, 13mm<\/title>/)
})

test('merchant attributes prefer displayed custom values, support Chinese names and omit unknown dimensions', async () => {
  const { merchantVariantAttributes, productGroupSchema } = await helper
  const custom = { ...product, attribute_config: [{ name: 'Colour' }] }
  assert.deepEqual(merchantVariantAttributes(custom, { ...skus[0], attributes: { Colour: 'Blue', WIDTH: '7mm', LENGTH: '1.5m' } }), { color: 'Blue', size: '7mm × 1.5m' })
  assert.deepEqual(merchantVariantAttributes(custom, { colour: '默认', attributes: { 颜色: 'Red', 尺寸: 'Small & narrow' } }), { color: 'Red', size: 'Small & narrow' })
  assert.deepEqual(merchantVariantAttributes(custom, { colour: '默认', attributes: { Finish: 'Satin' } }), {})
  const incomplete = productGroupSchema(custom, [
    { ...skus[0], width_mm: null, length_m: null, attributes: { Colour: 'Blue' } },
    { ...skus[1], attributes: { Colour: 'Red', Size: 'Small' } },
  ], 'https://example.org/ribbon')
  assert.deepEqual(incomplete.variesBy, ['https://schema.org/color'], 'do not require a missing or invented size')
  assert.equal(incomplete.hasVariant[0].size, undefined)
})

test('utility routes have noindex and remain crawlable to expose that directive', async () => {
  for (const route of ['account', 'checkout', 'order-confirmed', 'track-order', 'admin-login', 'auth']) {
    const source = read(`app/${route}/layout.jsx`).replace(/export default[\s\S]*/, '')
    const { metadata } = await load(source)
    assert.equal(metadata.robots.index, false, route)
  }
  const { default: robots } = await load(read('app/robots.js'))
  const rules = robots().rules[0]
  assert.deepEqual(rules.disallow, ['/api/'])
  assert.ok(rules.allow.includes('/'), 'the storefront stays crawlable')
  assert.ok(rules.allow.includes('/api/google-feed'), 'the Merchant Center feed is explicitly crawlable')
  assert.doesNotMatch(read('app/collections/[slug]/[productSlug]/page.jsx'), /AggregateOffer/)
})

test('large variant groups keep all offers but avoid duplicating the full photo gallery in every variant', async () => {
  const { productGroupSchema } = await helper
  const images = Array.from({ length: 30 }, (_, i) => `https://example.org/catalog/fine-silk-ribbon/high-resolution-studio-photograph-${i}.jpg`)
  const variants = Array.from({ length: 145 }, (_, i) => ({ ...skus[0], id: `sku-${i}`, price_gbp: 5.9 + i, images: i === 0 ? ['https://example.org/variant.jpg', 'https://example.org/variant-detail.jpg'] : [] }))
  const group = productGroupSchema({ ...product, images }, variants, 'https://example.org/ribbon')
  assert.equal(group.hasVariant.length, 145)
  assert.deepEqual(group.image, images, 'the group still exposes the full gallery')
  assert.deepEqual(group.hasVariant[0].image, ['https://example.org/variant.jpg'])
  assert.deepEqual(group.hasVariant[1].image, [images[0]])
  assert.deepEqual(group.hasVariant.map(v => v.offers.price), variants.map(v => Number(v.price_gbp).toFixed(2)))
  const repeated = { ...group, hasVariant: group.hasVariant.map(v => ({ ...v, image: images })) }
  assert.ok(Buffer.byteLength(JSON.stringify(group)) < Buffer.byteLength(JSON.stringify(repeated)) * 0.5)
})

test('product metadata stays canonical and uses the default gallery photo regardless of SKU query', async () => {
  const source = read('app/collections/[slug]/[productSlug]/page.jsx').replace(/\r\n/g, '\n')
  const metadata = source.slice(source.indexOf('export async function generateMetadata'), source.indexOf('// ── 服务端渲染'))
    .replace(/^export /, '')
  assert.doesNotMatch(metadata, /searchParams/)
  let reads = 0
  const generate = new Function('getProduct', 'getProductSkus', 'fineSilkColourNote', 'handFrayedColourNote',
    'vintageCrinkleColourNote', 'buildMetaDescription', 'fabricProductMetaDescription', metadata + '\nreturn generateMetadata')(
    async () => product,
    async () => { reads++; return skus },
    () => '', () => '', () => '', () => 'Description', () => '',
  )
  const params = Promise.resolve({ productSlug: 'ribbon' })
  const canonical = '/collections/fine-silk-ribbons/ribbon'
  const base = await generate({ params })
  assert.equal(reads, 0)
  assert.equal(base.openGraph.images[0].url, product.images[0])
  const variant = await generate({ params, searchParams: Promise.resolve({ sku: skus[1].id }) })
  assert.equal(variant.alternates.canonical, canonical)
  assert.equal(variant.openGraph.images[0].url, product.images[0])
  assert.equal(variant.twitter.images[0], product.images[0])
  const unknown = await generate({ params, searchParams: Promise.resolve({ sku: 'unknown' }) })
  assert.equal(unknown.openGraph.images[0].url, product.images[0])
})

test('a product query failure is an error, while a genuinely absent product remains not found', async () => {
  const source = read('app/collections/[slug]/[productSlug]/page.jsx').replace(/\r\n/g, '\n')
  const query = source.slice(source.indexOf('const getProduct = cache'), source.indexOf('\n\nconst getCachedProductSkus'))
  const run = result => new Function('cache', 'unstable_cache', 'productCacheOptions', 'supabaseServer', 'storefrontProduct', query + '; return getProduct')(
    fn => fn,
    fn => fn,
    {},
    { from: () => ({ select() { return this }, eq() { return this }, maybeSingle: async () => result }) },
    storefrontProduct,
  )('ribbon')
  await assert.rejects(run({ data: null, error: { message: 'Network unavailable' } }), /Unable to load product/)
  assert.equal(await run({ data: null, error: null }), null)
  assert.deepEqual(await run({ data: product, error: null }), product)
})

test('a journal query outage cannot turn a published article into a false 404', async () => {
  const source = read('app/journal/[slug]/page.jsx').replace(/\r\n/g, '\n')
  const start = source.indexOf('const getPost = cache')
  const query = source.slice(start, source.indexOf('\n})', start) + 3)
  const run = result => new Function('cache', 'supabaseServer', query + '; return getPost')(
    fn => fn,
    { from: () => ({ select() { return this }, eq() { return this }, maybeSingle: async () => result }) },
  )('bridal-guide')
  await assert.rejects(run({ data: null, error: { message: 'Network unavailable' } }), /Unable to load journal article/)
  assert.equal(await run({ data: null, error: null }), null)
  assert.deepEqual(await run({ data: { title: 'Published guide' }, error: null }), { title: 'Published guide' })
})

test('representative variant images match the selected colour before falling back to the general gallery', async () => {
  const { variantImage, productGroupSchema } = await helper
  const custom = { ...product, attribute_config: [{ name: 'Colour', options: [{ value: 'Blue', image: 'https://example.org/blue.jpg' }, { value: 'Red', image: 'https://example.org/red.jpg' }] }] }
  const blue = { ...skus[0], attributes: { Colour: 'Blue' }, images: [] }
  assert.equal(variantImage(custom, blue), 'https://example.org/blue.jpg')
  assert.equal(variantImage(custom, { ...blue, images: ['https://example.org/sku.jpg'] }), 'https://example.org/sku.jpg')
  assert.equal(variantImage(custom, { ...blue, attributes: { Colour: 'Unknown' } }), product.images[0])
  assert.equal(variantImage({ ...custom, collection: 'silk-fabric' }, { ...blue, attributes: { Colour: 'Unknown' } }), null)
  assert.equal(variantImage({ images: [] }, { images: [] }), null)
  assert.deepEqual(productGroupSchema(custom, [blue], 'https://example.org/ribbon').hasVariant[0].image, ['https://example.org/blue.jpg'])
})


test('fabric stock below one metre is unavailable in both merchant outputs', async () => {
  const { productGroupSchema } = await helper
  const { FABRIC_SPEC_KEYS } = await import('../lib/fabric.js')
  const fabric = { ...product, collection: 'silk-fabric', specifications: [{ key: FABRIC_SPEC_KEYS.maxCut, value: '10' }] }
  for (const [stock, expected] of [[0.9, false], [1, true]]) {
    const sku = { ...skus[0], stock_qty: stock }
    const offer = productGroupSchema(fabric, [sku], 'https://onesilkribbon.com/fabric').hasVariant[0].offers
    assert.equal(offer.availability, expected ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock')
    assert.equal(offer.eligibleQuantity.stepValue, 0.1)
    const xml = await feedXml(fabric, [sku])
    assert.ok(xml.includes('<g:availability>' + (expected ? 'in_stock' : 'out_of_stock') + '</g:availability>'))
  }
})

test('ProductGroup schema and Google feed resolve relative image paths to absolute URLs', async () => {
  const { productGroupSchema } = await helper
  const localProduct = { ...product, images: ['/display-webp-v1/ribbon-1600.webp', ''] }
  const localSkus = [{ ...skus[0], images: ['/display-webp-v1/sku-1600.webp'] }]
  const group = productGroupSchema(localProduct, localSkus, 'https://onesilkribbon.com/collections/fine-silk-ribbons/ribbon')
  assert.deepEqual(group.image, ['https://onesilkribbon.com/display-webp-v1/ribbon-1600.webp'])
  assert.deepEqual(group.hasVariant[0].image, ['https://onesilkribbon.com/display-webp-v1/sku-1600.webp'])
  const xml = await feedXml(localProduct, localSkus)
  assert.match(xml, /<g:image_link>https:\/\/onesilkribbon\.com\/display-webp-v1\/sku-1600\.webp<\/g:image_link>/)
})

test('root layout, manifest, not-found and locale helpers expose full crawl, icon and OG signals', async () => {
  const layout = read('app/layout.jsx')
  assert.match(layout, /'max-image-preview': 'large'/)
  assert.match(layout, /apple-touch-icon\.png/)
  assert.match(layout, /tiktok\.com\/@miaowsilkribbons/)
  assert.match(layout, /facebook\.com\/profile\.php\?id=61586481380538/)

  const { default: manifest } = await load(read('app/manifest.js'))
  const webManifest = manifest()
  assert.equal(webManifest.start_url, '/')
  assert.ok(webManifest.icons.some(icon => icon.src === '/icon-192x192.png'))
  assert.ok(webManifest.icons.some(icon => icon.src === '/icon-512x512.png'))

  const { metadata: notFoundMeta } = await load(read('app/not-found.jsx').replace(/^import .*$/gm, '').replace(/export default[\s\S]*/, ''))
  assert.deepEqual(notFoundMeta.robots, { index: false, follow: false })

  const { ogAlternateLocales } = await import('../lib/locale-paths.js')
  assert.equal(ogAlternateLocales('/', 'en').length, 6)
  assert.ok(!ogAlternateLocales('/', 'en').includes('en_GB'))
  assert.equal(ogAlternateLocales('/about', 'en').length, 6)
  assert.equal(ogAlternateLocales('/collections', 'en').length, 6)
  assert.equal(ogAlternateLocales('/faq', 'en').length, 6)
  assert.equal(ogAlternateLocales('/privacy', 'en'), undefined)
})

test('storefront pages expose structured data, internal links, and rich social tags', () => {
  for (const file of [
    'app/collections/page.jsx',
    'app/journal/page.jsx',
    'app/about/page.jsx',
    'app/care-guide/page.jsx',
    'app/ribbon-guide/page.jsx',
    'app/bespoke/layout.jsx',
    'app/contact/layout.jsx',
    'app/faq/page.jsx',
  ]) {
    const source = read(file)
    assert.match(source, /application\/ld\+json/, file)
    assert.match(source, /safeJsonLd/, file)
  }

  const careGuide = read('app/care-guide/page.jsx')
  assert.match(careGuide, /href="\/collections\/silk-ribbons"/)
  assert.match(careGuide, /href="\/ribbon-guide"/)
  assert.match(careGuide, /href="\/collections\/studio-tools"/)

  const about = read('app/about/page.jsx')
  assert.match(about, /hrefFor\('\/collections\/silk-ribbons'\)/)

  const productPage = read('app/collections/[slug]/[productSlug]/page.jsx')
  assert.match(productPage, /property="product:availability"/)
  assert.match(productPage, /property="og:availability"/)
  assert.match(productPage, /property="product:brand"/)
  assert.match(productPage, /const image = cover \|\| '\/og-image\.jpg'/)

  const journalPost = read('app/journal/[slug]/page.jsx')
  assert.match(journalPost, /publishedTime/)
  assert.match(journalPost, /modifiedTime/)
  assert.match(journalPost, /wordCount/)
  assert.match(journalPost, /absoluteJournalImage/)
  assert.match(journalPost, /<time dateTime=/)
})

test('collection page stays free of request-time searchParams and CTR snippets end cleanly', async () => {
  assert.doesNotMatch(read('app/collections/[slug]/page.jsx'), /searchParams/)
  const { buildMetaDescription } = await seoMeta
  const burgundy = 'Pair Burgundy hand-frayed silk ribbon with cream roses and muted greenery. For a bouquet, tie a loose knot and leave the tails long enough for the frayed edge to move softly.'
  assert.equal(
    buildMetaDescription(burgundy),
    'Pair Burgundy hand-frayed silk ribbon with cream roses and muted greenery.',
  )
  const longSingle = 'Fresh and fluid, this delicate aqua silk ribbon resembles a veil of mist drifting gently across still water while resting softly between pale blue and green in natural light for weddings.'
  const truncated = buildMetaDescription(longSingle, { max: 155 })
  assert.ok(truncated.length <= 155)
  assert.ok(truncated.endsWith('…'))
  assert.doesNotMatch(truncated, /\s(?:the|a|an|for|with|in|of)…$/i)

  const source = read('app/collections/[slug]/[productSlug]/page.jsx').replace(/\r\n/g, '\n')
  const metadata = source.slice(source.indexOf('export async function generateMetadata'), source.indexOf('// ── 服务端渲染'))
    .replace(/^export /, '')
  const generate = new Function('getProduct', 'getProductSkus', 'getPublicFabricTypes', 'formatGBP',
    'fineSilkColourNote', 'handFrayedColourNote', 'vintageCrinkleColourNote', 'buildMetaDescription', 'fabricProductMetaDescription',
    metadata + '\nreturn generateMetadata')(
    async () => ({ id: 'f1', name: 'Crepe Satin · 15 Momme · 114 cm', slug: 'crepe-satin-15-momme-114-cm', collection: 'silk-fabric', images: ['https://example.org/f.jpg'] }),
    async () => [{ id: 's1', price_gbp: 17.99 }],
    async () => [],
    v => `£${Number(v).toFixed(2)}`,
    () => '', () => '', () => '', buildMetaDescription, () => 'Crepe Satin fabric (15 momme, 114 cm).',
  )
  const fabricMeta = await generate({ params: Promise.resolve({ productSlug: 'crepe-satin-15-momme-114-cm' }) })
  assert.equal(fabricMeta.title, 'Silk Crepe Satin Fabric · 15 Momme · 114 cm')

  const { productGroupSchema, structuredMpn } = await helper
  const oversized = 'handcrafted-gold-silk-pumpkin-brooch-with-ribbon-embroidery-coquette-cottagecore-floral-pin-mrur9nv0-xjdh'
  assert.equal(structuredMpn({ sku_code: oversized }), undefined)
  assert.equal(structuredMpn({ sku_code: 'bad space' }), undefined)
  assert.equal(structuredMpn({ sku_code: 'R1' }), 'R1')
  const mpnGroup = productGroupSchema(product, [{ ...skus[0], sku_code: oversized }], 'https://onesilkribbon.com/collections/handcrafted-adornments/brooch')
  assert.equal(mpnGroup.hasVariant[0].mpn, undefined)
})

test('selectRelatedProducts prioritizes matching fabric types and distributes internal links across the catalogue', async () => {
  const { selectRelatedProducts } = await import('../lib/related-products.js')
  const makeFabric = (id, type, momme) => ({
    id,
    slug: id,
    collection: 'silk-fabric',
    specifications: [
      { key: 'Fabric type', value: type },
      { key: 'Weight', value: `${momme} momme` },
    ],
  })
  const fabrics = [
    makeFabric('cs-1', 'Crêpe Satin', 15),
    makeFabric('cs-2', 'Crêpe Satin', 16),
    makeFabric('cs-3', 'Crêpe Satin', 19),
    makeFabric('cs-4', 'Crêpe Satin', 22),
    makeFabric('cs-5', 'Crêpe Satin', 30),
    makeFabric('hab-1', 'Habotai', 8),
    makeFabric('hab-2', 'Habotai', 12),
    makeFabric('chif-1', 'Chiffon', 6),
    makeFabric('org-1', 'Organza', 8),
  ]

  // Same-type fabrics link to other weights of the same weave, rotated cyclically.
  assert.deepEqual(
    selectRelatedProducts(fabrics[0], fabrics, 4).map(p => p.id),
    ['cs-2', 'cs-3', 'cs-4', 'cs-5'],
  )
  assert.deepEqual(
    selectRelatedProducts(fabrics[4], fabrics, 4).map(p => p.id),
    ['cs-1', 'cs-2', 'cs-3', 'cs-4'],
  )
  // Smaller type group prioritizes sibling of same type first, then same weight group (lightweight < 12 momme).
  const hab1Related = selectRelatedProducts(fabrics[5], fabrics, 4).map(p => p.id)
  assert.equal(hab1Related[0], 'hab-2')
  assert.ok(hab1Related.includes('chif-1'))
  assert.ok(hab1Related.includes('org-1'))
  assert.ok(!hab1Related.includes('hab-1'))

  // Non-fabric collections rotate cyclically so every product receives incoming links.
  const ribbons = Array.from({ length: 10 }, (_, i) => ({ id: `r-${i}`, collection: 'fine-silk-ribbons' }))
  const incoming = new Map(ribbons.map(r => [r.id, 0]))
  for (const r of ribbons) {
    const rel = selectRelatedProducts(r, ribbons, 4)
    assert.equal(rel.length, 4)
    assert.ok(!rel.some(x => x.id === r.id))
    for (const x of rel) incoming.set(x.id, incoming.get(x.id) + 1)
  }
  for (const count of incoming.values()) assert.equal(count, 4)
})

test('localized silk-fabric breadcrumbs, journal shopping links, and title/description budgets stay valid', async () => {
  const { COLLECTION_META } = await import('../lib/collections.js')
  assert.ok((COLLECTION_META['handcrafted-adornments'].seoTitle + ' | One Silk Ribbon').length <= 60)

  const fabricTypeView = read('components/fabric/FabricTypePageView.jsx')
  assert.match(fabricTypeView, /title: 'One Silk Ribbon', path: localPath\('\/', lang\)/)
  assert.match(fabricTypeView, /inLanguage: languageTag/)
  assert.match(fabricTypeView, /numberOfItems: page\.products\.length/)

  const collectionPage = read('app/collections/[slug]/page.jsx')
  assert.match(collectionPage, /const crumbChain = isFabric/)

  const journalPost = read('app/journal/[slug]/page.jsx')
  assert.match(journalPost, /JOURNAL_SHOPPING_BY_SLUG/)
  assert.match(journalPost, /post\.title\.length > 42/)
  assert.match(journalPost, /buildMetaDescription\(text, \{ max: 155 \}\)/)

  const journalIndex = read('app/journal/page.jsx')
  assert.match(journalIndex, /href="\/collections\/silk-fabric"/)

  const homeClient = read('app/HomeClient.jsx')
  assert.match(homeClient, /localPath\('\/collections\/silk-fabric', lang\)/)

  // Large variant groups (>10) avoid repeating the 240-char parent excerpt on every variant.
  const { productGroupSchema } = await helper
  const bigDesc = '<p>' + 'Pure Grade 6A mulberry silk crepe satin woven with a smooth lustrous face. '.repeat(4) + '</p>'
  const manyVariants = Array.from({ length: 15 }, (_, i) => ({ ...skus[0], id: `v-${i}`, colour: `Shade ${i}` }))
  const largeGroup = productGroupSchema({ ...product, description: bigDesc }, manyVariants, 'https://onesilkribbon.com/collections/silk-fabric/test')
  assert.ok(largeGroup.hasVariant[0].description.length < 80)
  assert.deepEqual(largeGroup.hasVariant[0].offers.seller, { '@id': 'https://onesilkribbon.com/#organization' })
})

test('three-option hand-frayed ribbons expose unique momme sizes in feed/schema and auto-switch incompatible combos', async () => {
  const { merchantVariantAttributes, productGroupSchema } = await helper
  const hfProduct = {
    ...product,
    collection: 'hand-frayed-silk-ribbons',
    name: 'Lotus Pink Hand-Frayed Mulberry Silk Ribbon',
    slug: 'lotus-pink-hand-frayed-silk-ribbon',
    attribute_config: [
      { name: 'Weight', options: ['19 Momme', '30 Momme'] },
      { name: 'Length', options: ['114 cm', '140 cm'] },
      { name: 'Width', options: ['1"', '1.5"'] },
    ],
  }
  const hfSkus = [
    { id: 'hf-1', sku_code: 'HF-19-114-1', colour: 'Lotus Pink', price_gbp: 4, stock_qty: 99, attributes: { Weight: '19 Momme', Length: '114 cm', Width: '1"' } },
    { id: 'hf-2', sku_code: 'HF-19-140-15', colour: 'Lotus Pink', price_gbp: 7, stock_qty: 99, attributes: { Weight: '19 Momme', Length: '140 cm', Width: '1.5"' } },
    { id: 'hf-3', sku_code: 'HF-30-114-15', colour: 'Lotus Pink', price_gbp: 8.7, stock_qty: 99, attributes: { Weight: '30 Momme', Length: '114 cm', Width: '1.5"' } },
  ]

  assert.deepEqual(merchantVariantAttributes(hfProduct, hfSkus[1]), { color: 'Lotus Pink', size: '1.5" × 140 cm · 19 Momme' })
  assert.deepEqual(merchantVariantAttributes(hfProduct, hfSkus[2]), { color: 'Lotus Pink', size: '1.5" × 114 cm · 30 Momme' })

  const group = productGroupSchema(hfProduct, hfSkus, 'https://onesilkribbon.com/collections/hand-frayed-silk-ribbons/lotus-pink-hand-frayed-silk-ribbon')
  assert.equal(new Set(group.hasVariant.map(v => v.size)).size, 3)
  assert.match(group.hasVariant[2].name, /30 Momme/)

  const xml = await feedXml(hfProduct, hfSkus)
  assert.match(xml, /<g:size>1\.5&quot; × 114 cm · 30 Momme<\/g:size>/)
  assert.match(xml, /<g:size>1\.5&quot; × 140 cm · 19 Momme<\/g:size>/)

  // Test selectNextAttributes fallback when 30 Momme is clicked while 140 cm is selected
  const selSource = read('lib/product-selection.js').replace("import { matchSku, skuAttributes } from '@/lib/product-variants'", 'const { matchSku, skuAttributes } = globalThis.__selVariants')
  globalThis.__selVariants = await helper
  try {
    const { selectNextAttributes, selectedOptionRows } = await load(selSource)
    const switched = selectNextAttributes(hfProduct, hfSkus, { Weight: '19 Momme', Length: '140 cm', Width: '1.5"' }, 'Weight', '30 Momme', hfSkus[1])
    assert.deepEqual(switched, { Weight: '30 Momme', Length: '114 cm', Width: '1.5"' })
    const rows = selectedOptionRows(hfProduct, hfSkus[2])
    assert.ok(rows.some(r => r.label === 'Weight' && r.value === '30 Momme'))
  } finally {
    delete globalThis.__selVariants
  }
})

test('site architecture preserves HTTP 308/404 status codes, localized 404 noindex, unified breadcrumbs, and sitemap lastmod', async () => {
  // Product detail segment and its parent [slug] segment must not ship loading.jsx,
  // which wraps [productSlug]/page.jsx in Suspense and streams HTTP 200 before permanentRedirect/notFound.
  assert.equal(fs.existsSync(path.join(root, 'app/collections/[slug]/[productSlug]/loading.jsx')), false)
  assert.equal(fs.existsSync(path.join(root, 'app/collections/[slug]/loading.jsx')), false)

  // Localized not-found exports noindex/nofollow metadata as a Server Component.
  const { metadata: localizedNotFoundMeta } = await load(
    read('app/[lang]/not-found.jsx').replace(/^import .*$/gm, '').replace(/export default[\s\S]*/, ''),
  )
  assert.deepEqual(localizedNotFoundMeta.robots, { index: false, follow: false })
  assert.equal(localizedNotFoundMeta.title, 'Page Not Found')

  // Product, collection, and fabric type breadcrumbs start at Home and nest ribbon houses under /collections/silk-ribbons.
  const productPage = read('app/collections/[slug]/[productSlug]/page.jsx')
  assert.match(productPage, /title: 'One Silk Ribbon', path: '\/'/)
  assert.match(productPage, /RIBBON_HUB_PATH/)

  const collectionPage = read('app/collections/[slug]/page.jsx')
  assert.match(collectionPage, /homeCrumb/)
  assert.match(collectionPage, /RIBBON_HUB_PATH/)

  // Sitemap attaches lastModified to static and homepage URLs.
  const sitemapSource = read('app/sitemap.js')
  assert.match(sitemapSource, /STATIC_PAGE_UPDATED_AT/)
  assert.match(sitemapSource, /catalogUpdatedAt/)

  // Every active non-empty collection links to a related journal guide.
  const { COLLECTION_META } = await import('../lib/collections.js')
  for (const slug of ['fine-silk-ribbons', 'hand-frayed-silk-ribbons', 'vintage-inspired-ribbons', 'silk-fabric', 'handcrafted-adornments', 'studio-tools']) {
    assert.ok(COLLECTION_META[slug].journalSlug, `missing journalSlug for ${slug}`)
  }
})

test('global English SEO removes UK-only title lock-in and covers US wedding & yard/charmeuse intent', async () => {
  const layout = read('app/layout.jsx')
  assert.doesNotMatch(layout, /Fabric UK \| One Silk Ribbon/)
  assert.match(layout, /100% Mulberry Silk Ribbons & Silk Fabric \| One Silk Ribbon/)
  assert.match(layout, /by the metre & yard/)

  const ribbonsHub = read('app/collections/silk-ribbons/page.jsx')
  assert.doesNotMatch(ribbonsHub, /Mulberry Silk Ribbons UK/)
  assert.match(ribbonsHub, /wedding bouquets/)

  const collectionPage = read('app/collections/[slug]/page.jsx')
  assert.doesNotMatch(collectionPage, /2mm–13mm UK/)
  assert.match(collectionPage, /Frayed Silk Ribbon for Wedding Bouquets/)
  assert.match(collectionPage, /Mulberry Silk Fabric by the Metre & Yard/)
  assert.match(collectionPage, /charmeuse/i)

  const bespokeLayout = read('app/bespoke/layout.jsx')
  assert.doesNotMatch(bespokeLayout, /UK Wholesale/)
  assert.match(bespokeLayout, /Custom & Wholesale Silk Ribbons/)

  const fabricTypePage = read('app/collections/silk-fabric/types/[type]/page.jsx')
  assert.match(fabricTypePage, /Silk Charmeuse & Crepe Satin by the Metre/)
  assert.match(fabricTypePage, /Silk Chiffon Fabric by the Metre & Yard/)
  assert.match(fabricTypePage, /1 m ≈ 1\.09 yd/)

  const fabricView = read('components/fabric/FabricTypePageView.jsx')
  assert.match(fabricView, /1 m ≈ 1\.09 yards/)

  const fabricProductClient = read('components/fabric/FabricProductClient.jsx')
  assert.match(fabricProductClient, /1\.09361/)

  const faqData = read('app/faq/faq-data.js')
  assert.match(faqData, /How do metres compare to yards and inches for silk fabric and ribbons\?/)
})
