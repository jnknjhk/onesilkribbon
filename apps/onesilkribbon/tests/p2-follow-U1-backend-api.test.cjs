const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createClient } = require('@supabase/supabase-js')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const strip = source => source.replace(/^import .*$/gm, '').replace(/^export /gm, '')

const { storefrontCopy, searchTerms } = require('../lib/storefront-copy.js')
const displaySettings = { ...require('../lib/display-image-settings.mjs'), ...require('../lib/media-url.mjs') }

const VALID_PRODUCT_ID = '00000000-0000-4000-8000-000000000001'
const REQUEST_ID = '11111111-1111-4111-8111-111111111111'
const SOURCE_ID = '22222222-2222-4222-8222-222222222222'

// ── products POST helpers ───────────────────────────────────────────────────
const fabric = (() => {
  const source = read('lib/fabric.js')
  const code = source.replace(/^import .*$/gm, '').replace(/^export /gm, '')
  return new Function('storefrontCopy', `${code};return { FABRIC_COLLECTION, FABRIC_COLOUR_NAMES, fabricPublishErrors, normalizeFabricDraftSkus, normalizeFabricSpecifications, productIsPubliclySellable }`)(storefrontCopy)
})()
const parseStockQuantity = new Function(read('admin/lib/stock-quantity.js').replace(/^export /gm, '') + ';return parseStockQuantity')()

function apiPost({ rpcError = null, rpcImpl = null, existing = null } = {}) {
  const calls = []
  const supabase = {
    from(table) {
      const query = {
        select() { return query },
        eq() { return query },
        maybeSingle: async () => ({ data: existing, error: null }),
      }
      return query
    },
    rpc: async (name, args) => {
      if (rpcImpl) return rpcImpl(name, args, calls)
      calls.push({ name, args })
      if (rpcError) return { data: null, error: rpcError }
      return { data: { id: VALID_PRODUCT_ID, ok: true, deleted: 0, deactivated: 0 }, error: null }
    },
  }
  const bindings = {
    supabase,
    verifyAdmin: async () => ({ id: 'admin', email: 'admin@example.test' }),
    errorResponse: (error, options) => Response.json({ error: error?.message || 'error', tag: options?.tag }, { status: 500 }),
    parseStockQuantity,
    cleanSearch: value => String(value || ''),
    pageRange: () => ({ page: 1, pageSize: 30, from: 0, to: 29 }),
    readSettings: async () => ({}),
    fetchAll: async () => ({ data: [], error: null }),
    isMissingRpc: error => error?.code === 'PGRST202' || error?.code === '42883',
    isMissingRelation: error => error?.code === 'PGRST205' || error?.code === '42P01',
    escapeLike: value => String(value || '').replace(/\\/g, '\\\\').replace(/([%_*])/g, '\\$1'),
    revalidateCatalog: () => {},
    recordAdminAction: async () => {},
    canAccessInternalProductNames: async () => false,
    storefrontCopy,
    presentation: () => ({ issues: [], title: '', summary: {}, previews: [] }),
    supplierSearchTerms: () => [],
    filterFabricCatalog: () => ({ matched: [], fabricCatalog: null }),
    fabricTypeChangeError: () => null,
    readAdminFabricTypes: async () => [],
    ...fabric,
    Response,
  }
  const source = strip(read('admin/api/products.js'))
  const POST = new Function(...Object.keys(bindings), `${source};return POST`)(...Object.values(bindings))
  return { POST, calls }
}

const baseProduct = () => ({
  name: 'Silk Ribbon',
  slug: 'silk-ribbon',
  description: '',
  collection: 'fine-silk-ribbons',
  is_active: true,
  is_featured: false,
  sort_order: 0,
  images: [],
  attribute_config: [],
  specifications: [],
})
const baseSku = (overrides = {}) => ({
  attributes: {},
  colour: 'Pink',
  colour_hex: '#D4C5B0',
  width_mm: null,
  length_m: null,
  price_gbp: '12.50',
  stock_qty: 1,
  is_active: true,
  images: [],
  ...overrides,
})
const body = ({ action = 'create', product = {}, skus, deletedSkuIds = [], ...rest } = {}) => ({
  action,
  product: { ...baseProduct(), ...product },
  skus: skus === undefined ? [baseSku()] : skus,
  deletedSkuIds,
  ...rest,
})

