const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadPaymentModule } = require('./helpers/load-payment-module.cjs')

const load = source => import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'))
const { storefrontCopy, searchTerms, catalogueSearchSpellings, STOREFRONT_ALIASES } = require('../lib/storefront-copy.js')
const fabric = import('../lib/fabric.js')
const redirectsSource = fs.readFileSync(path.resolve(__dirname, '../../../packages/core/lib/product-redirects.js'), 'utf8')

test('search spellings expand customer and supplier aliases in both directions', () => {
  assert.deepEqual(STOREFRONT_ALIASES, [
    ['China Red', 'Classic Red'],
    ['Chazi Yanhong', 'Vivid Blossoms'],
    ['Crêpe', 'Crepe'],
    ['Boutonnière', 'Buttonhole'],
  ])
  assert.ok(searchTerms('Classic Red').includes('China Red'))
  assert.ok(searchTerms('China Red').includes('Classic Red'))
  assert.ok(searchTerms('Buttonhole').includes('Boutonnière'))
  assert.ok(searchTerms('Boutonnière').includes('Buttonhole'))
  assert.ok(searchTerms('Crepe').includes('Crêpe'))
  assert.ok(searchTerms('Crepe Satin').includes('crêpe Satin'))
  assert.ok(searchTerms('Vivid Blossoms').includes('Chazi Yanhong'))
  assert.ok(catalogueSearchSpellings('Cr&ecirc;pe').includes('Crêpe'))
  // A literal query with no alias must not multiply database filters.
  assert.deepEqual(searchTerms('a\\%_,x)'), ['a\\%_,x)'])
})

test('search falls back to SKU colours and fabric colour spellings beyond product text', async () => {
  const f = await fabric
  const calls = []
  const supabase = {
    from(table) {
      const call = { table }
      const query = {
        select() { return query },
        in(key, ids) { call.ids = ids; return query },
        ilike(column, pattern) { call.column = column; call.pattern = pattern; return query },
        eq(key, value) {
          if (key !== 'is_active') call[key] = value
          return query
        },
        order() { return query },
        gt() { return query },
        async limit() {
          calls.push(call)
          if (table === 'product_skus') {
            if (Array.isArray(call.ids)) {
              return {
                data: call.ids.map(product_id => ({ id: 'sku-' + product_id, product_id, price_gbp: 10, is_active: true })),
                error: null,
              }
            }
            if (call.pattern?.includes('孔雀蓝')) return { data: [{ product_id: 'peacock' }], error: null }
            if (call.width_mm === 6) return { data: [{ product_id: 'six-mm' }], error: null }
            return { data: [], error: null }
          }
          if (call.ids) {
            const rows = [
              { id: 'peacock', name: 'Silk Chiffon', slug: 'chiffon', images: [], collection: 'silk-fabric', description: '' },
              { id: 'six-mm', name: 'Silk Ribbon', slug: 'ribbon', images: [], collection: 'fine-silk-ribbons', description: '' },
            ]
            return { data: rows.filter(row => call.ids.includes(row.id)), error: null }
          }
          return { data: [], error: null }
        },
      }
      return query
    },
  }
  const { GET } = loadPaymentModule('app/api/search/route.js', {
    storefrontCopy,
    sharedSearchTerms: searchTerms,
    fabricColourSearchTerms: f.fabricColourSearchTerms,
    productIsPubliclySellable: f.productIsPubliclySellable,
    supabase,
    NextResponse: Response,
    displayImageUrl: src => src,
  }, '{ GET }')
  const english = await (await GET({ url: 'https://example.test/?q=' + encodeURIComponent('Peacock Blue') })).json()
  assert.deepEqual(english.results.map(row => row.id), ['peacock'])
  assert.ok(calls.some(call => call.table === 'product_skus' && call.column === 'colour' && call.pattern.includes('孔雀蓝')))
  const width = await (await GET({ url: 'https://example.test/?q=' + encodeURIComponent('6mm') })).json()
  assert.deepEqual(width.results.map(row => row.id), ['six-mm'])
  assert.ok(calls.some(call => call.table === 'product_skus' && call.width_mm === 6))
})

