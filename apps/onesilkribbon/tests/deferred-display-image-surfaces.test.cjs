const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const manifest = JSON.parse(read('lib/display-image-manifest.json'))

test('server resolver leaves already-resolved display variants unchanged', async () => {
  const { createDisplayImageUrl } = await import(pathToFileURL(path.join(root, 'lib/display-image-core.mjs')).href)
  const displayImageUrl = createDisplayImageUrl(manifest)
  const sources = [
    '/images/silk-gallery/hero-desktop.jpg',
    Object.keys(manifest).find(key => key.startsWith('https://cdn.shopify.com/')),
    Object.keys(manifest).find(key => key.startsWith('/storage/v1/object/public/products/')),
    '/storage/v1/object/public/media/product/1700000000-abcdef123456-webpv1.jpg',
  ]
  for (const source of sources) {
    const mapped = displayImageUrl(source)
    assert.notEqual(mapped, source, `${source} should map`)
    assert.equal(displayImageUrl(mapped), mapped, `${mapped} should be idempotent`)
  }
})

test('product page maps client media and keeps an original lookup without mutating schema data', () => {
  const source = read('app/collections/[slug]/[productSlug]/page.jsx')
  const start = source.indexOf('  const originalImages = {}')
  const endMarker = '  const clientFabricProduct = fabricProduct ? mapFabricProductMedia(fabricProduct) : null'
  const end = source.indexOf(endMarker, start)
  assert.ok(start > 0 && end > start, 'product media mapping block changed')
  const block = source.slice(start, end + endMarker.length)
  const compile = new Function(
    'displayImageUrl', 'product', 'orderedSkus', 'related', 'colours', 'spoolSizes', 'fabricProduct', 'initialSku',
    `${block}\nreturn { originalImages, clientProduct, clientSkus, clientInitialSku, clientRelated, clientColours, clientSpoolSizes, clientFabricProduct }`,
  )
  const displayImageUrl = value => typeof value === 'string' && value.startsWith('/raw/') ? `mapped:${value}` : value
  const product = {
    id: 'p1', name: 'Ribbon', collection: 'fine-silk-ribbons',
    images: ['/raw/product.jpg', 'https://example.org/external.jpg'],
    attribute_config: [{ name: 'Colour', options: [{ value: 'Red', image: '/raw/option.jpg' }, 'Blue', { value: 'Green', image: null }] }],
  }
  const orderedSkus = [
    {
      id: 's1', price_gbp: 10, images: ['/raw/sku.jpg'],
      attribute_config: [{ name: 'Colour', options: [{ value: 'Red', image: '/raw/sku-option.jpg' }] }],
    },
    { id: 's2', price_gbp: 12, images: [] },
  ]
  const related = [{ id: 'r1', name: 'Related', images: ['/raw/related.jpg'] }]
  const colours = [{ id: 'c1', path: '/collections/x/c1', firstSkuId: 's1', name: 'Red', image: '/raw/choice.jpg', images: ['/raw/choice-gallery.jpg'], sizes: {} }]
  const spoolSizes = [{ id: 'c2', name: 'Small', image: '/raw/spool.jpg', finishes: {} }]
  const fabricProduct = {
    id: 'f1', name: 'Fabric', collection: 'silk-fabric',
    images: ['/raw/fabric-top.jpg'],
    attribute_config: [{ name: 'Colour', options: [{ value: 'Red', image: '/raw/fabric-option.jpg' }] }],
    fabric: {
      image: '/raw/fabric-top.jpg',
      images: ['/raw/fabric-top.jpg', '/raw/fabric-detail.jpg'],
      colours: [{ skuId: 's1', name: 'Red', image: '/raw/fabric-colour.jpg' }, { name: 'No Photo', image: null }],
    },
  }
  const initialSku = { id: 's1', images: ['/raw/sku.jpg'] }

  const result = compile(displayImageUrl, product, orderedSkus, related, colours, spoolSizes, fabricProduct, initialSku)

  assert.deepEqual(result.clientProduct.images, ['mapped:/raw/product.jpg', 'https://example.org/external.jpg'])
  assert.equal(result.clientProduct.attribute_config[0].options[0].image, 'mapped:/raw/option.jpg')
  assert.equal(result.clientProduct.attribute_config[0].options[2].image, null)
  assert.deepEqual(result.clientSkus[0].images, ['mapped:/raw/sku.jpg'])
  assert.equal(result.clientSkus[0].attribute_config[0].options[0].image, 'mapped:/raw/sku-option.jpg')
  assert.deepEqual(result.clientInitialSku.images, ['mapped:/raw/sku.jpg'])
  assert.deepEqual(result.clientRelated[0].images, ['mapped:/raw/related.jpg'])
  assert.equal(result.clientColours[0].image, 'mapped:/raw/choice.jpg')
  assert.deepEqual(result.clientColours[0].images, ['mapped:/raw/choice-gallery.jpg'])
  assert.equal(result.clientSpoolSizes[0].image, 'mapped:/raw/spool.jpg')
  assert.deepEqual(result.clientFabricProduct.images, ['mapped:/raw/fabric-top.jpg'])
  assert.equal(result.clientFabricProduct.attribute_config[0].options[0].image, 'mapped:/raw/fabric-option.jpg')
  assert.equal(result.clientFabricProduct.fabric.image, 'mapped:/raw/fabric-top.jpg')
  assert.deepEqual(result.clientFabricProduct.fabric.images, ['mapped:/raw/fabric-top.jpg', 'mapped:/raw/fabric-detail.jpg'])
  assert.equal(result.clientFabricProduct.fabric.colours[0].image, 'mapped:/raw/fabric-colour.jpg')
  assert.equal(result.clientFabricProduct.fabric.colours[1].image, null)

  assert.equal(result.originalImages['mapped:/raw/product.jpg'], '/raw/product.jpg')
  assert.equal(result.originalImages['mapped:/raw/option.jpg'], '/raw/option.jpg')
  assert.equal(result.originalImages['mapped:/raw/sku.jpg'], '/raw/sku.jpg')
  assert.equal(result.originalImages['mapped:/raw/related.jpg'], '/raw/related.jpg')
  assert.equal(result.originalImages['mapped:/raw/choice.jpg'], '/raw/choice.jpg')
  assert.equal(result.originalImages['mapped:/raw/spool.jpg'], '/raw/spool.jpg')
  assert.equal(result.originalImages['mapped:/raw/fabric-detail.jpg'], '/raw/fabric-detail.jpg')
  assert.equal(Object.hasOwn(result.originalImages, 'https://example.org/external.jpg'), false)

  assert.equal(product.images[0], '/raw/product.jpg')
  assert.equal(product.attribute_config[0].options[0].image, '/raw/option.jpg')
  assert.equal(orderedSkus[0].images[0], '/raw/sku.jpg')
  assert.equal(fabricProduct.images[0], '/raw/fabric-top.jpg')
  assert.equal(fabricProduct.fabric.image, '/raw/fabric-top.jpg')
  assert.equal(fabricProduct.fabric.colours[0].image, '/raw/fabric-colour.jpg')
  assert.match(source, /productGroupSchema\(product, schemaSkus, productUrl, shippingDetails, returnPolicy, group \|\| spoolGroup, displayImageUrl\)/)
  assert.ok((source.match(/originalImages=\{originalImages\}/g) || []).length >= 2, 'both product clients receive originalImages')
})

