const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { storefrontProduct } = require('../lib/storefront-copy.js')
const { isFabricCatalogueListing, productIsPubliclySellable, sellablePublicProducts } = require('../lib/fabric.js')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const evaluate = (source, bindings, result) => new Function(...Object.keys(bindings),
  source.replace(/^import .*$/gm, '').replace(/^export (?=const |function |async function)/gm, '') + `\nreturn ${result}`,
)(...Object.values(bindings))
const functionSlice = (source, name) => {
  const start = source.indexOf(`async function ${name}`)
  assert.ok(start >= 0, `missing ${name}`)
  const end = source.indexOf('\n}\n', start) + 3
  return source.slice(start, end)
}

test('product page degrades optional family navigation and keeps redirect targets strict', () => {
  const source = read('app/collections/[slug]/[productSlug]/page.jsx')
  assert.match(source, /getCachedFineSilkFamily\(\)\.catch\(\(\) => null\)/)
  assert.match(source, /getCachedWoodSpoolFamily\(\)\.catch\(\(\) => null\)/)
  assert.match(source, /getCachedFineSilkChoices\(family\)\.catch\(\(\) => \[\]\)/)
  assert.match(source, /getCachedWoodSpoolChoices\(family\)\.catch\(\(\) => \[\]\)/)
  // Redirects and SSR variant pricing honour ?sku= so Google Merchant Center
  // always verifies the exact offer price in SSR HTML and price meta tags.
  assert.match(source, /const target = await fineSilkLegacyTarget\(supabaseServer, requestedSkuId\)/)
  assert.match(source, /const target = await splitLegacyTarget\(supabaseServer, WOOD_SPOOL_SPLIT, requestedSkuId\)/)
  const metadataBlock = source.slice(source.indexOf('export async function generateMetadata'), source.indexOf('// ── 服务端渲染'))
  assert.doesNotMatch(metadataBlock, /searchParams/)
  assert.match(source, /selectInitialSku\(orderedSkus, requestedSkuId\)/)
  assert.match(source, /initialFabricSku\(fabricProduct, orderedSkus, requestedSkuId\)/)
  // Fabric and non-fabric clients use a stable product key and pass analytics SKUs.
  assert.match(source, /<FabricProductClient\s+key=\{product\.id\}/)
  assert.match(source, /<ProductClient key=\{product\.id\}/)
  assert.match(source, /skus=\{clientSkus\}/)
  assert.match(source, /careInstructionsHtml: safeProductHtml\(product\.care_instructions\)/)
})

test('collection cards ignore zero-price active SKUs and related prices do the same', async () => {
  const source = read('app/collections/[slug]/page.jsx').split('export default async function CollectionPage')[0]
  const rows = [
    { product_id: 'p1', id: 'zero', price_gbp: '0' },
    { product_id: 'p1', id: 'free', price_gbp: '0.00' },
    { product_id: 'p1', id: 'paid', price_gbp: '5.90' },
    { product_id: 'p1', id: 'paid-more', price_gbp: '7.50' },
  ]
  const db = { from(table) {
    const state = { table, range: null }
    const query = {
      select() { return query },
      eq() { return query },
      in() { return query },
      order() { return query },
      range(from, to) { state.range = [from, to]; return query },
      single: async () => ({ data: null }),
      then(resolve, reject) {
        const data = state.table === 'products'
          ? [{ id: 'p1', name: 'Ribbon', slug: 'ribbon', first_image: '/ribbon.jpg', is_featured: true }]
          : rows.slice(state.range?.[0] ?? 0, (state.range?.[1] ?? rows.length) + 1)
        Promise.resolve({ data, error: null }).then(resolve, reject)
      },
    }
    return query
  } }
  const readCollectionCards = evaluate(source, {
    cache: fn => fn,
    unstable_cache: fn => fn,
    storefrontProduct,
    sellablePublicProducts,
    FABRIC_COLLECTION: 'silk-fabric',
    COLLECTION_META: { fine: { name: 'Fine', desc: 'Ribbon' } },
    displayImageUrl: src => src,
    STOREFRONT_CATALOG_CACHE_TAG: 'storefront-catalog',
    STOREFRONT_JOURNAL_CACHE_TAG: 'storefront-journal',
    STOREFRONT_SITE_IMAGES_CACHE_TAG: 'storefront-site-images',
    supabaseServer: db,
  }, 'readCollectionCards')
  const { products } = await readCollectionCards('fine')
  assert.equal(products[0].lowestPrice, 5.9)
  assert.equal(products[0].firstSku.id, 'paid')
  const productPage = read('app/collections/[slug]/[productSlug]/page.jsx')
  assert.match(productPage, /const price = Number\(sku\.price_gbp\)\s*\n\s*if \(!Number\.isFinite\(price\) \|\| price <= 0\) continue/)
})

