const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')

test('catalog, site-image and settings writes invalidate the ISR paths they affect', () => {
  const calls = []
  const source = read('admin/lib/revalidate.js').replace(/^import .*$/gm, '').replace(/^export /gm, '')
  const tag = 'storefront-product-detail'
  const tags = []
  const f = new Function(
    'revalidatePath', 'revalidateTag', 'PRODUCT_DETAIL_CACHE_TAG',
    'STOREFRONT_CATALOG_CACHE_TAG', 'STOREFRONT_JOURNAL_CACHE_TAG', 'STOREFRONT_SETTINGS_CACHE_TAG', 'STOREFRONT_SITE_IMAGES_CACHE_TAG', 'STOREFRONT_TRANSLATIONS_CACHE_TAG',
    source + ';return {revalidateCatalog,revalidateSiteImages,revalidateSettings,revalidateJournal,revalidateTranslations}',
  )(
    (...args) => calls.push(args), (...args) => tags.push(args), tag,
    'storefront-catalog', 'storefront-journal', 'storefront-settings', 'storefront-site-images', 'storefront-translations',
  )
  f.revalidateCatalog()
  assert.deepEqual(tags, [[tag, { expire: 0 }], ['storefront-catalog', { expire: 0 }]])
  assert.deepEqual(calls, [
    ['/'], ['/[lang]', 'page'], ['/collections'], ['/[lang]/collections', 'page'], ['/collections/silk-ribbons'], ['/collections/[slug]', 'page'],
    ['/[lang]/collections/[slug]', 'page'], ['/collections/[slug]/[productSlug]', 'page'], ['/collections/silk-fabric/types/[type]', 'page'],
    ['/[lang]/collections/silk-fabric/types/[type]', 'page'], ['/sitemap.xml'], ['/api/google-feed'],
  ])
  calls.length = 0
  tags.length = 0
  f.revalidateSiteImages()
  assert.deepEqual(tags, [['storefront-site-images', { expire: 0 }]])
  assert.deepEqual(calls, [
    ['/'], ['/[lang]', 'page'], ['/about'], ['/[lang]/about', 'page'], ['/collections'], ['/[lang]/collections', 'page'], ['/collections/silk-ribbons'],
    ['/collections/[slug]', 'page'], ['/[lang]/collections/[slug]', 'page'], ['/collections/[slug]/[productSlug]', 'page'],
  ])
  calls.length = 0
  tags.length = 0
  f.revalidateSettings()
  assert.deepEqual(tags, [[tag, { expire: 0 }], ['storefront-settings', { expire: 0 }]])
  assert.deepEqual(calls, [['/'], ['/[lang]', 'page'], ['/faq'], ['/[lang]/faq', 'page'], ['/shipping-returns'], ['/collections/[slug]/[productSlug]', 'page']])
  calls.length = 0
  tags.length = 0
  f.revalidateJournal()
  assert.deepEqual(tags, [['storefront-journal', { expire: 0 }]])
  assert.deepEqual(calls, [['/'], ['/journal'], ['/journal/[slug]', 'page'], ['/sitemap.xml']])
  tags.length = 0
  f.revalidateTranslations()
  assert.deepEqual(tags, [['storefront-translations', { expire: 0 }]])
})

function loadRoute(file, bindings, names) {
  const source = read(file).replace(/^import .*$/gm, '').replace(/^export /gm, '')
  return new Function(...Object.keys(bindings), source + `;return {${names}}`)(...Object.values(bindings))
}

const errorResponse = (error, options) => Response.json(
  { error: error?.message || 'Operation failed', tag: options?.tag },
  { status: options?.status || 500 }
)
const request = body => ({ json: async () => body })

test('site-image writes revalidate only after a successful database write', async () => {
  for (const [operation, status] of [['upsert', 200], ['upsert', 500]]) {
    let invalidations = 0
    const from = () => ({
      upsert: async () => ({ error: status === 500 ? new Error('db down') : null }),
      update: () => ({ eq: async () => ({ error: status === 500 ? new Error('db down') : null }) }),
    })
    const { isAllowedImageUrl } = loadRoute('admin/api/_helpers.js', {}, 'isAllowedImageUrl')
    const { POST, DELETE } = loadRoute('admin/api/site-images.js', {
      supabase: { from }, verifyAdmin: async () => ({ email: 'admin@example.test' }),
      errorResponse, isAllowedImageUrl, revalidateSiteImages: () => { invalidations++ },
    }, 'POST, DELETE')
    assert.equal((await POST(request({ key: 'hero_home', url: 'https://example.test/a.jpg' }))).status, status)
    assert.equal(invalidations, status === 200 ? 1 : 0)
    assert.equal((await DELETE(request({ key: 'hero_home' }))).status, status)
    assert.equal(invalidations, status === 200 ? 2 : 0, operation)
  }
})