test('POST validates request_id and forwards it only when supplied, with legacy fallback', async () => {
  const forwarded = apiPost()
  let response = await forwarded.POST({ json: async () => body({ request_id: REQUEST_ID.toUpperCase() }) })
  assert.equal(response.status, 200)
  assert.equal(forwarded.calls.length, 1)
  assert.equal(forwarded.calls[0].name, 'admin_save_product')
  assert.equal(forwarded.calls[0].args.p_request_id, REQUEST_ID)
  assert.equal(Object.hasOwn(forwarded.calls[0].args.p_product, 'request_id'), false)

  const legacy = apiPost()
  response = await legacy.POST({ json: async () => body() })
  assert.equal(response.status, 200)
  assert.equal(Object.hasOwn(legacy.calls[0].args, 'p_request_id'), false)

  const nullId = apiPost()
  response = await nullId.POST({ json: async () => body({ request_id: null }) })
  assert.equal(response.status, 200)
  assert.equal(Object.hasOwn(nullId.calls[0].args, 'p_request_id'), false)

  for (const request_id of ['not-a-uuid', '', '123', 42, {}]) {
    const invalid = apiPost()
    response = await invalid.POST({ json: async () => body({ request_id }) })
    assert.equal(response.status, 400, JSON.stringify(request_id))
    assert.equal(invalid.calls.length, 0)
  }

  const versioned = apiPost()
  response = await versioned.POST({ json: async () => body({
    action: 'update',
    product: { id: VALID_PRODUCT_ID, loaded_updated_at: '2026-12-14T10:00:00+00:00' },
    request_id: REQUEST_ID,
  }) })
  assert.equal(response.status, 200)
  assert.equal(versioned.calls[0].name, 'admin_save_product_versioned')
  assert.equal(versioned.calls[0].args.p_request_id, REQUEST_ID)
  assert.equal(versioned.calls[0].args.p_loaded_updated_at, '2026-12-14T10:00:00+00:00')

  // Rollout fallback when the new RPC overload is not deployed yet.
  const fallback = apiPost({
    rpcImpl: async (name, args, calls) => {
      calls.push({ name, args })
      if (Object.hasOwn(args, 'p_request_id')) return { data: null, error: { code: 'PGRST202', message: 'not found' } }
      return { data: { id: VALID_PRODUCT_ID }, error: null }
    },
  })
  response = await fallback.POST({ json: async () => body({ request_id: REQUEST_ID }) })
  assert.equal(response.status, 200)
  assert.deepEqual(fallback.calls.map(call => call.name), ['admin_save_product', 'admin_save_product'])
  assert.equal(Object.hasOwn(fallback.calls[1].args, 'p_request_id'), false)

  const versionedFallback = apiPost({
    rpcImpl: async (name, args, calls) => {
      calls.push({ name, args })
      if (name === 'admin_save_product_versioned' && Object.hasOwn(args, 'p_request_id')) {
        return { data: null, error: { code: 'PGRST202', message: 'not found' } }
      }
      if (name === 'admin_save_product_versioned') {
        return { data: { ok: true, deleted: 0, deactivated: 0 }, error: null }
      }
      throw new Error('unexpected ' + name)
    },
  })
  response = await versionedFallback.POST({ json: async () => body({
    action: 'update',
    product: { id: VALID_PRODUCT_ID, loaded_updated_at: '2026-12-14T10:00:00+00:00' },
    request_id: REQUEST_ID,
  }) })
  assert.equal(response.status, 200)
  assert.equal(versionedFallback.calls.length, 2)
  assert.equal(Object.hasOwn(versionedFallback.calls[1].args, 'p_request_id'), false)
})

