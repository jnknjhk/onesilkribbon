const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { resolveSitemap } = require('next/dist/build/webpack/loaders/metadata/resolve-route-data')
const { loadPaymentModule } = require('./helpers/load-payment-module.cjs')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const load = source => import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'))
const { storefrontCopy } = require('../lib/storefront-copy.js')
const variants = import('../lib/product-variants.js')
const fabricLib = import('../lib/fabric.js')
let moduleVersion = 0

async function loadSitemap(db) {
  globalThis.__sitemapDb = db
  const notesModule = 'data:text/javascript;base64,' + Buffer.from(read('lib/fine-silk-colour-notes.js')).toString('base64')
  const handFrayedNotesModule = 'data:text/javascript;base64,' + Buffer.from(read('lib/hand-frayed-colour-notes.js')).toString('base64')
  const vintageNotesModule = 'data:text/javascript;base64,' + Buffer.from(read('lib/vintage-crinkle-colour-notes.js')).toString('base64')
  const source = read('app/sitemap.js')
    .replace("import { unstable_cache } from 'next/cache'", 'const unstable_cache = fn => fn')
    .replace("import { supabaseAdmin } from '@osr/core/lib/supabase'", 'const supabaseAdmin = globalThis.__sitemapDb')
    .replace('@/lib/fine-silk-colour-notes', notesModule)
    .replace('@/lib/hand-frayed-colour-notes', handFrayedNotesModule)
    .replace('@/lib/vintage-crinkle-colour-notes', vintageNotesModule)
    .replace('@/lib/locale-paths', require('node:url').pathToFileURL(path.join(root, 'lib/locale-paths.js')).href)
    .replace('@/lib/fabric-seo', require('node:url').pathToFileURL(path.join(root, 'lib/fabric-seo.js')).href)
    .replace("import { sellablePublicProducts } from '@/lib/fabric'", "import { sellablePublicProducts } from '" + require('node:url').pathToFileURL(path.join(root, 'lib/fabric.js')).href + "'")
    .replace('@/lib/active-skus', require('node:url').pathToFileURL(path.join(root, 'lib/active-skus.js')).href)
    .replace('@/lib/storefront-nav', require('node:url').pathToFileURL(path.join(root, 'lib/storefront-nav.js')).href)
    .replace('@/lib/cache-tags', require('node:url').pathToFileURL(path.join(root, 'lib/cache-tags.js')).href)
  const module = await load(source + `\n// sitemap fixture ${++moduleVersion}`)
  return module.default
}

test('sitemap normalises legacy media, rejects private hosts and XML-encodes slugs', async () => {
  const products = [{
    id: 'p-1',
    slug: 'a&b<c',
    collection: 'silk&more',
    updated_at: '2026-01-02',
    images: [
      'http://127.0.0.1:8100/storage/v1/object/public/media/journal/legacy.jpg',
      'http://localhost:8100/storage/v1/object/public/media/journal/legacy-two.jpg',
      'http://127.0.0.1:9999/private.jpg',
      'http://10.0.0.5/internal.jpg',
      'http://192.168.1.4/router.jpg',
      'https://cdn.shopify.com/s/files/1/a.jpg',
      '/images/ok.jpg',
    ],
  }]
  const posts = [{
    id: 'j-1',
    slug: 'post&one',
    updated_at: '2026-01-03',
    cover_image: 'http://127.0.0.1:8100/storage/v1/object/public/media/journal/cover.jpg',
    sections: [],
  }]
  const skus = [{ id: 's-1', product_id: 'p-1', price_gbp: 12, is_active: true }]
  const db = { from: table => {
    const rows = table === 'products' ? products : table === 'product_skus' ? skus : posts
    let cursor = ''
    let inIds = null
    const builder = {
      select() { return builder },
      eq() { return builder },
      in(key, ids) { inIds = ids; return builder },
      order() { return builder },
      limit() { return builder },
      gt(field, value) { assert.equal(field, 'id'); cursor = value; return builder },
      then(resolve) {
        const data = rows
          .filter(row => table !== 'product_skus' || !inIds || inIds.includes(row.product_id))
          .filter(row => row.id > cursor)
          .slice(0, 500)
        resolve({ data, error: null })
      },
    }
    return builder
  } }
  try {
    const sitemap = await loadSitemap(db)
    const result = await sitemap()
    const product = result.find(row => String(row.url).includes('/collections/silk%26more/a%26b%3Cc'))
    assert.ok(product, 'product slug and collection are percent-encoded')
    assert.deepEqual(product.images, [
      'https://onesilkribbon.com/storage/v1/object/public/media/journal/legacy.jpg',
      'https://onesilkribbon.com/storage/v1/object/public/media/journal/legacy-two.jpg',
      'https://cdn.shopify.com/s/files/1/a.jpg',
      'https://onesilkribbon.com/images/ok.jpg',
    ])
    const journal = result.find(row => String(row.url).endsWith('/journal/post%26one'))
    assert.ok(journal)
    assert.deepEqual(journal.images, ['https://onesilkribbon.com/storage/v1/object/public/media/journal/cover.jpg'])
    const xml = resolveSitemap(result)
    assert.match(xml, /<loc>https:\/\/onesilkribbon\.com\/collections\/silk%26more\/a%26b%3Cc<\/loc>/)
    assert.match(xml, /<loc>https:\/\/onesilkribbon\.com\/journal\/post%26one<\/loc>/)
    assert.doesNotMatch(xml, /127\.0\.0\.1|10\.0\.0\.5|192\.168\.1\.4/)
  } finally { delete globalThis.__sitemapDb }
})

