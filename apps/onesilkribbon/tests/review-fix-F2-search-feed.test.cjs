const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { storefrontCopy, searchTerms } = require('../lib/storefront-copy.js')
const { decodeXML } = require('entities')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const strip = source => source.replace(/^import .*$/gm, '').replace(/^export /gm, '')

function ilike(pattern) {
  let out = '^'
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i]
    if (char === '\\') {
      const next = pattern[++i]
      if (next !== undefined) out += next.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      continue
    }
    if (char === '%') { out += '.*'; continue }
    if (char === '_') { out += '.'; continue }
    out += char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  }
  return new RegExp(out + '$', 'i')
}

function loadSearchRoute({ supabase }) {
  const fabric = new Function('storefrontCopy', `${strip(read('lib/fabric.js'))};return {
    fabricColourSearchTerms, FABRIC_COLLECTION, FABRIC_COLOUR_NAMES, productIsPubliclySellable,
  }`)(storefrontCopy)
  const clientIp = new Function(strip(read('lib/client-ip.js')) + ';return { trustedClientIp, clientIpKey }')()
  const source = strip(read('app/api/search/route.js'))
  return new Function(
    'storefrontCopy', 'sharedSearchTerms', 'fabricColourSearchTerms', 'supabase', 'NextResponse',
    'sharedClientIpKey', 'sharedTrustedClientIp', 'productIsPubliclySellable', 'displayImageUrl',
    `${source};return { GET, trustedClientIp, clientIpKey }`
  )(storefrontCopy, searchTerms, fabric.fabricColourSearchTerms, supabase, Response,
    clientIp.clientIpKey, clientIp.trustedClientIp, fabric.productIsPubliclySellable, src => src)
}

function searchFake({ products = [], skus = [], rpc = null } = {}) {
  const calls = []
  const supabase = {
    rpc: async (name, args) => {
      calls.push({ kind: 'rpc', name, args })
      return rpc ? rpc(name, args) : { data: { allowed: true, buckets: [] }, error: null }
    },
    from(table) {
      const call = { kind: 'from', table, eqs: {}, filters: [] }
      const query = {
        select(fields) { call.fields = fields; return query },
        eq(key, value) { call.eqs[key] = value; return query },
        in(key, ids) { call.inIds = ids; return query },
        ilike(column, pattern) { call.column = column; call.pattern = pattern; return query },
        order() { return query },
        gt(field, value) { call.gt = value; return query },
        limit(n) {
          call.limit = n
          calls.push(call)
          if (table === 'products') {
            let rows = products.filter(row => Object.entries(call.eqs).every(([key, value]) => row[key] === value))
            if (call.inIds) rows = rows.filter(row => call.inIds.includes(row.id))
            if (call.column && call.pattern) rows = rows.filter(row => ilike(call.pattern).test(String(row[call.column] ?? '')))
            if (call.gt != null) rows = rows.filter(row => row.id > call.gt)
            return Promise.resolve({ data: rows.slice(0, n), error: null })
          }
          if (table === 'product_skus') {
            let rows = skus.filter(row => Object.entries(call.eqs).every(([key, value]) => row[key] === value))
            if (call.inIds) rows = rows.filter(row => call.inIds.includes(row.product_id))
            if (call.column && call.pattern) rows = rows.filter(row => ilike(call.pattern).test(String(row[call.column] ?? '')))
            if (call.gt != null) rows = rows.filter(row => row.id > call.gt)
            return Promise.resolve({ data: rows.slice(0, n), error: null })
          }
          return Promise.resolve({ data: [], error: null })
        },
      }
      return query
    },
  }
  return { supabase, calls }
}

test('storefront search finds legacy attribute-only colours by English display name', async () => {
  const products = [{
    id: 'p-legacy', name: '19 Momme Silk Chiffon', slug: 'chiffon', images: [], collection: 'silk-fabric',
    description: 'Silk chiffon', search_text: '19 momme silk chiffon silk-fabric', is_active: true,
  }]
  const skus = [{
    id: 'sku-p-legacy', product_id: 'p-legacy', is_active: true, colour: '默认', colour_search: '默认 孔雀蓝',
    search_text: '默认 {"color":"孔雀蓝"} 6mm 2m', price_gbp: 12,
  }]
  const { supabase, calls } = searchFake({ products, skus })
  const { GET } = loadSearchRoute({ supabase })
  const response = await GET(new Request('https://example.test/api/search?q=' + encodeURIComponent('Peacock Blue')))
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.partial, false)
  assert.deepEqual(body.results.map(row => row.id), ['p-legacy'])
  assert.ok(calls.some(call => call.kind === 'from' && call.table === 'product_skus' &&
    call.column === 'search_text' && call.pattern === '%孔雀蓝%'))
  assert.ok(calls.some(call => call.kind === 'from' && call.table === 'product_skus' &&
    call.column === 'colour_search' && call.pattern === '%孔雀蓝%'))
})

