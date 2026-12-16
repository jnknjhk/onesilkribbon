const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createClient } = require('@supabase/supabase-js')
const fs = require('node:fs')
const path = require('node:path')
const { storefrontCopy } = require('../lib/storefront-copy.js')
const { supplierSearchTerms } = require('../admin/pages/products/product-presentation.js')
const fabricTypesLib = require('../lib/fabric-types.js')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const strip = source => source.replace(/^import .*$/gm, '').replace(/^export /gm, '')

const helpers = new Function(strip(read('admin/api/_helpers.js')) +
  ';return { cleanSearch, sanitizeSearch, escapeLike, isMissingColumnError }')()
const fabricSource = read('lib/fabric.js')
const fabricBindings = (() => {
  const source = strip(fabricSource)
  const loaded = new Function('storefrontCopy', `${source};return {
    FABRIC_COLLECTION, FABRIC_COLOUR_NAMES, fabricPublishErrors,
    normalizeFabricDraftSkus, normalizeFabricSpecifications,
    fabricSkuColour, fabricColourSearchTerms,
  }`)(storefrontCopy)
  return loaded
})()

const UUID = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

function attrsFor(row) {
  const attrs = row.attributes && typeof row.attributes === 'object' ? row.attributes : {}
  const colourKeys = ['Colour', 'Color', 'COLOR', 'color', '颜色']
  return {
    colourSearch: colourKeys.map(key => attrs[key] ?? '').join(' '),
    attrsText: JSON.stringify(attrs),
  }
}

function withGeneratedColumns(product) {
  const search = [product.name, product.description, product.collection,
    product.care_instructions, JSON.stringify(product.specifications ?? [])].join(' ')
  return { ...product, search_text: search.toLowerCase() }
}

function withSkuGeneratedColumns(sku) {
  const { colourSearch, attrsText } = attrsFor(sku)
  return {
    ...sku,
    colour_search: [sku.colour ?? '', colourSearch].join(' ').toLowerCase(),
    search_text: [sku.colour ?? '', attrsText, sku.width_mm ?? '', sku.length_m ?? ''].join(' ').toLowerCase(),
  }
}

const NUMBER_COLUMNS = new Set(['stock_qty', 'price_gbp', 'width_mm', 'length_m', 'sort_order', 'uses_count'])
const BASE_OR_COLUMNS = {
  products: new Set(['name', 'slug', 'search_text']),
  product_skus: new Set(['sku_code', 'colour', 'colour_search', 'search_text', 'stock_qty', 'price_gbp', 'is_active']),
  product_internal_names: new Set(['internal_name']),
  coupons: new Set(['code', 'description', 'code_search']),
}

const TABLE_COLUMNS = {
  products: new Set(['id', 'name', 'slug', 'description', 'care_instructions', 'collection', 'is_active',
    'is_featured', 'images', 'attribute_config', 'specifications', 'sort_order', 'created_at', 'search_text']),
  product_skus: new Set(['id', 'product_id', 'sku_code', 'colour', 'colour_hex', 'colour_search', 'search_text',
    'attributes', 'width_mm', 'length_m', 'price_gbp', 'stock_qty', 'is_active', 'images']),
  product_internal_names: new Set(['product_id', 'internal_name']),
}

class PostgrestRejection extends Error {}

