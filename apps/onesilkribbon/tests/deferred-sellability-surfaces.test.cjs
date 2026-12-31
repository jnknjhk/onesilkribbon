const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { loadPaymentModule } = require('./helpers/load-payment-module.cjs')
const { storefrontProduct, storefrontCopy, searchTerms } = require('../lib/storefront-copy.js')
const fabric = require('../lib/fabric.js')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const strip = source => source.replace(/^import .*$/gm, '').replace(/^export /gm, '')
const fileUrl = file => pathToFileURL(path.join(root, file)).href
const dataUrl = file => 'data:text/javascript;base64,' + Buffer.from(read(file)).toString('base64')
const loadModule = source => import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'))
let moduleVersion = 0

async function loadSitemap(db) {
  globalThis.__deferredSitemapDb = db
  const source = read('app/sitemap.js')
    .replace("import { unstable_cache } from 'next/cache'", 'const unstable_cache = fn => fn')
    .replace("import { supabaseAdmin } from '@osr/core/lib/supabase'", 'const supabaseAdmin = globalThis.__deferredSitemapDb')
    .replace('@/lib/fine-silk-colour-notes', dataUrl('lib/fine-silk-colour-notes.js'))
    .replace('@/lib/hand-frayed-colour-notes', dataUrl('lib/hand-frayed-colour-notes.js'))
    .replace('@/lib/vintage-crinkle-colour-notes', dataUrl('lib/vintage-crinkle-colour-notes.js'))
    .replace('@/lib/locale-paths', fileUrl('lib/locale-paths.js'))
    .replace('@/lib/fabric-seo', fileUrl('lib/fabric-seo.js'))
    .replace("import { sellablePublicProducts } from '@/lib/fabric'", `import { sellablePublicProducts } from '${fileUrl('lib/fabric.js')}'`)
    .replace('@/lib/active-skus', fileUrl('lib/active-skus.js'))
    .replace('@/lib/storefront-nav', fileUrl('lib/storefront-nav.js'))
    .replace('@/lib/cache-tags', fileUrl('lib/cache-tags.js'))
  return (await loadModule(`${source}\n// deferred sellability ${++moduleVersion}`)).default
}

