const { test } = require('node:test')
const assert = require('node:assert/strict')
const { merchantVariantAttributes, validSkus, variantUrl } = require('../lib/product-variants.js')
const fs = require('node:fs')
const path = require('node:path')

const source = fs.readFileSync(path.join(__dirname, '../app/products/[slug]/page.jsx'), 'utf8')
const splitSource = fs.readFileSync(path.join(__dirname, '../lib/product-splits.js'), 'utf8')
const productRedirectPath = new Function('variantUrl',
  splitSource.replace(/^import .*\r?\n/gm, '').replace(/^export /gm, '') + '\nreturn productRedirectPath',
)((url, sku) => `${url}?sku=${encodeURIComponent(sku.id)}`)
const current = { id: 'consolidated', slug: '2mm-mulberry-silk-ribbon', collection: 'fine-silk-ribbons', is_active: true }

test('sibling ribbon colours and wooden spool sizes retain their original option links and active SKU filters', async () => {
  const load = (source, bindings, result) => new Function(...Object.keys(bindings),
    source.replace(/^import .*\r?\n/gm, '').replace(/^export /gm, '') + '\nreturn ' + result,
  )(...Object.values(bindings))
  const splits = load(splitSource, { validSkus, variantUrl }, '({ FINE_SILK_SPLIT, WOOD_SPOOL_SPLIT, VINTAGE_CRINKLE_SPLIT, splitProductChoices })')
  const choices = (file, exported) => load(fs.readFileSync(path.join(__dirname, '../lib', file), 'utf8'),
    { ...splits, merchantVariantAttributes }, exported)
  const filters = []
  const db = {
    from(table) {
      assert.equal(table, 'products')
      const rows = [
        { id: 'product', slug: 'sibling', images: ['photo.webp'], product_skus: [
          { id: 'free', width_mm: 2, colour: 'Chalk', price_gbp: '0' },
          { id: 'good', width_mm: 4, colour: 'Pink', price_gbp: '5' },
        ] },
        { id: 'empty', slug: 'empty', product_skus: [] },
      ]
      return {
        select() { return this },
        eq(key, value) { filters.push([key, value]); return this },
        in(key, values) { filters.push([key, values]); return this },
        order() { return this },
        then(resolve) { return resolve({ data: rows }) },
      }
    },
  }
  const colours = await choices('fine-silk-ribbons.js', 'fineSilkColourChoices')(db, { colours: { product: 'Pink', empty: 'Empty' } })
  const sizes = await choices('wooden-spools.js', 'woodSpoolSizeChoices')(db, { sizes: { product: '2cm*3cm', empty: 'Empty' } })
  const vintage = await choices('vintage-crinkle-ribbons.js', 'vintageCrinkleColourChoices')(db, { colours: { product: 'Black', empty: 'Empty' } })
  assert.deepEqual(colours, [{ id: 'product', name: 'Pink', path: '/collections/fine-silk-ribbons/sibling', image: 'photo.webp', sizes: { '4mm': 'good' }, firstSkuId: 'good' }])
  assert.deepEqual(sizes, [{ id: 'product', name: '2 × 3 cm', path: '/collections/studio-tools/sibling', finishes: { Pink: 'good' }, firstSkuId: 'good' }])
  assert.deepEqual(vintage, [{ id: 'product', name: 'Black', path: '/collections/vintage-inspired-ribbons/sibling', image: 'photo.webp', sizes: {}, firstSkuId: 'good' }])
  assert.deepEqual(filters, [
    ['collection', 'fine-silk-ribbons'], ['is_active', true], ['product_skus.is_active', true], ['id', ['product', 'empty']],
    ['collection', 'studio-tools'], ['is_active', true], ['product_skus.is_active', true], ['id', ['product', 'empty']],
    ['collection', 'vintage-inspired-ribbons'], ['is_active', true], ['product_skus.is_active', true], ['id', ['product', 'empty']],
  ])
})