function ilikeRegex(pattern) {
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

function compareValues(column, row, value) {
  if (value === 'null') return row[column] === null || row[column] === undefined
  if (value === 'true') return row[column] === true
  if (value === 'false') return row[column] === false
  const actual = row[column]
  if (actual === null || actual === undefined) return false
  if (NUMBER_COLUMNS.has(column) && /^-?\d+(?:\.\d+)?$/.test(value)) {
    return Number(actual) === Number(value)
  }
  return String(actual) === String(value)
}

function applyOperator(column, op, value, row) {
  const actual = row[column]
  if (op === 'eq') return compareValues(column, row, value)
  if (op === 'neq') return !compareValues(column, row, value)
  if (op === 'is') return compareValues(column, row, value)
  if (op === 'ilike') {
    if (actual === null || actual === undefined) return false
    return ilikeRegex(value).test(String(actual))
  }
  if (['gt', 'gte', 'lt', 'lte'].includes(op)) {
    const left = NUMBER_COLUMNS.has(column) ? Number(actual) : actual
    const right = NUMBER_COLUMNS.has(column) ? Number(value) : value
    if (left === null || left === undefined || Number.isNaN(left) || Number.isNaN(right)) return false
    if (op === 'gt') return left > right
    if (op === 'gte') return left >= right
    if (op === 'lt') return left < right
    return left <= right
  }
  throw new PostgrestRejection(`unsupported operator ${op}`)
}

function parseCondition(condition, allowedColumns) {
  const match = /^([A-Za-z0-9_]+)\.(ilike|eq|neq|gt|gte|lt|lte|is)\.(.*)$/s.exec(condition)
  if (!match) throw new PostgrestRejection(`invalid logic condition: ${condition}`)
  const [, column, op, rawValue] = match
  if (!allowedColumns.has(column)) {
    throw new PostgrestRejection(`column ${column} is not a base column of this table`)
  }
  const value = rawValue.startsWith('not.') ? `not.${rawValue.slice(4)}` : rawValue
  if (value.startsWith('not.')) {
    return row => !applyOperator(column, op, value.slice(4), row)
  }
  return row => applyOperator(column, op, value, row)
}

function splitTopLevel(value, separator = ',') {
  const parts = []
  let depth = 0
  let start = 0
  for (let i = 0; i < value.length; i++) {
    if (value[i] === '(') depth++
    else if (value[i] === ')') depth--
    else if (value[i] === separator && depth === 0) {
      parts.push(value.slice(start, i))
      start = i + 1
    }
  }
  parts.push(value.slice(start))
  return parts
}

function parseOr(expression, allowedColumns) {
  let inner = expression
  if (inner.startsWith('(') && inner.endsWith(')')) inner = inner.slice(1, -1)
  if (!inner) return () => true
  const predicates = splitTopLevel(inner).map(condition => parseCondition(condition, allowedColumns))
  return row => predicates.some(predicate => predicate(row))
}

function parseFlatFilter(key, value, allowedColumns) {
  if (value.startsWith('not.')) {
    const [, op, ...rest] = value.split('.')
    const inner = rest.join('.')
    const predicate = parseFlatFilter(key, `${op}.${inner}`, allowedColumns)
    return row => !predicate(row)
  }
  if (value.startsWith('in.(') && value.endsWith(')')) {
    const items = value.slice(4, -1).split(',').map(item => item.trim().replace(/^"|"$/g, ''))
    return row => items.includes(String(row[key]))
  }
  const dot = value.indexOf('.')
  if (dot === -1) throw new PostgrestRejection(`invalid filter ${key}=${value}`)
  const op = value.slice(0, dot)
  const operand = value.slice(dot + 1)
  if (!allowedColumns.has(key)) throw new PostgrestRejection(`unknown column ${key}`)
  return row => applyOperator(key, op, operand, row)
}

function projectRow(row, select, tables, table) {
  if (!select || select.includes('*')) return { ...row }
  const tokens = splitTopLevel(select)
  const out = {}
  for (const rawToken of tokens) {
    const token = rawToken.trim()
    if (!token) continue
    const open = token.indexOf('(')
    if (open !== -1) {
      const aliasPart = token.slice(0, open).trim()
      const relation = aliasPart.split('!')[0].split(':').pop().trim()
      const alias = aliasPart.includes(':') ? aliasPart.split(':')[0].trim() : relation
      const inner = token.slice(open + 1, token.lastIndexOf(')'))
      if (alias === 'internal') {
        const aliasRow = (tables.product_internal_names || []).find(item => item.product_id === row.id)
        out[alias] = aliasRow ? { internal_name: aliasRow.internal_name } : null
      } else if (alias === 'products') {
        const product = (tables.products || []).find(item => item.id === row.product_id)
        if (!product) continue
        const fields = splitTopLevel(inner).map(field => field.trim().split(':').pop().split('(')[0].trim())
        const embedded = {}
        for (const field of fields) {
          if (field === 'internal') {
            const aliasRow = (tables.product_internal_names || []).find(item => item.product_id === product.id)
            embedded.internal = aliasRow ? { internal_name: aliasRow.internal_name } : null
          } else if (inner.includes('internal:product_internal_names')) {
            if (field !== 'internal_name' && field in product) embedded[field] = product[field]
          } else if (field in product) embedded[field] = product[field]
        }
        if (inner.includes('internal:product_internal_names(internal_name)') && !('internal' in embedded)) {
          const aliasRow = (tables.product_internal_names || []).find(item => item.product_id === product.id)
          embedded.internal = aliasRow ? { internal_name: aliasRow.internal_name } : null
        }
        out[alias] = embedded
      } else if (alias === 'empty_sku') {
        out[alias] = []
      }
      continue
    }
    const column = token.split(':').pop().trim()
    if (column in row) out[column] = row[column]
  }
  return out
}

function sortRows(rows, order) {
  if (!order) return rows
  const specs = order.split(',').map(part => {
    const [column, direction] = part.split('.')
    return { column: column.trim(), descending: direction === 'desc' }
  })
  return [...rows].sort((a, b) => {
    for (const { column, descending } of specs) {
      const left = a[column]
      const right = b[column]
      if (left === right) continue
      if (left === null || left === undefined) return 1
      if (right === null || right === undefined) return -1
      let cmp
      if (column === 'created_at' || column === 'updated_at') {
        cmp = String(left).localeCompare(String(right))
      } else if (NUMBER_COLUMNS.has(column)) {
        cmp = Number(left) - Number(right)
      } else {
        cmp = String(left) < String(right) ? -1 : 1
      }
      if (cmp !== 0) return descending ? -cmp : cmp
    }
    return 0
  })
}

function createFakePostgrest({ tables, missingSearchError = null }) {
  const calls = []
  const db = createClient('https://example.invalid', 'fixture', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async url => {
        const parsed = new URL(url)
        const table = parsed.pathname.split('/').at(-1)
        const params = parsed.searchParams
        const entries = [...params.entries()]
        calls.push({ table, params, url: decodedUrl(parsed) })
        if (missingSearchError) {
          const serialized = entries.map(([key, value]) => `${key}=${value}`).join('&')
          if (/search_text|colour_search/.test(serialized)) {
            return Response.json({
              code: missingSearchError,
              message: missingSearchError === '42703'
                ? 'column products.search_text does not exist'
                : "Could not find the 'search_text' column of 'products' in the schema cache",
              details: null,
              hint: null,
            }, { status: 400 })
          }
        }
        try {
          const result = respond(table, params, tables)
          return Response.json(result.rows, {
            headers: { 'Content-Range': `*/${result.total}`, 'Content-Type': 'application/json' },
          })
        } catch (error) {
          if (error instanceof PostgrestRejection) {
            return Response.json({ code: 'PGRST100', message: error.message, details: null, hint: null }, { status: 400 })
          }
          throw error
        }
      },
    },
  })
  return { db, calls }
}