test('sitemap includes vintage crinkle lastmod, deduplicated sellable SKU images (capped at 20), and localized about/collections/faq', async () => {
  const products = [{
    id: 'p-vintage',
    slug: 'vintage-crinkle-silk-ribbon-black',
    collection: 'vintage-inspired-ribbons',
    updated_at: '2026-12-26T15:32:51.357Z',
    images: ['https://cdn.example/cover.jpg'],
    specifications: [],
    attribute_config: [],
  }]
  const skus = [
    ...Array.from({ length: 24 }, (_, idx) => ({
      id: `s-${String(idx).padStart(2, '0')}`,
      product_id: 'p-vintage',
      price_gbp: 19.9,
      is_active: true,
      images: [idx === 0 ? 'https://cdn.example/cover.jpg' : `https://cdn.example/swatch-${idx}.jpg`],
    })),
    { id: 's-zero', product_id: 'p-vintage', price_gbp: 0, is_active: true, images: ['https://cdn.example/zero.jpg'] },
    { id: 's-off', product_id: 'p-vintage', price_gbp: 19.9, is_active: false, images: ['https://cdn.example/off.jpg'] },
  ]
  const db = { from: table => {
    let cursor = ''
    let inIds = null
    const builder = {
      select() { return builder },
      eq() { return builder },
      in(_k, ids) { inIds = ids; return builder },
      order() { return builder },
      limit() { return builder },
      gt(_k, value) { cursor = value; return builder },
      then(resolve) {
        let rows = table === 'products' ? products : table === 'product_skus' ? skus : []
        if (inIds) rows = rows.filter(r => inIds.includes(r.product_id))
        rows = rows.filter(r => r.id > cursor)
        resolve({ data: rows, error: null })
      },
    }
    return builder
  } }
  try {
    const sitemap = await loadSitemap(db)
    const result = await sitemap()
    const vintage = result.find(row => row.url.endsWith('/vintage-inspired-ribbons/vintage-crinkle-silk-ribbon-black'))
    assert.ok(vintage)
    assert.equal(vintage.lastModified.toISOString(), '2026-12-29T00:00:00.000Z')
    assert.equal(vintage.images.length, 20)
    assert.equal(vintage.images[0], 'https://cdn.example/cover.jpg')
    assert.ok(vintage.images.includes('https://cdn.example/swatch-1.jpg'))
    assert.ok(!vintage.images.includes('https://cdn.example/zero.jpg'))
    assert.ok(!vintage.images.includes('https://cdn.example/off.jpg'))

    const vintageCollection = result.find(row => row.url === 'https://onesilkribbon.com/collections/vintage-inspired-ribbons')
    assert.equal(vintageCollection.lastModified.toISOString(), '2026-12-29T00:00:00.000Z')

    for (const suffix of ['/about', '/collections', '/faq']) {
      const entries = result.filter(row => new URL(row.url).pathname.endsWith(suffix))
      assert.equal(entries.length, 7, suffix)
      assert.equal(entries[0].alternates.languages['x-default'], `https://onesilkribbon.com${suffix}`)
    }
  } finally { delete globalThis.__sitemapDb }
})