test('POST accepts duplicate_from/care_instructions and validates collection format', async () => {
  const duplicate = apiPost()
  let response = await duplicate.POST({ json: async () => body({
    product: { duplicate_from: SOURCE_ID, care_instructions: 'Hand wash cold' },
  }) })
  assert.equal(response.status, 200)
  assert.equal(duplicate.calls[0].args.p_product.duplicate_from, SOURCE_ID)
  assert.equal(duplicate.calls[0].args.p_product.care_instructions, 'Hand wash cold')

  const nullCare = apiPost()
  response = await nullCare.POST({ json: async () => body({ product: { care_instructions: null } }) })
  assert.equal(response.status, 200)
  assert.equal(nullCare.calls[0].args.p_product.care_instructions, null)

  for (const duplicate_from of ['not-a-uuid', '', 12, []]) {
    const invalid = apiPost()
    response = await invalid.POST({ json: async () => body({ product: { duplicate_from } }) })
    assert.equal(response.status, 400, JSON.stringify(duplicate_from))
    assert.equal(invalid.calls.length, 0)
  }
  for (const care_instructions of [12, {}, []]) {
    const invalid = apiPost()
    response = await invalid.POST({ json: async () => body({ product: { care_instructions } }) })
    assert.equal(response.status, 400, JSON.stringify(care_instructions))
    assert.equal(invalid.calls.length, 0)
  }
  for (const collection of ['', 'Bad Collection', 'silk&more', 'a/b', 'a_b', '-a', 'a-', 12, null]) {
    const invalid = apiPost()
    response = await invalid.POST({ json: async () => body({ product: { collection } }) })
    assert.equal(response.status, 400, String(collection))
    assert.ok((await response.json()).fields.includes('商品系列 collection'))
    assert.equal(invalid.calls.length, 0)
  }
  const trimmed = apiPost()
  response = await trimmed.POST({ json: async () => body({ product: { collection: '  fine-silk-ribbons  ' } }) })
  assert.equal(response.status, 200)
  assert.equal(trimmed.calls[0].args.p_product.collection, 'fine-silk-ribbons')
})

test('atomic save errors map invalid_stock/invalid_price/types to actionable 400 messages', async () => {
  for (const [message, pattern] of [
    ['invalid_stock', /库存无效/],
    ['invalid_price', /价格无效/],
    ['invalid_images', /图片/],
    ['invalid_attribute_config', /规格选项/],
    ['invalid_attributes', /属性/],
    ['invalid_duplicate_from', /复制来源/],
    ['invalid_slug', /商品网址/],
    ['invalid_collection', /商品系列/],
  ]) {
    const { POST } = apiPost({ rpcError: { code: 'P0001', message } })
    const response = await POST({ json: async () => body() })
    assert.equal(response.status, 400, message)
    assert.match((await response.json()).error, pattern)
  }
})

// ── products GET helper ─────────────────────────────────────────────────────
function setupProductsGet({ respond = () => ({ data: [], count: 0 }) } = {}) {
  const calls = []
  const db = createClient('https://example.invalid', 'fixture', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async url => {
        const { pathname, searchParams } = new URL(url)
        const table = pathname.split('/').at(-1)
        calls.push({ table, params: searchParams })
        const result = table === 'settings'
          ? { data: [{ key: 'low_stock_threshold', value: '6' }], count: 1 }
          : respond(table, searchParams)
        const data = result?.data ?? []
        const count = result?.count ?? (Array.isArray(data) ? data.length : 0)
        return Response.json(data, { headers: { 'Content-Range': '*/' + count } })
      },
    },
  })
  const bindings = {
    verifyAdmin: async () => ({}),
    supabase: db,
    errorResponse: error => Response.json({ error: error?.message || 'error' }, { status: 500 }),
    canAccessInternalProductNames: async () => false,
    storefrontCopy,
    presentation: () => ({ issues: [], title: '', summary: {}, previews: [] }),
    supplierSearchTerms: () => [],
    filterFabricCatalog: () => ({ matched: [], fabricCatalog: null }),
    fabricTypeChangeError: () => null,
    readAdminFabricTypes: async () => null,
    ...fabric,
    parseStockQuantity,
    revalidateCatalog: () => {},
    recordAdminAction: async () => {},
  }
  const source = strip(read('admin/api/_helpers.js')) + '\n' + strip(read('admin/api/products.js'))
  const GET = new Function(...Object.keys(bindings), `${source};return GET`)(...Object.values(bindings))
  return {
    calls,
    load: async query => {
      const response = await GET(new Request('https://example.invalid/api/admin/products?' + query))
      return { status: response.status, body: await response.json() }
    },
  }
}