function decodedUrl(parsed) {
  return parsed.origin + parsed.pathname + '?' + [...parsed.searchParams.entries()]
    .map(([key, value]) => `${key}=${value}`).join('&')
}

function respond(table, params, tables) {
  if (table === 'settings') {
    return { rows: [{ key: 'low_stock_threshold', value: '6' }], total: 1 }
  }
  if (table === 'fabric_types') {
    const rows = tables.fabric_types || []
    return { rows, total: rows.length }
  }
  const source = (tables[table] || []).map(row => ({ ...row }))
  const select = params.get('select') || '*'
  const allowed = TABLE_COLUMNS[table] || BASE_OR_COLUMNS[table] || new Set()
  const orAllowed = BASE_OR_COLUMNS[table] || new Set()
  const predicates = []

  for (const [key, value] of params.entries()) {
    if (['select', 'order', 'offset', 'limit', 'columns'].includes(key)) continue
    if (key === 'or') {
      predicates.push(parseOr(value, orAllowed))
      continue
    }
    if (key.includes('.')) {
      if (table === 'products' && key.startsWith('empty_sku.')) continue
      if (table === 'product_skus' && key.startsWith('products.')) continue
      throw new PostgrestRejection(`relation filter ${key} is not valid on ${table}`)
    }
    if (key === 'head') continue
    predicates.push(parseFlatFilter(key, value, allowed))
  }

  let rows = source
  if (table === 'products') {
    const skuFilters = [...params.entries()].filter(([key]) => key.startsWith('empty_sku.'))
    const wantsEmptySku = select.includes('empty_sku:product_skus!inner')
    if (wantsEmptySku || skuFilters.length) {
      const skuRows = (tables.product_skus || []).map(withSkuGeneratedColumns)
      rows = rows.filter(product => {
        const matches = skuRows.filter(sku => sku.product_id === product.id).filter(sku => {
          for (const [rawKey, rawValue] of skuFilters) {
            const key = rawKey.slice('empty_sku.'.length)
            if (key === 'or') {
              if (!parseOr(rawValue, BASE_OR_COLUMNS.product_skus)(sku)) return false
              continue
            }
            if (!parseFlatFilter(key, rawValue, BASE_OR_COLUMNS.product_skus)(sku)) return false
          }
          return true
        })
        return matches.length > 0
      })
    }
  }
  if (table === 'product_skus') {
    const productFilters = [...params.entries()].filter(([key]) => key.startsWith('products.'))
    const products = (tables.products || []).map(withGeneratedColumns)
    rows = rows.map(withSkuGeneratedColumns).filter(sku => {
      const product = products.find(item => item.id === sku.product_id)
      if (!product) return false
      if (select.includes('products!inner')) {
        for (const [rawKey, rawValue] of productFilters) {
          const key = rawKey.slice('products.'.length)
          const allowedProduct = new Set(['name', 'slug', 'is_active', 'collection', 'search_text'])
          if (!parseFlatFilter(key, rawValue, allowedProduct)(product)) return false
        }
      }
      return true
    })
  }
  rows = rows.filter(row => predicates.every(predicate => predicate(row)))
  rows = sortRows(rows, params.get('order'))
  const total = rows.length
  const offset = Number(params.get('offset') || 0)
  const limit = params.get('limit') === null ? total : Number(params.get('limit'))
  const paged = rows.slice(offset, offset + limit).map(row => projectRow(row, select, tables, table))
  return { rows: paged, total }
}