test('sitemap excludes active products with no sellable SKU and includes catalogue-only fabric previews', async () => {
  const products = [
    { id: 'p-sellable', slug: 'sellable-ribbon', collection: 'fine-silk-ribbons', specifications: [], attribute_config: [], images: [], updated_at: '2026-01-01', is_active: true },
    { id: 'p-zero', slug: 'zero-ribbon', collection: 'fine-silk-ribbons', specifications: [], attribute_config: [], images: [], updated_at: '2026-01-01', is_active: true },
    { id: 'p-nosku', slug: 'nosku-ribbon', collection: 'fine-silk-ribbons', specifications: [], attribute_config: [], images: [], updated_at: '2026-01-01', is_active: true },
    { id: 'p-inactive-sku', slug: 'inactive-sku-ribbon', collection: 'fine-silk-ribbons', specifications: [], attribute_config: [], images: [], updated_at: '2026-01-01', is_active: true },
    { id: 'p-ghost', slug: 'ghost-ribbon', collection: 'ghost-collection', specifications: [], attribute_config: [], images: [], updated_at: '2026-01-01', is_active: true },
    {
      id: 'p-catalogue', slug: 'catalogue-chiffon', collection: 'silk-fabric',
      specifications: [{ key: 'Fabric type', value: 'Chiffon' }, { key: 'Catalogue only', value: 'Yes' }],
      attribute_config: [{ name: 'Colour', options: [{ value: '孔雀蓝' }] }],
      images: [], updated_at: '2026-01-03', is_active: true,
    },
    {
      id: 'p-catalogue-empty', slug: 'empty-catalogue-chiffon', collection: 'silk-fabric',
      specifications: [{ key: 'Fabric type', value: 'Chiffon' }, { key: 'Catalogue only', value: 'Yes' }],
      attribute_config: [], images: [], updated_at: '2026-01-03', is_active: true,
    },
    { id: 'p-hidden', slug: 'hidden-ribbon', collection: 'hidden-collection', specifications: [], attribute_config: [], images: [], updated_at: '2026-01-01', is_active: false },
  ]
  const skus = [
    { id: 's-1', product_id: 'p-sellable', price_gbp: 12, is_active: true },
    { id: 's-2', product_id: 'p-zero', price_gbp: 0, is_active: true },
    { id: 's-3', product_id: 'p-inactive-sku', price_gbp: 10, is_active: false },
    { id: 's-4', product_id: 'p-catalogue', price_gbp: 0, is_active: true },
    { id: 's-5', product_id: 'p-hidden', price_gbp: 10, is_active: true },
  ]
  const db = { from(table) {
    return { select() {
      const state = { table, eqs: {}, inKey: null, inIds: null, cursor: null, limit: null }
      const query = {
        select() { return query },
        eq(key, value) { state.eqs[key] = value; return query },
        in(key, ids) { state.inKey = key; state.inIds = ids; return query },
        order() { return query },
        limit(value) { state.limit = value; return query },
        gt(key, value) { state.cursor = value; return query },
        then(resolve, reject) {
          const source = table === 'products' ? products : table === 'product_skus' ? skus : []
          let rows = source.filter(row => Object.entries(state.eqs).every(([key, value]) => row[key] === value))
          if (state.inIds) rows = rows.filter(row => state.inIds.includes(row[state.inKey]))
          if (state.cursor != null) rows = rows.filter(row => row.id > state.cursor)
          rows = rows.sort((a, b) => String(a.id).localeCompare(String(b.id)))
          if (state.limit != null) rows = rows.slice(0, state.limit)
          Promise.resolve({ data: rows, error: null }).then(resolve, reject)
        },
      }
      return query
    } }
  } }
  try {
    const sitemap = await loadSitemap(db)
    const rows = await sitemap()
    const paths = rows.map(row => new URL(row.url).pathname)
    assert.ok(paths.includes('/collections/fine-silk-ribbons/sellable-ribbon'))
    assert.ok(paths.includes('/collections/silk-fabric/catalogue-chiffon'))
    for (const excluded of [
      '/collections/fine-silk-ribbons/zero-ribbon',
      '/collections/fine-silk-ribbons/nosku-ribbon',
      '/collections/fine-silk-ribbons/inactive-sku-ribbon',
      '/collections/ghost-collection/ghost-ribbon',
      '/collections/silk-fabric/empty-catalogue-chiffon',
      '/collections/hidden-collection/hidden-ribbon',
    ]) {
      assert.equal(paths.includes(excluded), false, `${excluded} should not be in the sitemap`)
    }
    assert.ok(paths.includes('/collections/fine-silk-ribbons'))
    assert.ok(paths.includes('/collections/silk-fabric'))
    assert.equal(paths.includes('/collections/ghost-collection'), false)
    assert.equal(paths.includes('/collections/hidden-collection'), false)
  } finally { delete globalThis.__deferredSitemapDb }
})