test('collection index reads catalogues larger than the PostgREST row cap', async () => {
  const source = read('app/collections/page.jsx')
  const prefix = source.split("export default async function CollectionsPage({ lang = 'en' } = {}) {")[0]
  const body = source.split("export default async function CollectionsPage({ lang = 'en' } = {}) {")[1].split('\n  return (')[0]
  const rows = Array.from({ length: 620 }, (_, index) => ({
    id: `p-${String(index).padStart(4, '0')}`, collection: 'fine', images: [`/img-${index}.jpg`],
  }))
  const skus = rows.map((row, index) => ({
    id: `s-${String(index).padStart(4, '0')}`, product_id: row.id, price_gbp: 10, is_active: true,
  }))
  const supabaseAdmin = { from(table) {
    const state = { table, range: null, inIds: null, limit: null, cursor: null }
    const query = {
      select() { return query },
      eq() { return query },
      in(key, ids) { state.inIds = ids; return query },
      order() { return query },
      range(from, to) { state.range = [from, to]; return query },
      limit(value) { state.limit = value; return query },
      gt(key, value) { state.cursor = value; return query },
      then(resolve, reject) {
        let data
        if (state.table === 'site_images') data = []
        else if (state.table === 'products') data = state.range ? rows.slice(state.range[0], state.range[1] + 1) : rows.slice(0, 500)
        else {
          data = skus.filter(row => !state.inIds || state.inIds.includes(row.product_id))
          if (state.cursor != null) data = data.filter(row => row.id > state.cursor)
          if (state.limit != null) data = data.slice(0, state.limit)
        }
        Promise.resolve({ data, error: null }).then(resolve, reject)
      },
    }
    return query
  } }
  const { readActiveSkuRows } = await import(require('node:url').pathToFileURL(path.join(root, 'lib/active-skus.js')).href)
  const render = evaluate(prefix + `\nasync function render() {${body}\nreturn available;}`, {
    pageMetadata: value => value,
    COLLECTION_META: { fine: { name: 'Fine', desc: 'Ribbon', bg: '#fff' } },
    sellablePublicProducts,
    displayImageUrl: src => src,
    readActiveSkuRows,
    supabaseAdmin,
  }, 'render')
  const available = await render()
  assert.equal(available.length, 1)
  assert.equal(available[0].count, 620)
})

test('homepage product and SKU readers paginate and batch product ids', async () => {
  const source = read('app/page.jsx')
  assert.match(source, /\.in\('product_id', productIds\)\s*\.eq\('is_active', true\)/)
  assert.match(source, /for \(let start = 0; start < productIds\.length; start \+= 80\)/)
  const skuRows = Array.from({ length: 1200 }, (_, index) => ({
    id: `s-${String(index).padStart(4, '0')}`, product_id: 'p-1', price_gbp: 10, colour_hex: '#fff',
  }))
  const productRows = Array.from({ length: 1100 }, (_, index) => ({
    id: `p-${String(index).padStart(4, '0')}`, name: 'Ribbon', slug: `ribbon-${index}`, images: [], collection: 'fine-silk-ribbons',
  }))
  const db = rows => ({ from() {
    const state = { range: null, inIds: null }
    const query = {
      select() { return query },
      eq() { return query },
      in(key, ids) { state.inIds = ids; return query },
      order() { return query },
      range(from, to) { state.range = [from, to]; return query },
      then(resolve, reject) {
        let data = rows
        if (state.inIds) data = data.filter(row => state.inIds.includes(row.product_id))
        const [from, to] = state.range || [0, data.length - 1]
        Promise.resolve({ data: data.slice(from, to + 1), error: null }).then(resolve, reject)
      },
    }
    return query
  } })
  const readSkus = new Function('supabaseServer', functionSlice(source, 'readActivePriceSkus') + '\nreturn readActivePriceSkus')(db(skuRows))
  assert.equal((await readSkus(['p-1'])).length, 1200)
  const readProducts = new Function('supabaseServer', functionSlice(source, 'readActiveHomepageProducts') + '\nreturn readActiveHomepageProducts')(db(productRows))
  assert.equal((await readProducts()).length, 1100)
})