test('admin search uses colour_search/search_text columns for legacy colours and specs', async () => {
  const legacy = setupProductsGet()
  let result = await legacy.load('view=list&q=China%20Red')
  assert.equal(result.status, 200)
  const legacyProductOr = legacy.calls.find(call => call.table === 'products').params.get('or')
  assert.ok(legacyProductOr.includes('search_text.ilike.%China Red%'))
  const legacySkuOr = legacy.calls.find(call => call.table === 'product_skus').params.get('or')
  assert.ok(legacySkuOr.includes('sku_code.ilike.%China Red%'))
  assert.ok(legacySkuOr.includes('search_text.ilike.%China Red%'))
  assert.ok(legacySkuOr.includes('colour_search.ilike.%China Red%'))
  assert.ok(legacy.calls.every(call => !JSON.stringify(call.params).includes('colour_match')))

  const english = setupProductsGet()
  result = await english.load('view=list&q=Peacock%20Blue')
  assert.equal(result.status, 200)
  const englishProductOr = english.calls.find(call => call.table === 'products').params.get('or')
  assert.ok(englishProductOr.includes('孔雀蓝'))
  const englishSkuOr = english.calls.find(call => call.table === 'product_skus').params.get('or')
  assert.ok(englishSkuOr.includes('colour_search.ilike.%孔雀蓝%'))
  assert.ok(english.calls.every(call => !JSON.stringify(call.params).includes('colour_match')))
})

test('stock list availability is fabric-aware and sort=qty scans stable id order', async () => {
  const mixed = setupProductsGet()
  let result = await mixed.load('view=stock&status=out')
  assert.equal(result.status, 200)
  const mixedSkus = mixed.calls.filter(call => call.table === 'product_skus').map(call => call.params)
  const mixedFabric = mixedSkus.find(params => params.get('products.collection') === 'eq.silk-fabric')
  const mixedOther = mixedSkus.find(params => params.get('products.collection') === 'neq.silk-fabric')
  assert.ok(mixedFabric && mixedOther, 'collection branches are queried separately')
  assert.equal(mixedFabric.get('or'), '(stock_qty.is.null,stock_qty.lt.1)')
  assert.equal(mixedOther.get('or'), '(stock_qty.is.null,stock_qty.lte.0)')
  for (const params of mixedSkus) {
    assert.ok(!(params.get('or') || '').includes('products.collection'))
    assert.ok(!(params.get('or') || '').includes('and('))
  }

  const fabricLow = setupProductsGet()
  result = await fabricLow.load('view=stock&status=low&collection=silk-fabric')
  assert.equal(result.status, 200)
  const lowSku = fabricLow.calls.find(call => call.table === 'product_skus')
  assert.deepEqual(lowSku.params.getAll('stock_qty'), ['gte.1', 'lte.6'])
  assert.equal(lowSku.params.get('products.collection'), 'eq.silk-fabric')

  const ribbonLow = setupProductsGet()
  await ribbonLow.load('view=stock&status=low&collection=fine-silk-ribbons')
  const ribbonSku = ribbonLow.calls.find(call => call.table === 'product_skus')
  assert.deepEqual(ribbonSku.params.getAll('stock_qty'), ['gt.0', 'lte.6'])

  const qty = setupProductsGet({
    respond: table => {
      if (table !== 'product_skus') return { data: [], count: 0 }
      const rows = [
        { id: 'sku-a', product_id: 'p1', colour: 'A', attributes: {}, stock_qty: 5, price_gbp: 10, is_active: true, sku_code: 'A',
          products: { name: 'Silk', slug: 'silk', is_active: true, collection: 'fine-silk-ribbons' } },
        { id: 'sku-b', product_id: 'p1', colour: 'B', attributes: {}, stock_qty: 2, price_gbp: 10, is_active: true, sku_code: 'B',
          products: { name: 'Silk', slug: 'silk', is_active: true, collection: 'fine-silk-ribbons' } },
      ]
      return { data: rows, count: rows.length }
    },
  })
  result = await qty.load('view=stock&sort=qty&pageSize=1')
  assert.equal(result.status, 200)
  assert.equal(result.body.total, 2)
  assert.deepEqual(result.body.skus.map(row => row.id), ['sku-b'])
  const qtySku = qty.calls.find(call => call.table === 'product_skus')
  assert.equal(qtySku.params.get('order'), 'id.asc')
  assert.equal(qtySku.params.get('offset'), '0')
  assert.ok(!qtySku.params.get('order').includes('stock_qty'))
})