test('settings writes revalidate only after a successful upsert', async () => {
  let writes = 300
  const run = async ({ failUpsert = false, throwAudit = false, authorized = true } = {}) => {
    let invalidations = 0
    const actions = []
    const supabaseAdmin = {
      from: () => ({
        upsert: async (rows, options) => {
          writes = rows.length
          if (failUpsert) return { error: new Error('db down') }
          return { error: null }
        },
      }),
    }
    const { POST } = loadRoute('admin/api/settings.js', {
      verifyAdmin: async () => authorized ? { email: 'admin@example.test' } : null,
      errorResponse,
      readSettings: async () => ({}),
      supabaseAdmin,
      recordAdminAction: async (...args) => {
        actions.push(args)
        if (throwAudit) throw new Error('audit down')
      },
      revalidateSettings: () => { invalidations++ },
    }, 'POST')
    const response = await POST(request({
      low_stock_threshold: '5', shipping_rate: '4.50', free_shipping_threshold: '50.00', free_shipping_enabled: 'true',
    }))
    return { status: response.status, invalidations, actions }
  }
  assert.deepEqual(await run(), { status: 200, invalidations: 1, actions: [[{ email: 'admin@example.test' }, 'settings.update', {
    targetType: 'settings', detail: { keys: ['low_stock_threshold', 'shipping_rate', 'free_shipping_threshold', 'free_shipping_enabled'] },
  }]] })
  assert.equal(writes, 4)
  assert.equal((await run({ failUpsert: true })).invalidations, 0)
  assert.equal((await run({ throwAudit: true })).invalidations, 0)
  assert.equal((await run({ authorized: false })).status, 401)

  let invalidations = 0
  const { POST } = loadRoute('admin/api/settings.js', {
    verifyAdmin: async () => ({ email: 'admin@example.test' }), errorResponse, readSettings: async () => ({}),
    supabaseAdmin: { from: () => { throw new Error('must not write invalid settings') } },
    recordAdminAction: async () => {}, revalidateSettings: () => { invalidations++ },
  }, 'POST')
  const invalid = await POST(request({ shipping_rate: 'not-a-price' }))
  assert.equal(invalid.status, 400)
  assert.equal(invalidations, 0)
})

test('journal writes revalidate the journal routes only after a successful write', async () => {
  for (const action of ['create', 'update', 'delete']) {
    for (const fail of [false, true]) {
      const calls = []
      const tags = []
      const result = { data: { id: 'post-1' }, error: fail ? new Error('db down') : null }
      const from = () => ({
        insert: () => ({ select: () => ({ single: async () => result }) }),
        update: () => ({ eq: async () => result }),
        delete: () => ({ eq: async () => result }),
      })
      const { isAllowedImageUrl } = loadRoute('admin/api/_helpers.js', {}, 'isAllowedImageUrl')
      const { POST } = loadRoute('admin/api/journal.js', {
        supabase: { from }, verifyAdmin: async () => ({ email: 'admin@example.test' }), errorResponse,
        isAllowedImageUrl, pageRange: () => ({}), revalidatePath: (...args) => calls.push(args),
        revalidateTag: (...args) => tags.push(args), STOREFRONT_JOURNAL_CACHE_TAG: 'storefront-journal',
      }, 'POST')
      const body = { action }
      if (action !== 'create') body.post = { id: 'post-1', slug: 'slug', title: 'Title', is_published: true }
      else body.post = { slug: 'slug', title: 'Title', is_published: true }
      const response = await POST(request(body))
      assert.equal(response.status, fail ? 500 : 200)
      assert.deepEqual(calls, fail ? [] : [
        ['/'], ['/journal'], ['/journal/[slug]', 'page'], ['/sitemap.xml'],
      ])
      assert.deepEqual(tags, fail ? [] : [['storefront-journal', { expire: 0 }]])
    }
  }
  const unauthorizedCalls = []
  const { POST } = loadRoute('admin/api/journal.js', {
    supabase: { from: () => { throw new Error('must not query') } }, verifyAdmin: async () => null, errorResponse,
    pageRange: () => ({}), revalidatePath: (...args) => unauthorizedCalls.push(args),
  }, 'POST')
  assert.equal((await POST(request({ action: 'delete' }))).status, 401)
  assert.deepEqual(unauthorizedCalls, [])
})