test('localized homepage keeps story, notes, journal, newsletter and tools sections and pluralises house counts', () => {
  const home = read('app/HomeClient.jsx')
  assert.doesNotMatch(home, /!lang && studioTools/)
  assert.doesNotMatch(home, /!lang && <>/)
  assert.match(home, /<SilkNotes lang=\{lang\} \/>/)
  assert.match(home, /<JournalSection posts=\{journalPosts\} \/>/)
  assert.match(home, /<NewsletterSection \/>/)
  assert.match(home, /house\.count === 1 \? 'ribbon' : 'ribbons'/)
  assert.match(home, /house\.skuCount === 1 \? 'colourway' : 'colourways'/)
  assert.match(home, /house\.count === 1 \? 'colourway' : 'colourways'/)
})

test('product care tab prefers stored care_instructions and hides silk advice for non-ribbon goods', () => {
  const client = read('app/collections/[slug]/[productSlug]/ProductClient.jsx')
  assert.match(client, /product\.careInstructionsHtml/)
  assert.match(client, /product\.care_instructions/)
  assert.match(client, /const showCareTab = Boolean\(ribbonProduct \|\| careText \|\| careHtml\)/)
  assert.match(client, /careHtml \?/)
  assert.match(client, /:\s*ribbonProduct \?/)
  assert.match(client, /Only \{count\} left in stock/)
  assert.match(client, /<T>No specifications listed\.<\/T>/)
  assert.match(client, /<T>More from this Collection<\/T>/)
})

test('fabric product client tracks commerce events with the selected SKU', () => {
  const client = read('components/fabric/FabricProductClient.jsx')
  assert.match(client, /useProductAnalytics\(product, analyticsSku\)/)
  assert.match(client, /trackProductEvent\('add_to_cart', product, analyticsSku, parsed\)/)
  assert.match(client, /skus = EMPTY_SKUS/)
  const hookAt = client.indexOf('useProductAnalytics(product, analyticsSku)')
  const emptyAt = client.indexOf('if (!colour)')
  assert.ok(hookAt > 0 && emptyAt > hookAt, 'analytics hook runs before the empty-colour early return')
})

test('fabric navigation availability recognises normalised catalogue-only specifications', async () => {
  const source = read('lib/storefront-availability.js')
  const run = result => {
    const readAvailability = evaluate(source, {
      unstable_cache: fn => fn,
      supabaseAdmin: { from() {
        const query = {
          select(fields) { this.fields = fields; return query },
          eq() { return query },
          gt() { return query },
          order() { return query },
          async limit() { return result.limit },
          async range() { return result.range },
        }
        return query
      } },
      FABRIC_COLLECTION: 'silk-fabric',
      STOREFRONT_CATALOG_CACHE_TAG: 'storefront-catalog',
      isFabricCatalogueListing,
      productIsPubliclySellable,
    }, 'readAvailability')
    return readAvailability()
  }
  assert.equal((await run({
    limit: { data: [{ id: 'sellable' }], error: null }, range: { data: [], error: null },
  })).fabricAvailable, true)
  assert.equal((await run({
    limit: { data: [], error: null },
    range: { data: [{
      id: 'f1', collection: 'silk-fabric',
      specifications: [{ key: 'Catalogue Only:', value: 'Yes' }],
      attribute_config: [{ name: 'Colour', options: [{ value: 'Red' }] }],
    }], error: null },
  })).fabricAvailable, true)
  assert.equal((await run({
    limit: { data: [], error: null },
    range: { data: [{
      id: 'f1', collection: 'silk-fabric',
      specifications: [{ key: 'Catalogue Only:', value: 'Yes' }],
      attribute_config: [],
    }], error: null },
  })).fabricAvailable, false, 'catalogue-only listings need at least one colour option')
  assert.equal((await run({
    limit: { data: [], error: null },
    range: { data: [{ id: 'f1', collection: 'silk-fabric', specifications: [] }], error: null },
  })).fabricAvailable, false)
})