function harness({ products = [current], skus = [], moved = {}, failSlug, splitTarget = null, woodTarget = null, vintageTarget = null } = {}) {
  const queries = []
  const supabaseServer = { from(table) {
    assert.ok(table === 'products' || table === 'product_skus')
    const filters = {}
    let minimumPrice
    return {
      select() { return this },
      eq(key, value) { filters[key] = value; return this },
      gt(key, value) { assert.equal(key, 'price_gbp'); minimumPrice = value; return this },
      async maybeSingle() {
        if (table === 'product_skus') {
          const data = skus.find(sku => sku.price_gbp > minimumPrice &&
            Object.entries(filters).every(([key, value]) => sku[key] === value)) || null
          return { data, error: null }
        }
        queries.push({ ...filters })
        if (filters.slug === failSlug) return { data: null, error: { message: 'Database unavailable' } }
        return { data: products.find(p => Object.entries(filters).every(([key, value]) => p[key] === value)) || null, error: null }
      },
    }
  } }
  const render = new Function('supabaseServer', 'permanentRedirect', 'notFound', 'findRenamedProduct', 'FINE_SILK_SOURCE_SLUG', 'fineSilkLegacyTarget', 'WOOD_SPOOL_SPLIT', 'VINTAGE_CRINKLE_SPLIT', 'splitLegacyTarget', 'productRedirectPath',
    source.replace(/^import .*\r?\n/gm, '').replace(/^export const /gm, 'const ').replace('export default async function', 'async function') + '\nreturn LegacyProductRedirect',
  )(
    supabaseServer,
    target => { throw Object.assign(new Error('Redirect'), { target }) },
    () => { throw Object.assign(new Error('Not found'), { notFound: true }) },
    async (_db, slug) => Object.hasOwn(moved, slug) ? moved[slug] : null,
    current.slug, async () => splitTarget,
    { sourceSlug: 'artisan-wooden-spools', collection: 'studio-tools' },
    { sourceSlug: '10mm-vintage-crinkle-silk-ribbon-on-wooden-spool-100-pure-mulberry-silk', collection: 'vintage-inspired-ribbons' },
    async (_db, split) => split.collection === 'vintage-inspired-ribbons' ? vintageTarget : woodTarget,
    productRedirectPath,
  )
  return { render, queries }
}

test('confirmed 4mm and 7mm Shopify URLs redirect to the consolidated product without obsolete parameters', async () => {
  for (const width of [4, 7]) {
    const { render, queries } = harness()
    await assert.rejects(render({
      params: Promise.resolve({ slug: `${width}mm-mulberry-silk-ribbon` }),
      searchParams: Promise.resolve({ variant: width === 4 ? '44919945461807' : '44919957618735', country: 'DE', currency: 'GBP' }),
    }), error => error.target === '/collections/fine-silk-ribbons/2mm-mulberry-silk-ribbon')
    assert.ok(queries.every(query => query.is_active === true))
  }
})

test('the old wooden spool URL lands on the selected size after the parent is retired', async () => {
  const target = '/collections/studio-tools/artisan-wooden-spool-2-3-x-3cm?sku=known'
  const { render } = harness({ products: [], woodTarget: target })
  await assert.rejects(render({ params: { slug: 'artisan-wooden-spools' }, searchParams: { sku: 'known' } }), error => error.target === target)
})

test('the old vintage crinkle URL lands on the selected colour after the parent is retired', async () => {
  const target = '/collections/vintage-inspired-ribbons/vintage-crinkle-silk-ribbon-black?sku=known'
  const { render } = harness({ products: [], vintageTarget: target })
  await assert.rejects(render({
    params: { slug: '10mm-vintage-crinkle-silk-ribbon-on-wooden-spool-100-pure-mulberry-silk' },
    searchParams: { sku: 'known' },
  }), error => error.target === target)
})