test('product writes revalidate the catalogue once only after the atomic RPC succeeds', async () => {
  function compileProducts({ rpc, revalidateCatalog, recordAdminAction = async () => {}, authorized = true }) {
    const { parseStockQuantity } = new Function(
      read('admin/lib/stock-quantity.js').replace(/^export /gm, '') + ';return { parseStockQuantity }'
    )()
    const fabric = require('../lib/fabric.js')
    const source = read('admin/api/products.js')
      .replace(/^import .*$/gm, '').replace(/^export /gm, '')
    return new Function(
      'supabase', 'verifyAdmin', 'errorResponse', 'parseStockQuantity',
      'cleanSearch', 'pageRange', 'readSettings', 'revalidateCatalog', 'isMissingRpc',
      'recordAdminAction', 'FABRIC_COLLECTION', 'fabricPublishErrors', 'normalizeFabricDraftSkus',
      'normalizeFabricSpecifications', 'productIsPubliclySellable',
      source + ';return { POST }'
    )(
      { rpc }, async () => authorized ? { email: 'admin@example.test' } : null, errorResponse, parseStockQuantity,
      q => String(q || ''), () => ({ page: 1, pageSize: 30, from: 0, to: 29 }), async () => ({}),
      revalidateCatalog, error => error?.code === 'PGRST202' || error?.code === '42883',
      recordAdminAction, fabric.FABRIC_COLLECTION, fabric.fabricPublishErrors,
      fabric.normalizeFabricDraftSkus, fabric.normalizeFabricSpecifications, fabric.productIsPubliclySellable
    )
  }
  const productId = '00000000-0000-4000-8000-000000000001'
  const product = {
    name: 'Silk', slug: 'silk', description: '', collection: 'fine-silk-ribbons', is_active: true,
    is_featured: false, sort_order: 0, images: [], attribute_config: [], specifications: [],
  }
  const sellableSku = {
    attributes: {}, colour: 'Blue', colour_hex: '#123456', width_mm: null, length_m: null,
    price_gbp: '10.00', stock_qty: 1, is_active: true, images: [],
  }
  for (const action of ['create', 'update', 'delete']) {
    for (const fail of [false, true]) {
      let invalidations = 0
      const recorded = []
      const { POST } = compileProducts({
        rpc: async (name) => {
          assert.equal(name, action === 'delete' ? 'admin_delete_product' : 'admin_save_product')
          return fail
            ? { data: null, error: { code: 'P0001', message: 'invalid_stock' } }
            : { data: action === 'create' ? { id: productId } : { ok: true, softDeleted: action === 'delete', deleted: 0, deactivated: 0 }, error: null }
        },
        revalidateCatalog: () => { invalidations++ },
        recordAdminAction: async (...args) => { recorded.push(args) },
      })
      const body = action === 'create'
        ? { action, product, skus: [sellableSku], deletedSkuIds: [] }
        : action === 'update'
          ? { action, product: { ...product, id: productId }, skus: [sellableSku], deletedSkuIds: [] }
          : { action, product: { id: productId } }
      const response = await POST(request(body))
      assert.equal(response.status >= 400, fail)
      assert.equal(invalidations, fail ? 0 : 1, `${action} fail=${fail}`)
      assert.equal(recorded.length, fail ? 0 : 1)
    }
  }
  let invalidations = 0
  const { POST } = compileProducts({
    rpc: async () => { throw new Error('must not save invalid stock') },
    revalidateCatalog: () => { invalidations++ },
  })
  const invalid = await POST(request({
    action: 'create', product,
    skus: [{ ...sellableSku, stock_qty: 1.5 }],
    deletedSkuIds: [],
  }))
  assert.equal(invalid.status, 400)
  assert.equal(invalidations, 0)
  let unauthorizedInvalidations = 0
  const unauth = compileProducts({
    rpc: async () => ({ data: { id: productId }, error: null }),
    revalidateCatalog: () => { unauthorizedInvalidations++ }, authorized: false,
  })
  assert.equal((await unauth.POST(request({ action: 'delete', product: { id: productId } }))).status, 401)
  assert.equal(unauthorizedInvalidations, 0)
})