test('product and fabric clients pass original images to full-resolution links', () => {
  const productClient = read('app/collections/[slug]/[productSlug]/ProductClient.jsx')
  assert.match(productClient, /originalImages = \{\}/)
  assert.match(productClient, /<FullResolutionImageLink src=\{images\[imgIdx\]\} originalSrc=\{originalImages\[images\[imgIdx\]\]\} \/>/)

  const fabricClient = read('components/fabric/FabricProductClient.jsx')
  assert.match(fabricClient, /<FabricCatalogueDetail product=\{props\.product\} typePage=\{props\.typePage\} originalImages=\{props\.originalImages\} \/>/)
  assert.match(fabricClient, /originalImages = \{\}/)
  const links = fabricClient.match(/<FullResolutionImageLink\b[^>]*\/>/g) || []
  assert.equal(links.length, 2)
  for (const link of links) assert.match(link, /originalSrc=\{originalImages\[image\]\}/)
})

test('storefront surfaces resolve display images on the server before rendering', () => {
  for (const file of [
    'app/page.jsx',
    'app/collections/page.jsx',
    'app/collections/[slug]/page.jsx',
    'app/collections/silk-ribbons/page.jsx',
    'app/collections/silk-fabric/types/[type]/page.jsx',
    'app/collections/[slug]/[productSlug]/page.jsx',
    'app/api/search/route.js',
  ]) {
    assert.match(read(file), /import \{ displayImageUrl \} from '@\/lib\/display-image'/, file)
  }
  assert.match(read('app/page.jsx'), /imgMap\[row\.key\] = displayImageUrl\(normalizeMediaUrl\(row\.url\)\)/)
  assert.match(read('app/collections/page.jsx'), /\.map\(row => \[row\.key, displayImageUrl\(row\.url\)\]\)/)
  assert.match(read('app/collections/silk-ribbons/page.jsx'), /imageMap\[`home_col_\$\{house\.slug\}`\] \|\| displayImageUrl\(items\.find\(product => product\.first_image\)\?\.first_image\)/)
  assert.match(read('app/collections/silk-fabric/types/[type]/page.jsx'), /first_image: displayImageUrl\(product\.first_image\)/)
  assert.match(read('app/api/search/route.js'), /images: Array\.isArray\(images\) \? images\.map\(image => displayImageUrl\(image\)\) : images/)
})