test('collections index counts only publicly sellable products and includes catalogue-only fabric', async () => {
  const products = [
    { id: 'p-sellable', collection: 'fine', images: ['sell.jpg'], specifications: [], attribute_config: [], is_active: true },
    { id: 'p-zero', collection: 'fine', images: ['zero.jpg'], specifications: [], attribute_config: [], is_active: true },
    { id: 'p-nosku', collection: 'fine', images: ['nosku.jpg'], specifications: [], attribute_config: [], is_active: true },
    { id: 'p-inactive-sku', collection: 'tools', images: ['inactive.jpg'], specifications: [], attribute_config: [], is_active: true },
    { id: 'p-ghost', collection: 'empty', images: [], specifications: [], attribute_config: [], is_active: true },
    {
      id: 'p-catalogue', collection: 'silk-fabric', images: ['catalogue.jpg'],
      specifications: [{ key: 'Catalogue only', value: 'Yes' }],
      attribute_config: [{ name: 'Colour', options: [{ value: '孔雀蓝' }] }], is_active: true,
    },
  ]
  const skus = [
    { id: 's-1', product_id: 'p-sellable', price_gbp: 20, is_active: true },
    { id: 's-2', product_id: 'p-zero', price_gbp: 0, is_active: true },
    { id: 's-3', product_id: 'p-inactive-sku', price_gbp: 10, is_active: false },
  ]
  const supabaseAdmin = { from(table) {
    const state = { table, eqs: {}, inKey: null, inIds: null, range: null, limit: null, cursor: null }
    const query = {
      select() { return query },
      eq(key, value) { state.eqs[key] = value; return query },
      in(key, ids) { state.inKey = key; state.inIds = ids; return query },
      order() { return query },
      range(from, to) { state.range = [from, to]; return query },
      limit(value) { state.limit = value; return query },
      gt(key, value) { state.cursor = value; return query },
      then(resolve, reject) {
        const source = table === 'products' ? products : table === 'product_skus' ? skus : []
        let rows = source.filter(row => Object.entries(state.eqs).every(([key, value]) => row[key] === value))
        if (state.inIds) rows = rows.filter(row => state.inIds.includes(row[state.inKey]))
        if (table === 'products' && state.range) rows = rows.slice(state.range[0], state.range[1] + 1)
        if (table === 'product_skus') {
          if (state.cursor != null) rows = rows.filter(row => row.id > state.cursor)
          if (state.limit != null) rows = rows.slice(0, state.limit)
        }
        if (table === 'site_images') rows = []
        Promise.resolve({ data: rows, error: null }).then(resolve, reject)
      },
    }
    return query
  } }
  const source = read('app/collections/page.jsx')
  const prefix = source.split("export default async function CollectionsPage({ lang = 'en' } = {}) {")[0]
  const body = source.split("export default async function CollectionsPage({ lang = 'en' } = {}) {")[1].split('\n  return (')[0]
  const compile = (text, bindings, result) => new Function(...Object.keys(bindings),
    text.replace(/^import .*$/gm, '').replace(/^export /gm, '') + `;return ${result}`,
  )(...Object.values(bindings))
  const { readActiveSkuRows } = await import(fileUrl('lib/active-skus.js'))
  const render = compile(prefix + `\nasync function render() {${body}\nreturn available;}`, {
    pageMetadata: value => value,
    COLLECTION_META: { fine: { name: 'Fine' }, tools: { name: 'Tools' }, empty: { name: 'Empty' }, 'silk-fabric': { name: 'Fabric' } },
    sellablePublicProducts: fabric.sellablePublicProducts,
    displayImageUrl: src => src,
    readActiveSkuRows,
    supabaseAdmin,
  }, 'render')
  const available = await render()
  const bySlug = Object.fromEntries(available.map(row => [row.slug, row]))
  assert.deepEqual(available.map(row => row.slug), ['fine', 'silk-fabric'])
  assert.equal(bySlug.fine.count, 1)
  assert.equal(bySlug.fine.image, 'sell.jpg')
  assert.equal(bySlug['silk-fabric'].count, 1)
})

function collectionPage(db, meta) {
  const source = read('app/collections/[slug]/page.jsx')
  const prefix = source.split('export default async function CollectionPage')[0]
  return new Function(
    'cache', 'unstable_cache', 'storefrontProduct', 'sellablePublicProducts', 'FABRIC_COLLECTION',
    'COLLECTION_META', 'displayImageUrl', 'supabaseServer', 'alternateLinks', 'localPath',
    'buildFabricFilters', 'fabricCollectionCard', 'parseFabricFilters', 'getPublicFabricTypes',
    'STOREFRONT_CATALOG_CACHE_TAG', 'STOREFRONT_JOURNAL_CACHE_TAG', 'STOREFRONT_SITE_IMAGES_CACHE_TAG',
    strip(prefix) + '\nreturn { readCollectionCards, generateMetadata }',
  )(
    fn => fn, fn => fn, storefrontProduct, fabric.sellablePublicProducts, fabric.FABRIC_COLLECTION,
    meta, src => src, db, path => ({ canonical: path }), path => path,
    fabric.buildFabricFilters, fabric.fabricCollectionCard, fabric.parseFabricFilters, async () => [],
    'storefront-catalog', 'storefront-journal', 'storefront-site-images',
  )
}