// ── stock PATCH invalid JSON ────────────────────────────────────────────────
test('stock PATCH maps malformed JSON to 400 instead of 500', async () => {
  const calls = []
  const supabaseAdmin = { rpc: async (...args) => { calls.push(args); return { data: [], error: null } } }
  const source = strip(read('admin/api/stock.js'))
  const bindings = {
    supabaseAdmin,
    verifyAdmin: async () => ({ email: 'admin@example.test' }),
    errorResponse: () => Response.json({ error: 'Operation failed safely' }, { status: 500 }),
    parseStockQuantity,
    revalidateProductDetails: () => {},
    recordAdminAction: async () => {},
  }
  const PATCH = new Function(...Object.keys(bindings), `${source};return PATCH`)(...Object.values(bindings))
  const response = await PATCH({ json: async () => { throw SyntaxError('bad json') } })
  assert.equal(response.status, 400)
  assert.equal(calls.length, 0)
})

// ── media API ───────────────────────────────────────────────────────────────
function loadMedia({ supabaseAdmin, verifyAdmin = async () => ({ email: 'admin@example.test' }), recordAdminAction = async () => {} }) {
  const mediaSource = read('admin/api/media.js').replace(/^import [\s\S]*? from ['"][^'"]+['"]$/gm, '').replace(/^export /gm, '')
  const bindings = {
    randomUUID: () => 'abcdef123456',
    supabaseAdmin,
    verifyAdmin,
    errorResponse: (error, options) => Response.json({ error: error?.message || 'error', tag: options?.tag }, { status: 500 }),
    fetchAll: async () => ({ data: [], error: null }),
    isMissingRpc: error => error?.code === 'PGRST202' || error?.code === '42883',
    escapeLike: value => String(value || '').replace(/\\/g, '\\\\').replace(/([%_*])/g, '\\$1'),
    recordAdminAction,
    encodeDisplayImage: async () => Buffer.from('webp'),
    ...displaySettings,
  }
  return new Function(...Object.keys(bindings), `${mediaSource};return { GET, POST, DELETE }`)(...Object.values(bindings))
}

test('media filename search escapes SQL wildcards and DELETE malformed JSON returns 400', async () => {
  let captured = null
  const supabaseAdmin = {
    from() {
      const query = {
        select() { return query },
        order() { return query },
        ilike(column, pattern) { captured = { column, pattern }; return query },
        range: async () => ({ data: [], error: null, count: 0 }),
      }
      return query
    },
  }
  const { GET, DELETE } = loadMedia({ supabaseAdmin })
  const response = await GET(new Request('https://example.test/api/admin/media?search=a_b%25'))
  assert.equal(response.status, 200)
  assert.equal(captured.column, 'filename')
  assert.equal(captured.pattern, '%a\\_b\\%%')

  const invalid = await DELETE({ json: async () => { throw SyntaxError('bad json') } })
  assert.equal(invalid.status, 400)
})