function baseFixtures() {
  const now = '2026-12-01T00:00:00Z'
  const product = (id, name, slug, extra = {}) => withGeneratedColumns({
    id: UUID(id), name, slug, description: '', care_instructions: null, collection: 'ribbons',
    is_active: true, is_featured: false, images: [], attribute_config: [], specifications: [],
    sort_order: 0, created_at: now, ...extra,
  })
  const sku = (id, productId, colour, extra = {}) => withSkuGeneratedColumns({
    id: UUID(100 + id), product_id: UUID(productId), sku_code: `SKU-${id}`, colour,
    colour_hex: '#AABBCC', attributes: {}, width_mm: null, length_m: null, price_gbp: 10,
    stock_qty: 5, is_active: true, images: [], ...extra,
  })
  const products = [
    product(1, 'Silk Ribbon Alpha', 'alpha-ribbon'),
    product(2, 'Other Product', 'hidden-silk-slug'),
    product(3, 'Plain Honey', 'plain-honey'),
    product(4, 'Legacy Cloth', 'legacy-cloth', { collection: 'silk-fabric' }),
    product(5, 'Alias Product', 'alias-product'),
    product(6, 'No Match', 'no-match'),
    product(7, 'john_doe ribbon', 'john-doe'),
    product(8, 'johnxdoe ribbon', 'johnx-doe'),
  ]
  const skus = [
    sku(1, 1, 'Ivory', { stock_qty: 5 }),
    sku(2, 2, 'Ivory', { stock_qty: 5 }),
    sku(3, 3, 'Ivory', { sku_code: 'SILK-CODE-9', stock_qty: 5 }),
    sku(4, 4, '默认', { attributes: { COLOR: 'China Red' }, stock_qty: 3 }),
    sku(5, 5, 'Blue', { stock_qty: 5 }),
    sku(6, 6, 'Grey', { stock_qty: 5 }),
    sku(7, 7, 'Ivory', { stock_qty: 5 }),
    sku(8, 8, 'Ivory', { stock_qty: 5 }),
  ]
  return {
    products,
    product_skus: skus,
    product_internal_names: [{ product_id: UUID(5), internal_name: 'Secret Silk Alias' }],
  }
}