test('search route maps result images on the server before returning json', async () => {
  const source = read('app/api/search/route.js').replace(/^import .*$/gm, '').replace(/^export /gm, '')
  const products = [{
    id: 'p1', name: 'Silk Ribbon', slug: 'silk-ribbon', collection: 'fine-silk-ribbons', description: 'Silk',
    images: ['/raw/search.jpg', 'https://example.org/external.jpg'], search_text: 'silk ribbon', is_active: true,
  }]
  const skus = [{ id: 's1', product_id: 'p1', price_gbp: 10, is_active: true, colour: 'Red', colour_search: 'red', search_text: 'silk ribbon' }]
  const supabase = {
    from(table) {
      const query = {
        select() { return query },
        eq() { return query },
        in() { return query },
        ilike() { return query },
        order() { return query },
        gt() { return query },
        limit(n) {
          const rows = table === 'products' ? products : skus
          return Promise.resolve({ data: rows.slice(0, n), error: null })
        },
        then(resolve, reject) {
          Promise.resolve({ data: table === 'products' ? products : skus, error: null }).then(resolve, reject)
        },
      }
      return query
    },
  }
  const GET = new Function(
    'storefrontCopy', 'sharedSearchTerms', 'fabricColourSearchTerms', 'productIsPubliclySellable',
    'supabase', 'NextResponse', 'sharedClientIpKey', 'sharedTrustedClientIp', 'displayImageUrl',
    `${source};return GET`,
  )(
    value => value, value => [value], () => [], (product, rows) => rows.some(row => row.is_active !== false && Number(row.price_gbp) > 0),
    supabase, Response, () => 'unknown', () => null,
    value => typeof value === 'string' && value.startsWith('/raw/') ? `mapped:${value}` : value,
  )
  const response = await GET({ url: 'https://example.test/api/search?q=silk' })
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.results.length, 1)
  assert.deepEqual(body.results[0].images, ['mapped:/raw/search.jpg', 'https://example.org/external.jpg'])
})