function collectionPageDb({ products, skus, heroes = {} }) {
  return { from(table) {
    const state = { table, eqs: {}, inKey: null, inIds: null, range: null }
    const query = {
      select() { return query },
      eq(key, value) { state.eqs[key] = value; return query },
      in(key, ids) { state.inKey = key; state.inIds = ids; return query },
      order() { return query },
      range(from, to) { state.range = [from, to]; return query },
      async single() {
        if (table === 'site_images') return { data: { url: heroes[state.eqs.key] || null } }
        return { data: null }
      },
      then(resolve, reject) {
        if (table === 'site_images') {
          Promise.resolve({ data: { url: heroes[state.eqs.key] || null }, error: null }).then(resolve, reject)
          return
        }
        const source = table === 'products' ? products : table === 'product_skus' ? skus : []
        let rows = source.filter(row => Object.entries(state.eqs).every(([key, value]) => row[key] === value))
        if (state.inIds) rows = rows.filter(row => state.inIds.includes(row[state.inKey]))
        if (table === 'product_skus' && state.range) rows = rows.slice(state.range[0], state.range[1] + 1)
        Promise.resolve({ data: rows, error: null }).then(resolve, reject)
      },
    }
    return query
  } }
}

test('collection pages and metadata share sellable-only snapshots for ordinary and fabric collections', async () => {
  const meta = {
    fine: { name: 'Fine Ribbon', desc: 'Fine', seoTitle: 'Fine' },
    emptyfine: { name: 'Empty Fine', desc: 'Empty', seoTitle: 'Empty' },
    'silk-fabric': { name: 'Silk Fabric', desc: 'Fabric', seoTitle: 'Fabric' },
  }
  const products = [
    { id: 'p-zero', name: 'Zero Ribbon', slug: 'zero', collection: 'fine', first_image: '/zero.jpg', is_featured: true, specifications: [], attribute_config: [], is_active: true },
    { id: 'p-sellable', name: 'Sellable Ribbon', slug: 'sellable', collection: 'fine', first_image: '/sell.jpg', is_featured: false, is_active: true },
    { id: 'p-inactive-sku', name: 'Inactive SKU', slug: 'inactive', collection: 'fine', first_image: '/inactive.jpg', is_featured: true, is_active: true },
    { id: 'e-zero', name: 'Empty Ribbon', slug: 'empty', collection: 'emptyfine', first_image: '/empty.jpg', is_featured: false, is_active: true },
    { id: 'f-cat', name: 'Catalogue Chiffon', slug: 'catalogue-chiffon', collection: 'silk-fabric', first_image: '/cat.jpg', is_active: true,
      specifications: [{ key: 'Fabric type', value: 'Chiffon' }, { key: 'Catalogue only', value: 'Yes' }],
      attribute_config: [{ name: 'Colour', options: [{ value: '孔雀蓝' }] }] },
    { id: 'f-nosku', name: 'Hidden Cloth', slug: 'hidden-cloth', collection: 'silk-fabric', first_image: '/no.jpg', is_active: true,
      specifications: [{ key: 'Fabric type', value: 'Chiffon' }],
      attribute_config: [{ name: 'Colour', options: [{ value: '孔雀蓝' }] }] },
    { id: 'f-sell', name: 'Sellable Cloth', slug: 'sellable-cloth', collection: 'silk-fabric', first_image: '/fabric.jpg', is_active: true,
      specifications: [{ key: 'Fabric type', value: 'Chiffon' }, { key: 'Max continuous cut', value: '5 m' }],
      attribute_config: [{ name: 'Colour', options: [{ value: '孔雀蓝' }] }] },
  ]
  const skus = [
    { id: 's-zero', product_id: 'p-zero', price_gbp: '0.00', is_active: true },
    { id: 's-sell', product_id: 'p-sellable', price_gbp: '20.00', is_active: true },
    { id: 's-inactive', product_id: 'p-inactive-sku', price_gbp: '10.00', is_active: false },
    { id: 'e-zero', product_id: 'e-zero', price_gbp: '0.00', is_active: true },
    { id: 'f-zero', product_id: 'f-nosku', price_gbp: '0.00', is_active: true },
    { id: 'f-sell', product_id: 'f-sell', price_gbp: '25.00', is_active: true, colour: '孔雀蓝', colour_hex: '#0F7C8C', attributes: { Colour: '孔雀蓝' } },
  ]
  const db = collectionPageDb({ products, skus })
  const page = collectionPage(db, meta)

  const fineCards = await page.readCollectionCards('fine')
  assert.deepEqual(fineCards.products.map(row => row.id), ['p-sellable'])
  assert.equal(fineCards.products[0].lowestPrice, 20)
  assert.equal(fineCards.fallbackImage, '/sell.jpg')

  const fineMeta = await page.generateMetadata({ params: Promise.resolve({ slug: 'fine' }) })
  assert.equal(fineMeta.robots, undefined)
  assert.equal(fineMeta.openGraph.images[0].url, 'https://onesilkribbon.com/sell.jpg')

  const emptyCards = await page.readCollectionCards('emptyfine')
  assert.deepEqual(emptyCards.products, [])
  const emptyMeta = await page.generateMetadata({ params: Promise.resolve({ slug: 'emptyfine' }) })
  assert.equal(emptyMeta.robots.index, false)
  assert.equal(emptyMeta.openGraph.images.length, 0)

  const fabricCards = await page.readCollectionCards('silk-fabric', [])
  assert.deepEqual(fabricCards.products.map(row => row.id), ['f-cat', 'f-sell'])
  const fabricMeta = await page.generateMetadata({ params: Promise.resolve({ slug: 'silk-fabric' }) })
  assert.equal(fabricMeta.robots, undefined)
})