test('media DELETE runs atomic DB delete before storage and logs storage cleanup failures', async () => {
  let removedPaths = null
  let fallbackFromCalls = 0
  const audits = []
  const supabaseAdmin = {
    rpc: async (name, args) => {
      assert.equal(name, 'admin_delete_media')
      assert.equal(args.p_id, 'm1')
      return { data: { ok: true, id: 'm1', path: 'product/1797229540157-7d23cfcdc5a9-webpv1.jpg', url: 'https://onesilkribbon.com/storage/v1/object/public/media/product/1797229540157-7d23cfcdc5a9-webpv1.jpg' }, error: null }
    },
    from: () => { fallbackFromCalls++; throw new Error('fallback must not run') },
    storage: {
      from: () => ({
        remove: async paths => { removedPaths = paths; return { error: new Error('r2 down') } },
      }),
    },
  }
  const { DELETE } = loadMedia({ supabaseAdmin, recordAdminAction: async (...args) => { audits.push(args) } })
  const errors = []
  const original = console.error
  console.error = (...args) => errors.push(args.join(' '))
  let response
  try {
    response = await DELETE({ json: async () => ({ id: 'm1' }) })
  } finally { console.error = original }
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { success: true })
  assert.equal(fallbackFromCalls, 0)
  assert.equal(removedPaths[0], 'product/1797229540157-7d23cfcdc5a9-webpv1.jpg')
  assert.equal(removedPaths.length, 1 + displaySettings.DISPLAY_IMAGE_WIDTHS.length)
  assert.ok(errors.some(line => line.includes('storage cleanup failed')))
  assert.equal(audits[0][1], 'media.delete')

  const notFound = loadMedia({ supabaseAdmin: {
    rpc: async () => ({ data: { ok: false, notFound: true }, error: null }),
  } })
  assert.equal((await notFound.DELETE({ json: async () => ({ id: 'm2' }) })).status, 404)

  const used = loadMedia({ supabaseAdmin: {
    rpc: async () => ({ data: { ok: false, usedBy: ['商品「Silk」'] }, error: null }),
  } })
  const usedResponse = await used.DELETE({ json: async () => ({ id: 'm3' }) })
  assert.equal(usedResponse.status, 409)
  assert.deepEqual((await usedResponse.json()).usedBy, ['商品「Silk」'])
})

// ── search route ────────────────────────────────────────────────────────────
function loadSearch({ supabase, fabricColourSearchTerms = () => [] }) {
  const source = read('app/api/search/route.js').replace(/^import .*$/gm, '').replace(/^export /gm, '')
  return new Function(
    'storefrontCopy', 'sharedSearchTerms', 'fabricColourSearchTerms', 'supabase', 'NextResponse',
    'productIsPubliclySellable', 'displayImageUrl',
    `${source};return { GET }`
  )(storefrontCopy, searchTerms, fabricColourSearchTerms, supabase, Response, fabric.productIsPubliclySellable, src => src)
}

function searchSupabase({ rpc, handler }) {
  const calls = []
  const supabase = {
    rpc: async (name, args) => {
      calls.push({ kind: 'rpc', name, args })
      return rpc ? rpc(name, args) : { data: { allowed: true, buckets: [] }, error: null }
    },
    from(table) {
      const call = { kind: 'from', table, eqs: {} }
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
          return Promise.resolve(handler ? handler(table, call) : { data: [], error: null })
        },
      }
      return query
    },
  }
  return { calls, supabase }
}