test('known Shopify aliases can reach the split series after the original product is retired', async () => {
  const target = '/collections/fine-silk-ribbons'
  const { render } = harness({ products: [], splitTarget: target })
  await assert.rejects(render({ params: { slug: '4mm-mulberry-silk-ribbon' } }), error => error.target === target)
})

test('an exact active product wins over the historical alias and uses its actual collection', async () => {
  const exact = { slug: '4mm-mulberry-silk-ribbon', collection: 'another-collection', is_active: true }
  const { render, queries } = harness({ products: [current, exact] })
  await assert.rejects(render({ params: { slug: exact.slug } }), error => error.target === '/collections/another-collection/4mm-mulberry-silk-ribbon')
  assert.equal(queries.length, 1)
})

test('aliases follow the consolidated product if it has subsequently been renamed', async () => {
  const { render } = harness({ products: [], moved: { [current.slug]: { slug: 'fine-silk-spool', collection: 'fine-silk-ribbons' } } })
  await assert.rejects(render({ params: { slug: '7mm-mulberry-silk-ribbon' } }), error => error.target === '/collections/fine-silk-ribbons/fine-silk-spool')
})

test('unknown slugs, absent alias targets and inactive products remain not found', async () => {
  for (const [slug, products] of [
    ['unknown-ribbon', [current]],
    ['constructor', [current]],
    ['toString', [current]],
    ['13mm-mulberry-silk-ribbon', [current]],
    ['4mm-mulberry-silk-ribbon', []],
    ['7mm-mulberry-silk-ribbon', [{ ...current, is_active: false }]],
  ]) {
    const { render } = harness({ products })
    await assert.rejects(render({ params: { slug } }), error => error.notFound === true)
  }
})

test('database failures do not turn legacy products into false 404 responses', async () => {
  for (const failSlug of ['4mm-mulberry-silk-ribbon', current.slug]) {
    const { render } = harness({ failSlug })
    await assert.rejects(render({ params: { slug: '4mm-mulberry-silk-ribbon' } }), /Unable to resolve product redirect/)
  }
})

test('exact and renamed legacy routes keep only a valid SKU of the target product', async () => {
  const skuId = '777410c1-2828-463b-b845-e2de0a0790c8'
  const skus = [
    { id: skuId, product_id: current.id, is_active: true, price_gbp: 12 },
    { id: 'aaaaaaaa-0000-0000-0000-000000000001', product_id: 'other', is_active: true, price_gbp: 12 },
    { id: 'aaaaaaaa-0000-0000-0000-000000000002', product_id: current.id, is_active: false, price_gbp: 12 },
    { id: 'aaaaaaaa-0000-0000-0000-000000000003', product_id: current.id, is_active: true, price_gbp: 0 },
  ]
  const { render } = harness({ skus, moved: { 'old-slug': current } })
  const expected = `/collections/${current.collection}/${current.slug}`

  for (const slug of [current.slug, 'old-slug']) {
    await assert.rejects(render({ params: { slug }, searchParams: { sku: skuId.toUpperCase(), currency: 'GBP' } }),
      error => error.target === `${expected}?sku=${skuId}`)
    for (const sku of [...skus.slice(1).map(item => item.id), 'unknown', [skuId, skuId]]) {
      await assert.rejects(render({ params: { slug }, searchParams: { sku } }), error => error.target === expected)
    }
  }
})

test('existing exact and renamed product redirects remain available', async () => {
  const exact = harness()
  await assert.rejects(exact.render({ params: { slug: current.slug } }), error => error.target === '/collections/fine-silk-ribbons/2mm-mulberry-silk-ribbon')
  const renamed = harness({ products: [], moved: { espresso: { slug: 'espresso-brown', collection: 'hand-frayed-silk-ribbons' } } })
  await assert.rejects(renamed.render({ params: { slug: 'espresso' } }), error => error.target === '/collections/hand-frayed-silk-ribbons/espresso-brown')
})