function ilikeMatcher(pattern) {
  let out = '^'
  for (let index = 0; index < pattern.length; index++) {
    const char = pattern[index]
    if (char === '\\') {
      const next = pattern[++index]
      if (next !== undefined) out += next.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      continue
    }
    if (char === '%') { out += '.*'; continue }
    if (char === '_') { out += '.'; continue }
    out += char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  }
  return new RegExp(out + '$', 'i')
}

function searchRoute(supabase) {
  const source = strip(read('app/api/search/route.js'))
  return new Function(
    'storefrontCopy', 'sharedSearchTerms', 'fabricColourSearchTerms', 'productIsPubliclySellable',
    'supabase', 'NextResponse', 'sharedClientIpKey', 'sharedTrustedClientIp', 'displayImageUrl',
    `${source};return GET`,
  )(
    storefrontCopy, searchTerms, fabric.fabricColourSearchTerms, fabric.productIsPubliclySellable,
    supabase, Response, () => 'unknown', () => null, src => src,
  )
}

function searchDb({ products, skus }) {
  const calls = []
  const run = state => {
    calls.push(state)
    const source = state.table === 'products' ? products : skus
    let rows = source.filter(row => Object.entries(state.eqs).every(([key, value]) => row[key] === value))
    if (state.inIds) rows = rows.filter(row => state.inIds.includes(row[state.inKey]))
    if (state.ilikeColumn && state.pattern) {
      const matcher = ilikeMatcher(state.pattern)
      rows = rows.filter(row => matcher.test(String(row[state.ilikeColumn] ?? '')))
    }
    if (state.cursor != null) rows = rows.filter(row => row.id > state.cursor)
    return { data: rows.slice(0, state.limit ?? 500), error: null }
  }
  const supabase = {
    from(table) {
      const state = { table, eqs: {}, inKey: null, inIds: null, ilikeColumn: null, pattern: null, cursor: null, limit: null }
      const query = {
        select() { return query },
        eq(key, value) { state.eqs[key] = value; return query },
        in(key, ids) { state.inKey = key; state.inIds = ids; return query },
        ilike(column, pattern) { state.ilikeColumn = column; state.pattern = pattern; return query },
        order() { return query },
        gt(key, value) { state.cursor = value; return query },
        limit(value) { state.limit = value; return Promise.resolve(run(state)) },
      }
      return query
    },
  }
  return { supabase, calls }
}