test('storefront search only sends integer width/length values to integer columns', async () => {
  const products = [
    { id: 'p-int', name: '6mm Ribbon', slug: 'int', images: [], collection: 'ribbons', description: '', search_text: '6mm ribbon', is_active: true },
    { id: 'p-dec', name: 'Satin', slug: 'dec', images: [], collection: 'ribbons', description: '', search_text: 'satin width 140.5mm', is_active: true },
    { id: 'p-half', name: 'Chiffon', slug: 'half', images: [], collection: 'ribbons', description: '', search_text: 'chiffon length 2.5m', is_active: true },
    { id: 'p-two', name: 'Crepe', slug: 'two', images: [], collection: 'ribbons', description: '', search_text: 'crepe length 2m', is_active: true },
  ]
  const skus = [
    { id: 'sku-int', product_id: 'p-int', is_active: true, colour: 'Ivory', colour_search: 'ivory', search_text: 'ivory 6mm', width_mm: 6, price_gbp: 10 },
    { id: 'sku-dec', product_id: 'p-dec', is_active: true, colour: 'Ivory', colour_search: 'ivory', search_text: 'ivory 140.5mm', price_gbp: 10 },
    { id: 'sku-half', product_id: 'p-half', is_active: true, colour: 'Ivory', colour_search: 'ivory', search_text: 'ivory 2.5m', price_gbp: 10 },
    { id: 'sku-two', product_id: 'p-two', is_active: true, colour: 'Ivory', colour_search: 'ivory', search_text: 'ivory 2m', length_m: 2, price_gbp: 10 },
  ]
  const { supabase, calls } = searchFake({ products, skus })
  const { GET } = loadSearchRoute({ supabase })

  const decimalWidth = await GET(new Request('https://example.test/api/search?q=' + encodeURIComponent('140.5mm')))
  assert.deepEqual((await decimalWidth.json()).results.map(row => row.id), ['p-dec'])
  assert.ok(!calls.some(call => call.kind === 'from' && call.eqs.width_mm === 140.5))

  const integerWidth = await GET(new Request('https://example.test/api/search?q=' + encodeURIComponent('6mm')))
  assert.deepEqual((await integerWidth.json()).results.map(row => row.id), ['p-int'])
  assert.ok(calls.some(call => call.kind === 'from' && call.eqs.width_mm === 6))

  const decimalLength = await GET(new Request('https://example.test/api/search?q=' + encodeURIComponent('2.5m')))
  assert.deepEqual((await decimalLength.json()).results.map(row => row.id), ['p-half'])
  assert.ok(!calls.some(call => call.kind === 'from' && call.eqs.length_m === 2.5))

  const integerLength = await GET(new Request('https://example.test/api/search?q=' + encodeURIComponent('2m')))
  assert.deepEqual((await integerLength.json()).results.map(row => row.id), ['p-two'])
  assert.ok(calls.some(call => call.kind === 'from' && call.eqs.length_m === 2))
})

test('search rate limit trusts only the rightmost valid XFF hop and uses a fixed missing-header bucket', async () => {
  const keys = []
  const { supabase } = searchFake({
    rpc: async (_name, args) => {
      keys.push(args.p_buckets[0].key)
      return { data: { allowed: true, buckets: [] }, error: null }
    },
    products: [{ id: 'p1', name: 'Silk', slug: 'silk', images: [], collection: 'ribbons', description: '', search_text: 'silk', is_active: true }],
  })
  const { GET } = loadSearchRoute({ supabase })
  const headersAs = headers => new Headers(headers)
  const request = headers => GET(new Request('https://example.test/api/search?q=silk', { headers }))

  await request(headersAs({
    'cf-connecting-ip': '198.51.100.1',
    'x-real-ip': '198.51.100.2',
    'x-vercel-forwarded-for': '198.51.100.3',
    'x-forwarded-for': '198.51.100.4, 203.0.113.99, 203.0.113.20',
  }))
  await request(headersAs({
    'cf-connecting-ip': '192.0.2.9',
    'x-forwarded-for': '1.1.1.1, not-an-ip, 203.0.113.20',
  }))
  await request(headersAs({ 'x-forwarded-for': '203.0.113.20, 203.0.113.21' }))
  await request(headersAs({ 'cf-connecting-ip': '192.0.2.1', 'x-real-ip': '192.0.2.2' }))
  await request(headersAs({ 'cf-connecting-ip': '192.0.2.1', 'x-real-ip': '192.0.2.2' }))
  assert.equal(keys.length, 5)
  assert.equal(keys[0], keys[1], 'spoofable headers and earlier XFF hops are ignored')
  assert.notEqual(keys[2], keys[1], 'rightmost valid hop selects the client')
  assert.equal(keys[3], keys[4], 'missing proxy header must share the fail-closed unknown bucket')
  assert.notEqual(keys[3], keys[1])
  for (const key of keys) assert.match(key, /^search:ip:[0-9a-f]{32}:1m$/)
  assert.ok(!keys.join('|').includes('203.0.113'))
})