function feedDb(products, skus) {
  const queries = []
  function result(state) {
    let rows = state.table === 'products' ? products : skus
    if (state.table === 'products') {
      if (!state.hasLimit) return rows.slice(0, 500)
      if (state.gt != null) rows = rows.filter(row => row.id > state.gt)
      return [...rows].sort((a, b) => a.id.localeCompare(b.id)).slice(0, state.limit)
    }
    if (state.inIds) rows = rows.filter(row => state.inIds.includes(row.product_id))
    if (state.gt != null) rows = rows.filter(row => row.id > state.gt)
    return [...rows].sort((a, b) => a.id.localeCompare(b.id)).slice(0, state.limit || 500)
  }
  return {
    queries,
    supabase: { from(table) {
      const state = { table, hasLimit: false, gt: null, limit: 500, inIds: null }
      const query = {
        select() { return query },
        eq() { return query },
        in(key, ids) { state.inIds = ids; return query },
        order() { return query },
        gt(field, value) { state.gt = value; return query },
        limit(value) { state.limit = value; state.hasLimit = true; queries.push(state); return query },
        then(resolve, reject) { Promise.resolve({ data: result(state), error: null }).then(resolve, reject) },
      }
      return query
    } },
  }
}

async function feedGet({ products, skus }) {
  const v = await variants
  const f = await fabricLib
  const db = feedDb(products, skus)
  const { GET } = loadPaymentModule('app/api/google-feed/route.js', {
    storefrontCopy,
    supabaseAdmin: db.supabase,
    variantUrl: v.variantUrl,
    variantImage: v.variantImage,
    merchantVariantAttributes: v.merchantVariantAttributes,
    merchantFeedIds: v.merchantFeedIds,
    skuLabel: v.skuLabel,
    merchantSkuInStock: v.merchantSkuInStock,
    readFineSilkFamily: async () => null,
    readWoodSpoolFamily: async () => null,
    readVintageCrinkleFamily: async () => null,
    toPlainParagraphs: text => [String(text || '')],
    displayImageUrl: src => src,
    sellablePublicProducts: f.sellablePublicProducts,
  }, '{ GET }')
  const response = await GET()
  assert.equal(response.status, 200)
  return { xml: await response.text(), queries: db.queries }
}

test('Google feed reads active products beyond the PostgREST cap in stable pages', async () => {
  const products = Array.from({ length: 1001 }, (_, index) => ({
    id: `p-${String(index).padStart(4, '0')}`,
    name: 'Silk Ribbon',
    slug: `ribbon-${index}`,
    description: 'Silk',
    collection: 'fine-silk-ribbons',
    images: ['https://cdn.example/ribbon.jpg'],
    attribute_config: [],
    specifications: [],
    is_active: true,
  }))
  const skus = products.map((product, index) => ({
    id: `s-${String(index).padStart(4, '0')}`,
    product_id: product.id,
    sku_code: `SKU-${index}`,
    colour: 'Pink',
    width_mm: 5,
    length_m: 10,
    price_gbp: 10,
    stock_qty: 2,
    images: [],
    attributes: {},
    is_active: true,
  }))
  const { xml, queries } = await feedGet({ products, skus })
  assert.equal((xml.match(/<item>/g) || []).length, 1001)
  assert.match(xml, /<g:id>SKU-1000<\/g:id>/)
  assert.ok(queries.filter(query => query.table === 'products' && query.hasLimit).length >= 2,
    'the capped probe triggers cursor-paginated product reads')
})

test('fabric feed matches the product page: hidden duplicate colours are skipped and shades keep suffixes', async () => {
  const product = {
    id: 'fabric-feed',
    name: '19 Momme Silk Chiffon',
    slug: 'chiffon',
    description: 'Silk',
    collection: 'silk-fabric',
    images: ['https://cdn.example/fabric.jpg'],
    attribute_config: [{ name: 'Colour', options: [] }],
    specifications: [{ key: 'Max continuous cut', value: '5 m' }],
    is_active: true,
  }
  const base = { product_id: product.id, width_mm: null, length_m: null, price_gbp: 20, stock_qty: 5, images: [], attributes: {}, is_active: true }
  const skus = [
    { ...base, id: 's-1', sku_code: 'A', colour: '孔雀蓝' },
    { ...base, id: 's-2', sku_code: 'B', colour: '孔雀蓝' },
    { ...base, id: 's-3', sku_code: 'C', colour: '1#珍珠白' },
    { ...base, id: 's-4', sku_code: 'D', colour: '2#珍珠白' },
  ]
  const { xml } = await feedGet({ products: [product], skus })
  assert.equal((xml.match(/<item>/g) || []).length, 3, 'the duplicate raw colour is not submitted')
  assert.ok(xml.includes('<g:color>Peacock Blue</g:color>'))
  assert.ok(xml.includes('<g:color>Pearl White (Shade 1)</g:color>'))
  assert.ok(xml.includes('<g:color>Pearl White (Shade 2)</g:color>'))
  assert.doesNotMatch(xml, /<g:color>孔雀蓝<\/g:color>|<g:color>珍珠白<\/g:color>/)
})