test('storefront search only returns publicly sellable products and catalogue-only fabric previews', async () => {
  const products = [
    { id: 'p-sellable', name: 'Sellable Silk Ribbon', slug: 'sellable-ribbon', images: [], collection: 'fine-silk-ribbons', description: '', specifications: [], attribute_config: [], is_active: true },
    { id: 'p-zero', name: 'Zero Price Ribbon', slug: 'zero-ribbon', images: [], collection: 'fine-silk-ribbons', description: '', specifications: [], attribute_config: [], is_active: true },
    { id: 'p-inactive-sku', name: 'Inactive Sku Ribbon', slug: 'inactive-sku-ribbon', images: [], collection: 'fine-silk-ribbons', description: '', specifications: [], attribute_config: [], is_active: true },
    { id: 'p-catalogue', name: 'Catalogue Chiffon', slug: 'catalogue-chiffon', images: [], collection: 'silk-fabric', description: '', specifications: [{ key: 'Catalogue only', value: 'Yes' }], attribute_config: [{ name: 'Colour', options: [{ value: '孔雀蓝' }] }], is_active: true },
    { id: 'p-hidden', name: 'Hidden Ribbon', slug: 'hidden-ribbon', images: [], collection: 'fine-silk-ribbons', description: '', specifications: [], attribute_config: [], is_active: false },
  ]
  const skus = [
    { id: 's-sell', product_id: 'p-sellable', is_active: true, price_gbp: 12, colour: 'Ruby', colour_search: 'ruby', search_text: 'ruby sellable' },
    { id: 's-zero', product_id: 'p-zero', is_active: true, price_gbp: 0, colour: 'Ivory', colour_search: 'ivory', search_text: 'ivory zero' },
    { id: 's-inactive', product_id: 'p-inactive-sku', is_active: false, price_gbp: 10, colour: 'Pink', colour_search: 'pink', search_text: 'pink inactive' },
    { id: 's-hidden', product_id: 'p-hidden', is_active: true, price_gbp: 10, colour: 'Gold', colour_search: 'gold', search_text: 'gold hidden' },
  ]
  const { supabase } = searchDb({ products, skus })
  const GET = searchRoute(supabase)
  const search = async query => {
    const response = await GET(new Request('https://example.test/api/search?q=' + encodeURIComponent(query)))
    assert.equal(response.status, 200)
    return response.json()
  }
  assert.deepEqual((await search('ribbon')).results.map(row => row.id), ['p-sellable'])
  assert.deepEqual((await search('ruby')).results.map(row => row.id), ['p-sellable'])
  assert.deepEqual((await search('zero')).results, [])
  assert.deepEqual((await search('catalogue')).results.map(row => row.id), ['p-catalogue'])
  assert.deepEqual((await search('hidden')).results, [])
})

test('storefront search keeps looking after unsellable name matches fill the old cap', async () => {
  const products = [
    ...Array.from({ length: 9 }, (_, index) => ({
      id: 'zero-' + index, name: 'zzz zero ribbon ' + index, slug: 'zero-' + index, images: [],
      collection: 'fine-silk-ribbons', description: '', specifications: [], attribute_config: [], is_active: true,
    })),
    { id: 'sellable', name: 'Other Ribbon', slug: 'other-ribbon', images: [], collection: 'fine-silk-ribbons', description: '', specifications: [], attribute_config: [], is_active: true },
  ]
  const skus = [
    ...products.slice(0, 9).map((product, index) => ({
      id: 'zero-sku-' + index, product_id: product.id, is_active: true, price_gbp: 0,
      colour: 'Zero', colour_search: 'zero', search_text: 'zero ribbon',
    })),
    { id: 'sellable-sku', product_id: 'sellable', is_active: true, price_gbp: 18, colour: 'Mystery', colour_search: 'zzz', search_text: 'zzz' },
  ]
  const GET = searchRoute(searchDb({ products, skus }).supabase)
  const response = await GET(new Request('https://example.test/api/search?q=zzz'))
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.partial, false)
  assert.deepEqual(body.results.map(row => row.id), ['sellable'])
})