function loadProductsGet({ tables, missingSearchError = null } = {}) {
  const fake = createFakePostgrest({ tables, missingSearchError })
  const state = { canInternal: false }
  const bindings = {
    verifyAdmin: async () => ({ email: 'owner@example.com' }),
    supabase: fake.db,
    errorResponse: (error, options) => Response.json({ error: error?.message || 'error', tag: options?.tag }, { status: 500 }),
    canAccessInternalProductNames: async () => state.canInternal,
    storefrontCopy,
    presentation: () => ({ issues: [], title: '', summary: {}, previews: [] }),
    supplierSearchTerms,
    filterFabricCatalog: fabricTypesLib.filterFabricCatalog,
    fabricTypeChangeError: fabricTypesLib.fabricTypeChangeError,
    readAdminFabricTypes: async db => {
      const { data, error } = await db.from('fabric_types').select('*').order('position')
      if (error) throw error
      return (data || []).map(fabricTypesLib.toAdminFabricType).filter(Boolean)
    },
    ...fabricBindings,
    parseStockQuantity: value => value,
    revalidateCatalog: () => {},
    recordAdminAction: async () => {},
  }
  const source = strip(read('admin/api/_helpers.js')) + '\n' + strip(read('admin/api/products.js'))
  const GET = new Function(...Object.keys(bindings), `${source};return GET`)(...Object.values(bindings))
  return {
    ...fake,
    get: async (query, { canInternal = false } = {}) => {
      state.canInternal = canInternal
      const response = await GET(new Request('https://example.invalid/api/admin/products?' + query))
      return { status: response.status, body: await response.json() }
    },
  }
}

test('cleanSearch preserves literal underscores and escapes LIKE wildcards for existing callers', () => {
  assert.equal(helpers.sanitizeSearch('john_doe@example.com'), 'john_doe@example.com')
  assert.equal(helpers.cleanSearch('john_doe@example.com'), 'john\\_doe@example.com')
  assert.equal(helpers.cleanSearch('50%'), '50\\%')
  assert.equal(helpers.cleanSearch('a*b_c'), 'a b\\_c')
  assert.equal(helpers.cleanSearch('a,b(c)"d\\e'), 'a b c  d e')
  assert.equal(helpers.cleanSearch('x'.repeat(150)).length <= 200, true)
  assert.equal(helpers.sanitizeSearch('x'.repeat(150)).length, 100)
})

test('product search uses PostgREST-valid base-table OR filters and preserves OR semantics', async () => {
  const tables = baseFixtures()
  const { get, calls } = loadProductsGet({ tables })
  const silk = await get('view=list&q=Silk')
  assert.equal(silk.status, 200, JSON.stringify(silk.body))
  assert.deepEqual(silk.body.products.map(row => row.slug).sort(), ['alpha-ribbon', 'hidden-silk-slug', 'legacy-cloth', 'plain-honey'])
  assert.equal(silk.body.total, 4)
  for (const call of calls.filter(call => ['products', 'product_skus'].includes(call.table))) {
    assert.ok(!call.url.includes('colour_match'), call.url)
    assert.ok(!call.url.includes('sku_match'), call.url)
    assert.ok(!call.url.includes('alias_match'), call.url)
  }

  const code = await get('view=list&q=SILK-CODE')
  assert.equal(code.status, 200)
  assert.deepEqual(code.body.products.map(row => row.slug), ['plain-honey'])

  const slug = await get('view=list&q=hidden-silk')
  assert.equal(slug.status, 200)
  assert.deepEqual(slug.body.products.map(row => row.slug), ['hidden-silk-slug'])

  const literal = await get('view=list&q=john_doe')
  assert.equal(literal.status, 200)
  assert.deepEqual(literal.body.products.map(row => row.slug), ['john-doe'])
  const literalOr = calls.filter(call => call.table === 'products' && call.params.has('or'))
    .map(call => call.params.get('or')).join('|')
  assert.match(literalOr, /john\\_doe/, 'underscore must be escaped literally, not a wildcard')

  const hiddenAlias = await get('view=list&q=Secret', { canInternal: false })
  assert.deepEqual(hiddenAlias.body.products, [])
  const visibleAlias = await get('view=list&q=Secret', { canInternal: true })
  assert.equal(visibleAlias.status, 200)
  assert.deepEqual(visibleAlias.body.products.map(row => row.slug), ['alias-product'])
  assert.equal(visibleAlias.body.products[0].internal_name, 'Secret Silk Alias')
  assert.equal(visibleAlias.body.products[0].alias_match, undefined)
})