test('search enforces a hashed per-IP budget before database queries', async () => {
  const { calls, supabase } = searchSupabase({
    rpc: async () => ({
      data: { allowed: false, buckets: [{ key: 'search:ip:x:1m', allowed: false, retry_after: 42.4 }] },
      error: null,
    }),
    handler: () => { throw new Error('must not query') },
  })
  const { GET } = loadSearch({ supabase })
  const request = new Request('https://example.test/api/search?q=silk', {
    headers: { 'x-vercel-forwarded-for': '203.0.113.50' },
  })
  const response = await GET(request)
  assert.equal(response.status, 429)
  assert.equal(response.headers.get('retry-after'), '43')
  const body = await response.json()
  assert.deepEqual(body.results, [])
  assert.equal(body.partial, false)
  const rpc = calls.find(call => call.kind === 'rpc')
  assert.equal(rpc.name, 'consume_checkout_budget')
  const bucket = rpc.args.p_buckets[0]
  assert.match(bucket.key, /^search:ip:[0-9a-f]{32}:1m$/)
  assert.equal(bucket.limit, 30)
  assert.equal(bucket.window_seconds, 60)
  assert.doesNotMatch(JSON.stringify(rpc.args), /203\.0\.113\.50/)
  assert.equal(calls.filter(call => call.kind === 'from').length, 0)
})

test('search uses generated search_text columns, caches repeated queries and still rate-limits', async () => {
  const handler = (table, call) => {
    if (table === 'products') {
      if (call.column === 'search_text' && call.pattern.includes('19 momme')) {
        return { data: [{ id: 'p-spec', name: '19 Momme Silk', slug: 'momme', images: [], collection: 'silk-fabric', description: '' }], error: null }
      }
      if (call.inIds) {
        return {
          data: call.inIds.includes('p-attr')
            ? [{ id: 'p-attr', name: 'Silk Chiffon', slug: 'chiffon', images: [], collection: 'silk-fabric', description: '' }]
            : [],
          error: null,
        }
      }
      return { data: [], error: null }
    }
    if (table === 'product_skus') {
      if (call.inIds) {
        return {
          data: call.inIds.map(product_id => ({ id: 'sku-' + product_id, product_id, price_gbp: 10, is_active: true })),
          error: null,
        }
      }
      if (call.column === 'search_text' && call.pattern.includes('China Red')) {
        return { data: [{ product_id: 'p-attr' }], error: null }
      }
      return { data: [], error: null }
    }
    return { data: [], error: null }
  }
  const { calls, supabase } = searchSupabase({ handler })
  const { GET } = loadSearch({ supabase })

  const specResponse = await GET(new Request('https://example.test/api/search?q=' + encodeURIComponent('19 momme')))
  assert.equal(specResponse.status, 200)
  const specBody = await specResponse.json()
  assert.equal(specBody.partial, false)
  assert.deepEqual(specBody.results.map(row => row.id), ['p-spec'])
  assert.ok(calls.some(call => call.kind === 'from' && call.table === 'products' &&
    call.column === 'search_text' && call.pattern === '%19 momme%'))

  const first = await GET(new Request('https://example.test/api/search?q=' + encodeURIComponent('China Red')))
  assert.equal(first.status, 200)
  assert.deepEqual((await first.json()).results.map(row => row.id), ['p-attr'])
  assert.ok(calls.some(call => call.kind === 'from' && call.table === 'product_skus' &&
    call.column === 'search_text' && call.pattern === '%China Red%'))
  const dbCallsAfterFirst = calls.filter(call => call.kind === 'from').length
  const rpcCallsAfterFirst = calls.filter(call => call.kind === 'rpc').length

  const second = await GET(new Request('https://example.test/api/search?q=' + encodeURIComponent('China Red')))
  assert.equal(second.status, 200)
  assert.deepEqual((await second.json()).results.map(row => row.id), ['p-attr'])
  assert.equal(calls.filter(call => call.kind === 'from').length, dbCallsAfterFirst, 'cache avoids duplicate database work')
  assert.equal(calls.filter(call => call.kind === 'rpc').length, rpcCallsAfterFirst + 1, 'rate limit still runs for cached queries')
})