async function feedGet({ products, skus }) {
  const variants = await import('../lib/product-variants.js')
  const db = { from(table) {
    const state = { table, eqs: {}, inKey: null, inIds: null, cursor: null, limit: null }
    const query = {
      select() { return query },
      eq(key, value) { state.eqs[key] = value; return query },
      in(key, ids) { state.inKey = key; state.inIds = ids; return query },
      order() { return query },
      gt(key, value) { state.cursor = value; return query },
      limit(value) { state.limit = value; return query },
      then(resolve, reject) {
        const source = table === 'products' ? products : skus
        let rows = source.filter(row => Object.entries(state.eqs).every(([key, value]) => row[key] === value))
        if (state.inIds) rows = rows.filter(row => state.inIds.includes(row[state.inKey]))
        if (state.cursor != null) rows = rows.filter(row => row.id > state.cursor)
        rows = [...rows].sort((a, b) => String(a.id).localeCompare(String(b.id)))
        if (state.limit != null) rows = rows.slice(0, state.limit)
        Promise.resolve({ data: rows, error: null }).then(resolve, reject)
      },
    }
    return query
  } }
  const { GET } = loadPaymentModule('app/api/google-feed/route.js', {
    storefrontCopy,
    supabaseAdmin: db,
    variantUrl: variants.variantUrl,
    variantImage: variants.variantImage,
    merchantVariantAttributes: variants.merchantVariantAttributes,
    merchantFeedIds: variants.merchantFeedIds,
    skuLabel: variants.skuLabel,
    merchantSkuInStock: variants.merchantSkuInStock,
    readFineSilkFamily: async () => null,
    readWoodSpoolFamily: async () => null,
    readVintageCrinkleFamily: async () => null,
    toPlainParagraphs: text => [String(text || '')],
    displayImageUrl: src => src,
    fabricSkuColour: fabric.fabricSkuColour,
    sellablePublicProducts: fabric.sellablePublicProducts,
  }, '{ GET }')
  const response = await GET()
  assert.equal(response.status, 200)
  return response.text()
}

test('Google feed only emits sellable active variants and omits non-sellable or catalogue-only listings', async () => {
  const products = [
    { id: 'feed-sell', name: 'Sellable Ribbon', slug: 'sellable-ribbon', description: 'Silk', collection: 'fine-silk-ribbons', images: ['https://cdn.test/sell.jpg'], attribute_config: [], specifications: [], is_active: true },
    { id: 'feed-zero', name: 'Zero Ribbon', slug: 'zero-ribbon', description: 'Silk', collection: 'fine-silk-ribbons', images: ['https://cdn.test/zero.jpg'], attribute_config: [], specifications: [], is_active: true },
    { id: 'feed-nosku', name: 'No Sku Ribbon', slug: 'nosku-ribbon', description: 'Silk', collection: 'fine-silk-ribbons', images: ['https://cdn.test/nosku.jpg'], attribute_config: [], specifications: [], is_active: true },
    { id: 'feed-hidden', name: 'Hidden Ribbon', slug: 'hidden-ribbon', description: 'Silk', collection: 'fine-silk-ribbons', images: ['https://cdn.test/hidden.jpg'], attribute_config: [], specifications: [], is_active: false },
    { id: 'feed-catalogue', name: 'Catalogue Chiffon', slug: 'catalogue-chiffon', description: 'Silk', collection: 'silk-fabric', images: ['https://cdn.test/cat.jpg'], attribute_config: [{ name: 'Colour', options: [{ value: '孔雀蓝' }] }], specifications: [{ key: 'Catalogue only', value: 'Yes' }], is_active: true },
  ]
  const baseSku = { width_mm: 5, length_m: 1, stock_qty: 3, images: [], attributes: {}, colour: 'Pink' }
  const skus = [
    { ...baseSku, id: 's-sell', product_id: 'feed-sell', sku_code: 'SELL-1', price_gbp: 12, is_active: true },
    { ...baseSku, id: 's-zero', product_id: 'feed-zero', sku_code: 'ZERO-1', price_gbp: 0, is_active: true },
    { ...baseSku, id: 's-off-sku', product_id: 'feed-nosku', sku_code: 'OFF-1', price_gbp: 10, is_active: false },
    { ...baseSku, id: 's-hidden', product_id: 'feed-hidden', sku_code: 'HIDDEN-1', price_gbp: 10, is_active: true },
  ]
  const xml = await feedGet({ products, skus })
  assert.equal((xml.match(/<item>/g) || []).length, 1)
  assert.match(xml, /<g:id>SELL-1<\/g:id>/)
  assert.match(xml, /\?sku=s-sell<\/link>/)
  for (const excluded of ['ZERO-1', 'OFF-1', 'HIDDEN-1', 'feed-catalogue', 'catalogue-chiffon']) {
    assert.equal(xml.includes(excluded), false, `${excluded} should not be in the feed`)
  }
})