test('product search expands Classic Red to legacy China Red SKU attributes', async () => {
  const tables = baseFixtures()
  const { get, calls } = loadProductsGet({ tables })
  assert.ok(fabricBindings.fabricColourSearchTerms('Classic Red').includes('China Red'))
  assert.ok(fabricBindings.fabricColourSearchTerms('China Red').includes('Classic Red'))
  for (const query of ['Classic%20Red', 'Peacock%20Blue']) {
    const result = await get('view=list&q=' + query)
    assert.equal(result.status, 200)
    if (query.startsWith('Classic')) {
      assert.deepEqual(result.body.products.map(row => row.slug), ['legacy-cloth'])
      const skuOr = calls.filter(call => call.table === 'product_skus' && call.params.has('or'))
        .map(call => call.params.get('or')).join('|')
      assert.match(skuOr, /China Red/)
      assert.match(skuOr, /中国红/)
    }
  }
})

test('product search paginates and sorts the union of product and SKU matches', async () => {
  const tables = baseFixtures()
  const { get } = loadProductsGet({ tables })
  const page1 = await get('view=list&q=Silk&sort=name&pageSize=1&page=1')
  assert.equal(page1.status, 200)
  assert.equal(page1.body.total, 4)
  assert.equal(page1.body.totalPages, 4)
  assert.equal(page1.body.page, 1)
  assert.deepEqual(page1.body.products.map(row => row.slug), ['legacy-cloth'])
  const page2 = await get('view=list&q=Silk&sort=name&pageSize=1&page=2')
  assert.deepEqual(page2.body.products.map(row => row.slug), ['hidden-silk-slug'])
  const page3 = await get('view=list&q=Silk&sort=name&pageSize=1&page=3')
  assert.deepEqual(page3.body.products.map(row => row.slug), ['plain-honey'])
  const page4 = await get('view=list&q=Silk&sort=name&pageSize=1&page=4')
  assert.deepEqual(page4.body.products.map(row => row.slug), ['alpha-ribbon'])
})