test('fabric cards expose product id and unmapped supplier colours never leak in English', async () => {
  const f = await fabric
  const product = {
    id: 'fabric-card', name: '19 Momme Silk Chiffon', slug: 'chiffon', collection: 'silk-fabric',
    specifications: [
      { key: 'Fabric type', value: 'Chiffon' }, { key: 'Weight', value: '19 momme' },
      { key: 'Width', value: '114 cm' }, { key: 'Max continuous cut', value: '5 m' },
    ],
    attribute_config: [{ name: 'Colour', options: ['Peacock Blue', 'Unknown New Shade'] }],
  }
  const skus = [
    { id: 's1', colour: '孔雀蓝', colour_hex: '#0F7C8C', price_gbp: '20.00', stock_qty: 5, is_active: true },
    { id: 's2', colour: '未映射新色', colour_hex: '#123456', price_gbp: '22.00', stock_qty: 5, is_active: true },
  ]
  const card = f.fabricCollectionCard(product, skus)
  assert.equal(card.id, 'fabric-card')
  assert.deepEqual(card.fabric.colours.map(colour => colour.name), ['Peacock Blue', 'Unnamed colour'])
  assert.equal(f.fabricColourDisplayName('Not mapped'), 'Not mapped')
  assert.equal(f.fabricColourDisplayName('未映射新色'), 'Unnamed colour')
  const types = [{ value: 'Chiffon', slug: 'chiffon', nameEn: 'Chiffon', nameZh: '雪纺', isActive: true }]
  const errors = f.fabricPublishErrors(product, skus, types)
  assert.ok(errors.some(field => field.includes('颜色英文名缺失')))
  assert.ok(!errors.some(field => field.includes('未映射新色')), 'validation message does not echo the supplier colour')
})

test('duplicate raw fabric colours block publication while distinct shades share suffixed labels', async () => {
  const f = await fabric
  const product = {
    id: 'fabric-dupe', name: '19 Momme Silk Chiffon', slug: 'chiffon', collection: 'silk-fabric',
    specifications: [
      { key: 'Fabric type', value: 'Chiffon' }, { key: 'Weight', value: '19 momme' },
      { key: 'Width', value: '114 cm' }, { key: 'Max continuous cut', value: '5 m' },
    ],
    attribute_config: [{ name: 'Colour', options: [] }],
  }
  const types = [{ value: 'Chiffon', slug: 'chiffon', nameEn: 'Chiffon', nameZh: '雪纺', isActive: true }]
  const duplicate = [
    { id: 'a', colour: '珍珠白', colour_hex: '#EFE7D9', price_gbp: '20.00', stock_qty: 5, is_active: true },
    { id: 'b', colour: ' 珍珠白 ', colour_hex: '#EFE7D9', price_gbp: '21.00', stock_qty: 5, is_active: true },
  ]
  const errors = f.fabricPublishErrors(product, duplicate, types)
  assert.ok(errors.some(field => field.includes('颜色重复') && field.includes('珍珠白')))
  const shades = [
    { ...duplicate[0], id: 's1', colour: '1#珍珠白' },
    { ...duplicate[0], id: 's2', colour: '2#珍珠白' },
  ]
  assert.deepEqual(f.fabricColourLabels(shades).map(entry => [entry.skuId, entry.name]), [
    ['s1', 'Pearl White (Shade 1)'], ['s2', 'Pearl White (Shade 2)'],
  ])
  assert.deepEqual(f.fabricView(product, shades).fabric.colours.map(colour => colour.name), [
    'Pearl White (Shade 1)', 'Pearl White (Shade 2)',
  ])
})

