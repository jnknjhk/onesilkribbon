const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { storefrontProduct } = require('../lib/storefront-copy.js')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')

test('fabric type pages only list publicly sellable fabrics and keep catalogue-only colours', async () => {
  const products = [
    { id: 'p-good', name: 'Good Chiffon', slug: 'good-chiffon', collection: 'silk-fabric', first_image: 'good.jpg', specifications: [{ key: 'Fabric type', value: 'Chiffon' }], attribute_config: [], is_active: true },
    { id: 'p-zero', name: 'Zero Chiffon', slug: 'zero-chiffon', collection: 'silk-fabric', first_image: 'zero.jpg', specifications: [{ key: 'Fabric type', value: 'Chiffon' }], attribute_config: [], is_active: true },
    { id: 'p-nosku', name: 'No SKU Chiffon', slug: 'nosku-chiffon', collection: 'silk-fabric', first_image: 'nosku.jpg', specifications: [{ key: 'Fabric type', value: 'Chiffon' }], attribute_config: [], is_active: true },
    {
      id: 'p-catalogue', name: 'Catalogue Chiffon', slug: 'catalogue-chiffon', collection: 'silk-fabric', first_image: 'catalogue.jpg',
      specifications: [{ key: 'Fabric type', value: 'Chiffon' }, { key: 'Catalogue only', value: 'Yes' }],
      attribute_config: [{ name: 'Colour', options: [{ value: '孔雀蓝' }] }], is_active: true,
    },
    {
      id: 'p-empty', name: 'Empty Catalogue', slug: 'empty-catalogue', collection: 'silk-fabric', first_image: 'empty.jpg',
      specifications: [{ key: 'Fabric type', value: 'Chiffon' }, { key: 'Catalogue only', value: 'Yes' }],
      attribute_config: [], is_active: true,
    },
  ]
  const skus = [
    { id: 's1', product_id: 'p-good', price_gbp: 12, is_active: true },
    { id: 's2', product_id: 'p-zero', price_gbp: 0, is_active: true },
    { id: 's3', product_id: 'p-catalogue', price_gbp: 0, is_active: true },
  ]
  const supabaseAdmin = { from(table) {
    const state = { table, eqs: {}, inKey: null, inValues: null, range: null, limit: null, cursor: null }
    const query = {
      select: () => query,
      eq: (key, value) => { state.eqs[key] = value; return query },
      in: (key, values) => { state.inKey = key; state.inValues = values; return query },
      order: () => query,
      range: (from, to) => { state.range = [from, to]; return query },
      limit: value => { state.limit = value; return query },
      gt: (key, value) => { state.cursor = value; return query },
      then: (resolve, reject) => {
        let rows = table === 'products' ? products : skus
        rows = rows.filter(row => Object.entries(state.eqs).every(([key, value]) => row[key] === value))
        if (state.inKey) rows = rows.filter(row => state.inValues.includes(row[state.inKey]))
        if (state.cursor != null) rows = rows.filter(row => String(row.id) > String(state.cursor))
        if (state.range) rows = rows.slice(state.range[0], state.range[1] + 1)
        if (state.limit != null) rows = rows.slice(0, state.limit)
        Promise.resolve({ data: rows, error: null }).then(resolve, reject)
      },
    }
    return query
  } }

  const source = read('lib/fabric-type-pages-server.js')
  const { readActiveSkuRows } = await import(require('node:url').pathToFileURL(path.join(root, 'lib/active-skus.js')).href)
  const prefix = source.slice(source.indexOf('const getTypePage = cache'), source.indexOf('\nexport async function getFabricTypePage'))
  const getTypePage = new Function(
    'cache', 'unstable_cache', 'supabaseAdmin', 'storefrontProduct', 'sellablePublicProducts', 'fabricTypePages',
    'getPublicFabricTypes', 'FABRIC_COLLECTION', 'matchesFabricType', 'displayImageUrl', 'STOREFRONT_CATALOG_CACHE_TAG',
    'readActiveSkuRows',
    prefix + '\nreturn getTypePage'
  )(
    fn => fn, fn => fn, supabaseAdmin, storefrontProduct, require('../lib/fabric.js').sellablePublicProducts,
    [{ id: 'chiffon', title: 'Chiffon', path: '/collections/silk-fabric/types/chiffon' }],
    async () => [], 'silk-fabric', product => Array.isArray(product.specifications), src => src,
    'storefront-catalog', readActiveSkuRows,
  )
  const page = await getTypePage('chiffon')
  assert.deepEqual(page.products.map(product => product.slug), ['good-chiffon', 'catalogue-chiffon'])
  assert.equal(page.featured.slug, 'good-chiffon')
  assert.match(source, /sellablePublicProducts\(rows, skusByProduct\)/)
  assert.match(source, /\.range\(offset, offset \+ pageSize - 1\)/)
})