test('stock out/low filters avoid cross-relation OR and keep fabric thresholds collection-aware', async () => {
  const products = [
    withGeneratedColumns({ id: UUID(1), name: 'Fabric Out', slug: 'fabric-out', collection: 'silk-fabric', is_active: true, created_at: '2026-12-01T00:00:00Z', specifications: [], attribute_config: [], images: [], sort_order: 0 }),
    withGeneratedColumns({ id: UUID(2), name: 'Fabric Low', slug: 'fabric-low', collection: 'silk-fabric', is_active: true, created_at: '2026-12-01T00:00:00Z', specifications: [], attribute_config: [], images: [], sort_order: 0 }),
    withGeneratedColumns({ id: UUID(3), name: 'Ribbon Out', slug: 'ribbon-out', collection: 'ribbons', is_active: true, created_at: '2026-12-01T00:00:00Z', specifications: [], attribute_config: [], images: [], sort_order: 0 }),
    withGeneratedColumns({ id: UUID(4), name: 'Ribbon Low', slug: 'ribbon-low', collection: 'ribbons', is_active: true, created_at: '2026-12-01T00:00:00Z', specifications: [], attribute_config: [], images: [], sort_order: 0 }),
    withGeneratedColumns({ id: UUID(5), name: 'Ribbon Fraction Low', slug: 'ribbon-fraction', collection: 'ribbons', is_active: true, created_at: '2026-12-01T00:00:00Z', specifications: [], attribute_config: [], images: [], sort_order: 0 }),
  ]
  const sku = (id, productId, code, colour, stock, extra = {}) => withSkuGeneratedColumns({
    id: UUID(100 + id), product_id: UUID(productId), sku_code: code, colour, colour_hex: '#fff',
    attributes: {}, width_mm: null, length_m: null, price_gbp: 10, stock_qty: stock, is_active: true, images: [], ...extra,
  })
  const tables = {
    products,
    product_skus: [
      sku(1, 1, 'FAB-OUT', '孔雀蓝', 0.5),
      sku(2, 2, 'FAB-LOW', '孔雀蓝', 3),
      sku(3, 3, 'RIB-OUT', 'Ivory', 0),
      sku(4, 4, 'RIB-LOW', 'Ivory', 2),
      sku(5, 5, 'RIB-FRAC', 'Ivory', 0.5),
      sku(6, 4, 'RIB-FREE', 'Ivory', 0, { price_gbp: 0 }),
      sku(7, 4, 'RIB-OFF', 'Ivory', 0, { is_active: false }),
    ],
    product_internal_names: [],
  }
  const { get, calls } = loadProductsGet({ tables })
  const out = await get('view=stock&status=out')
  assert.equal(out.status, 200, JSON.stringify(out.body))
  assert.deepEqual(out.body.skus.map(row => row.sku_code).sort(), ['FAB-OUT', 'RIB-OUT'])
  assert.equal(out.body.total, 2)

  // Every stock query must use collection-scoped branches rather than a
  // products.collection predicate inside product_skus.or.
  const skuCalls = calls.filter(call => call.table === 'product_skus')
  assert.ok(skuCalls.some(call => call.params.get('products.collection') === 'eq.silk-fabric'))
  assert.ok(skuCalls.some(call => call.params.get('products.collection') === 'neq.silk-fabric'))
  for (const call of skuCalls) {
    const or = call.params.get('or') || ''
    assert.ok(!or.includes('products.collection'), or)
    assert.ok(!or.includes('and('), or)
  }

  const low = await get('view=stock&status=low')
  assert.equal(low.status, 200, JSON.stringify(low.body))
  assert.deepEqual(low.body.skus.map(row => row.sku_code).sort(), ['FAB-LOW', 'RIB-FRAC', 'RIB-LOW'])
  assert.equal(low.body.total, 3)

  const fabricLow = await get('view=stock&status=low&collection=silk-fabric')
  assert.deepEqual(fabricLow.body.skus.map(row => row.sku_code), ['FAB-LOW'])
  const ribbonLow = await get('view=stock&status=low&collection=ribbons')
  assert.deepEqual(ribbonLow.body.skus.map(row => row.sku_code).sort(), ['RIB-FRAC', 'RIB-LOW'])

  const paged = await get('view=stock&status=low&pageSize=1&page=2')
  assert.equal(paged.body.total, 3)
  assert.equal(paged.body.totalPages, 3)
  assert.equal(paged.body.skus.length, 1)
})

test('stock search matches legacy attribute colours via generated columns and literal underscores', async () => {
  const tables = baseFixtures()
  const { get } = loadProductsGet({ tables })
  const classic = await get('view=stock&q=Classic%20Red')
  assert.equal(classic.status, 200, JSON.stringify(classic.body))
  assert.deepEqual(classic.body.skus.map(row => row.product_id), [UUID(4)])
  const literal = await get('view=stock&q=john_doe')
  assert.equal(literal.status, 200)
  assert.deepEqual(literal.body.skus.map(row => row.product_id), [UUID(7)])
})

for (const code of ['42703', 'PGRST204', 'PGRST205']) {
  test(`admin products fall back to base columns before migration 55 (${code})`, async () => {
    const tables = baseFixtures()
    const { get } = loadProductsGet({ tables, missingSearchError: code })
    const list = await get('view=list&q=Legacy')
    assert.equal(list.status, 200, JSON.stringify(list.body))
    assert.deepEqual(list.body.products.map(row => row.slug), ['legacy-cloth'])
    const stock = await get('view=stock&q=Legacy')
    assert.equal(stock.status, 200, JSON.stringify(stock.body))
    assert.deepEqual(stock.body.skus.map(row => row.product_id), [UUID(4)])
    assert.equal(stock.body.total, 1)
  })
}