test('fabric first screen defaults to the cheapest visible colour unless a visible SKU is requested', async () => {
  const f = await fabric
  const product = {
    id: 'fabric-price', name: '19 Momme Silk Chiffon', slug: 'chiffon', collection: 'silk-fabric',
    specifications: [
      { key: 'Fabric type', value: 'Chiffon' }, { key: 'Weight', value: '19 momme' },
      { key: 'Width', value: '114 cm' }, { key: 'Max continuous cut', value: '5 m' },
    ],
    attribute_config: [{ name: 'Colour', options: ['Pearl White', 'Oyster'] }],
  }
  const rawSkus = [
    { id: 'expensive', colour: 'Pearl White', colour_hex: '#EFE7D9', price_gbp: '30.00', stock_qty: 5, is_active: true },
    { id: 'cheap', colour: 'Oyster', colour_hex: '#C9BCA8', price_gbp: '22.00', stock_qty: 5, is_active: true },
  ]
  const ordered = f.orderFabricSkus(product, rawSkus)
  const view = f.fabricView(product, ordered)
  assert.equal(view.fabric.priceFrom, 22)
  assert.equal(view.fabric.colours[0].skuId, 'expensive', 'swatch order follows the configured colour order')
  assert.equal(f.initialFabricSku(view, ordered, '').id, 'cheap')
  assert.equal(f.initialFabricSku(view, ordered, 'expensive').id, 'expensive')

  const duplicateRaw = [...rawSkus, { id: 'hidden-dup', colour: 'Oyster', colour_hex: '#C9BCA8', price_gbp: '21.00', stock_qty: 5, is_active: true }]
  const duplicateOrdered = f.orderFabricSkus(product, duplicateRaw)
  const duplicateView = f.fabricView(product, duplicateOrdered)
  assert.equal(f.initialFabricSku(duplicateView, duplicateOrdered, 'hidden-dup').id, 'cheap',
    'a hidden duplicate ?sku= resolves to the visible equivalent colour')
})

function redirectDb({ settings, productsResult, productLookups }) {
  return {
    from(table) {
      const filters = {}
      const query = {
        select() { return query },
        eq(key, value) { filters[key] = value; return query },
        async maybeSingle() {
          if (table === 'settings') return settings
          productLookups.push(filters)
          return productsResult
        },
      }
      return query
    },
  }
}

test('renamed product redirects throw on database errors instead of turning old URLs into 404', async () => {
  const { findRenamedProduct } = await load(redirectsSource + '\n// redirects fixture')
  await assert.rejects(
    findRenamedProduct(redirectDb({ settings: { data: null, error: { message: 'Unavailable' } } }), 'old-slug'),
    /Unable to load product redirects/,
  )
  const lookups = []
  await assert.rejects(
    findRenamedProduct(redirectDb({
      settings: { data: { value: JSON.stringify({ 'old-slug': '70000000-0000-4000-8000-000000000001' }) }, error: null },
      productsResult: { data: null, error: { message: 'Unavailable' } }, productLookups: lookups,
    }), 'old-slug'),
    /Unable to resolve renamed product/,
  )
  assert.equal(lookups.length, 1)
})

test('corrupt or malformed redirect maps are ignored safely and validated entries resolve', async () => {
  const { findRenamedProduct } = await load(redirectsSource + '\n// redirects fixture 2')
  const errors = []
  const original = console.error
  console.error = (...args) => errors.push(args)
  try {
    for (const value of ['not json', '[]', 'null']) {
      const lookups = []
      assert.equal(await findRenamedProduct(redirectDb({
        settings: { data: { value }, error: null }, productsResult: { data: null, error: null }, productLookups: lookups,
      }), 'old-slug'), null)
      assert.equal(lookups.length, 0)
    }
    assert.ok(errors.length >= 3)
    const prototypeLookups = []
    assert.equal(await findRenamedProduct(redirectDb({
      settings: { data: { value: '{"constructor":"not-a-uuid"}' }, error: null },
      productsResult: { data: null, error: null }, productLookups: prototypeLookups,
    }), 'constructor'), null)
    assert.equal(prototypeLookups.length, 0)
  } finally { console.error = original }
  const moved = { id: '70000000-0000-4000-8000-000000000001', slug: 'new-slug', collection: 'fine-silk-ribbons', is_active: true }
  assert.deepEqual(await findRenamedProduct(redirectDb({
    settings: { data: { value: JSON.stringify({ 'old-slug': moved.id }) }, error: null },
    productsResult: { data: moved, error: null }, productLookups: [],
  }), 'old-slug'), moved)
})