function feedDb({ products, skus }) {
  function selectRows(state) {
    let rows = state.table === 'products' ? products : skus
    if (state.table === 'products') {
      if (state.hasLimit) {
        if (state.gt != null) rows = rows.filter(row => row.id > state.gt)
        return [...rows].sort((a, b) => a.id.localeCompare(b.id)).slice(0, state.limit)
      }
      return rows.slice(0, 500)
    }
    if (state.inIds) rows = rows.filter(row => state.inIds.includes(row.product_id))
    if (state.gt != null) rows = rows.filter(row => row.id > state.gt)
    return [...rows].sort((a, b) => a.id.localeCompare(b.id)).slice(0, state.limit || 500)
  }
  const supabaseAdmin = {
    from(table) {
      const state = { table, hasLimit: false, gt: null, limit: 500, inIds: null }
      const query = {
        select() { return query },
        eq() { return query },
        in(key, ids) { state.inIds = ids; return query },
        order() { return query },
        gt(field, value) { state.gt = value; return query },
        limit(value) { state.limit = value; state.hasLimit = true; return query },
        then(resolve, reject) { Promise.resolve({ data: selectRows(state), error: null }).then(resolve, reject) },
      }
      return query
    },
  }
  return supabaseAdmin
}

test('Google feed uses shared fabric colour helper, legacy attributes and filters zero-price SKUs before dedupe', async () => {
  const fabric = await import('../lib/fabric.js')
  const variants = await import('../lib/product-variants.js')
  let colourHelperCalls = 0
  const product = {
    id: 'fabric-feed', name: '19 Momme Silk Chiffon', slug: 'chiffon', description: 'Silk',
    collection: 'silk-fabric', images: ['https://cdn.example/fabric.jpg'],
    attribute_config: [{ name: 'Colour', options: [] }],
    specifications: [{ key: 'Max continuous cut', value: '5 m' }], is_active: true,
  }
  const base = {
    product_id: product.id, width_mm: null, length_m: null, stock_qty: 5, images: [], is_active: true,
  }
  const skus = [
    { ...base, id: 's-legacy-peacock', sku_code: 'A', colour: '默认', attributes: { COLOR: '孔雀蓝' }, price_gbp: 20 },
    { ...base, id: 's-legacy-red', sku_code: 'B', colour: '默认', attributes: { color: '中国红' }, price_gbp: 20 },
    { ...base, id: 's-zero-dup', sku_code: 'C', colour: '银灰色', attributes: {}, price_gbp: 0 },
    { ...base, id: 's-sellable-dup', sku_code: 'D', colour: '银灰色', attributes: {}, price_gbp: 25 },
  ]
  const supabase = feedDb({ products: [product], skus })
  const source = strip(read('lib/google-feed.js')) + '\n' + strip(read('app/api/google-feed/route.js'))
  const GET = new Function(
    'storefrontCopy', 'supabaseAdmin', 'variantUrl', 'variantImage', 'merchantVariantAttributes',
    'merchantFeedIds', 'skuLabel', 'merchantSkuInStock', 'readFineSilkFamily', 'readWoodSpoolFamily', 'readVintageCrinkleFamily',
    'toPlainParagraphs', 'displayImageUrl', 'fabricSkuColour', 'sellablePublicProducts',
    `${source};return GET`
  )(
    storefrontCopy, supabase, variants.variantUrl, variants.variantImage, variants.merchantVariantAttributes,
    variants.merchantFeedIds, variants.skuLabel, variants.merchantSkuInStock,
    async () => null, async () => null, async () => null, text => [String(text || '')], src => src,
    sku => { colourHelperCalls++; return fabric.fabricSkuColour(sku) },
    fabric.sellablePublicProducts
  )
  const response = await GET()
  assert.equal(response.status, 200)
  const xml = await response.text()
  const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(match => match[1])
  assert.equal(items.length, 3, 'two legacy colours plus the sellable duplicate colour')
  const colours = items.map(item => decodeXML(/<g:color>(.*?)<\/g:color>/.exec(item)[1]))
  assert.deepEqual(colours.sort(), ['Classic Red', 'Peacock Blue', 'Silver Grey'])
  assert.ok(colours.every(colour => colour !== 'Unnamed colour'))
  assert.ok(items.some(item => item.includes('<g:price>25.00 GBP</g:price>')))
  assert.ok(!items.some(item => item.includes('<g:price>0.00 GBP</g:price>')))
  assert.ok(colourHelperCalls > 0, 'route reuses the shared fabricSkuColour helper')
})
