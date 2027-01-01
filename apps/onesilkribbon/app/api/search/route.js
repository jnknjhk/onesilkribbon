import { storefrontCopy, searchTerms as sharedSearchTerms } from '@/lib/storefront-copy'
import { fabricColourSearchTerms, productIsPubliclySellable } from '@/lib/fabric'
import { clientIpKey as sharedClientIpKey, trustedClientIp as sharedTrustedClientIp } from '@/lib/client-ip'
import { displayImageUrl } from '@/lib/display-image'
import { supabaseAdmin as supabase } from '@osr/core/lib/supabase'
import { NextResponse } from 'next/server'

const COLUMNS = ['name', 'description', 'collection']
const PRODUCT_COLUMNS = 'id,name,slug,images,collection,description,specifications,attribute_config'
const SELLABLE_SKU_BATCH = 200
const SELLABLE_SKU_PAGE = 500
const RESULT_LIMIT = 8
const CANDIDATE_LIMIT = Math.max(40, RESULT_LIMIT * 5)
const MAX_SEARCH_TERMS = 6
const MAX_SKU_COLOUR_TERMS = 6
const MAX_SKU_QUERIES = 24
const SKU_SEARCH_ROW_LIMIT = 250
const SEARCH_SKU_ID_LIMIT = 96
const SEARCH_IP_LIMIT_PER_MINUTE = 30
const SEARCH_CACHE_TTL_MS = 60 * 1000
const SEARCH_CACHE_MAX = 300
const searchCache = new Map()

// Migration 55 adds generated products.search_text and product_skus
// colour_search/search_text. Before it runs PostgREST reports those columns as
// missing; treat that as "legacy schema" so the legacy column queries still
// succeed without flagging partial results or disabling the cache.
function isMissingSearchColumnError(error) {
  if (!error) return false
  const code = String(error.code || '')
  if (code === '42703' || code === 'PGRST204' || code === 'PGRST205') return true
  const message = `${error.message || ''} ${error.details || ''} ${error.hint || ''}`
  return /(?:search_text|colour_search)/i.test(message) &&
    /(?:does not exist|not find|unknown column|schema cache)/i.test(message)
}

// Shared rightmost-XFF parser (lib/client-ip.js); missing/invalid headers map
// to the fixed fail-closed 'unknown' bucket.
function trustedClientIp(req) {
  return typeof sharedTrustedClientIp === 'function' ? sharedTrustedClientIp(req) : null
}

function clientIpKey(req) {
  return typeof sharedClientIpKey === 'function' ? sharedClientIpKey(req) : 'unknown'
}

async function fingerprintIp(ip) {
  try {
    const bytes = new TextEncoder().encode(`osr-search-rate:${ip}`)
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes)
    return Array.from(new Uint8Array(digest).slice(0, 16), b => b.toString(16).padStart(2, '0')).join('')
  } catch {
    return null
  }
}

// Public search fans out several ILIKE queries; cap per-IP requests before any
// of them run. The shared atomic bucket table keeps this working across
// serverless instances; failures fall open like the other public endpoints.
async function consumeSearchBudget(req) {
  if (typeof supabase?.rpc !== 'function') return null
  const ip = clientIpKey(req)
  if (!ip) return null
  const ipHash = await fingerprintIp(ip)
  if (!ipHash) return null
  try {
    const { data, error } = await supabase.rpc('consume_checkout_budget', {
      p_buckets: [{
        key: `search:ip:${ipHash}:1m`,
        limit: SEARCH_IP_LIMIT_PER_MINUTE,
        window_seconds: 60,
      }],
    })
    if (error) {
      if (error.code === 'PGRST202' || error.code === '42883') {
        console.error('Search rate limit migration is not applied; continuing')
      } else {
        console.error('Search rate limit unavailable; continuing')
      }
      return null
    }
    if (data?.allowed !== false) return null
    const retryAfter = Math.max(1, ...(data.buckets || [])
      .filter(bucket => bucket.allowed === false)
      .map(bucket => Math.ceil(Number(bucket.retry_after) || 60)))
    return NextResponse.json(
      { error: 'Too many search requests. Please wait a moment and try again.', results: [], partial: false },
      { status: 429, headers: { 'Retry-After': String(retryAfter), 'Cache-Control': 'no-store' } }
    )
  } catch {
    console.error('Search rate limit unavailable; continuing')
    return null
  }
}

function readCachedSearch(key) {
  const entry = searchCache.get(key)
  if (!entry) return null
  if (entry.expiresAt <= Date.now()) {
    searchCache.delete(key)
    return null
  }
  return entry.payload
}

function writeCachedSearch(key, payload) {
  const now = Date.now()
  if (searchCache.size >= SEARCH_CACHE_MAX) {
    for (const [entryKey, entry] of searchCache) {
      if (entry.expiresAt <= now) searchCache.delete(entryKey)
    }
    while (searchCache.size >= SEARCH_CACHE_MAX) {
      const oldest = searchCache.keys().next().value
      if (oldest === undefined) break
      searchCache.delete(oldest)
    }
  }
  searchCache.set(key, { payload, expiresAt: now + SEARCH_CACHE_TTL_MS })
}

function searchTerms(query) {
  const raw = typeof sharedSearchTerms === 'function'
    ? sharedSearchTerms(query)
    : [query, query.replace(/\bcrepe\b/gi, 'crêpe').replace(/\bvivid blossoms\b/gi, 'Chazi Yanhong'), storefrontCopy(query)]
  const seen = new Set()
  const out = []
  for (const term of raw || []) {
    if (typeof term !== 'string' || !term) continue
    const key = term.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(term)
    if (out.length >= MAX_SEARCH_TERMS) break
  }
  return out
}

const escapePattern = term => `%${term.replace(/[\\%_]/g, character => '\\' + character).replace(/\*/g, '_')}%`
const publicRow = row => {
  const { id, name, slug, images, collection } = row
  return {
    id,
    name: storefrontCopy(name),
    slug,
    images: Array.isArray(images) ? images.map(image => displayImageUrl(image)) : images,
    collection,
  }
}

async function findSkuProductIds(terms) {
  const queries = []
  const patterns = { colour: new Set(), colour_search: new Set(), search_text: new Set() }
  const pushColumn = (column, term) => {
    if (queries.length >= MAX_SKU_QUERIES) return
    const pattern = escapePattern(term)
    const key = pattern.toLowerCase()
    if (!pattern || patterns[column].has(key)) return
    patterns[column].add(key)
    queries.push({
      generated: column === 'colour_search' || column === 'search_text',
      query: supabase.from('product_skus').select('product_id')
        .eq('is_active', true).ilike(column, pattern).limit(SKU_SEARCH_ROW_LIMIT),
    })
  }
  // search_text/colour_search are generated columns covering the colour column
  // plus legacy attributes (including COLOR/Colour/Color/颜色 keys); width and
  // length anchors are in search_text.
  const pushTerm = term => {
    pushColumn('colour', term)
    pushColumn('colour_search', term)
    pushColumn('search_text', term)
  }
  const pushNumber = (column, value) => {
    if (queries.length >= MAX_SKU_QUERIES) return
    queries.push({
      generated: false,
      query: supabase.from('product_skus').select('product_id')
        .eq('is_active', true).eq(column, value).limit(SKU_SEARCH_ROW_LIMIT),
    })
  }
  const colourSeen = new Set()
  let colourCount = 0
  for (let i = 0; i < terms.length; i++) {
    const term = terms[i]
    pushTerm(term)
    if (i < 2 && typeof fabricColourSearchTerms === 'function' && colourCount < MAX_SKU_COLOUR_TERMS) {
      for (const spelling of fabricColourSearchTerms(term) || []) {
        const key = String(spelling || '').toLowerCase()
        if (!key || colourSeen.has(key)) continue
        colourSeen.add(key)
        colourCount++
        pushTerm(spelling)
        if (colourCount >= MAX_SKU_COLOUR_TERMS) break
      }
    }
    const width = term.match(/(?:^|[^\d.])(\d+(?:\.\d+)?)\s*mm\b/i)
    const widthValue = width ? Number(width[1]) : NaN
    // width_mm/length_m are integer columns; fractional values only match via
    // the generated search_text column and must not be sent as .eq() filters.
    if (Number.isInteger(widthValue) && widthValue > 0 && widthValue <= 2147483647) {
      pushNumber('width_mm', widthValue)
    }
    const length = term.match(/^(\d+(?:\.\d+)?)\s*(?:m|metres?|meters?)$/i)
    const lengthValue = length ? Number(length[1]) : NaN
    if (Number.isInteger(lengthValue) && lengthValue > 0 && lengthValue <= 2147483647) {
      pushNumber('length_m', lengthValue)
    }
  }
  if (!queries.length) return { ids: [], failed: false }
  const settled = await Promise.allSettled(queries.map(entry => entry.query))
  const ids = []
  const seenIds = new Set()
  let failed = false
  for (let index = 0; index < settled.length; index++) {
    const outcome = settled[index]
    if (outcome.status === 'rejected' || outcome.value?.error) {
      const error = outcome.status === 'rejected' ? outcome.reason : outcome.value.error
      // Pre-migration 55: generated columns are absent, but the legacy colour
      // column (and integer width/length) queries above still provide matches.
      if (queries[index].generated && isMissingSearchColumnError(error)) continue
      failed = true
      continue
    }
    for (const row of outcome.value?.data || []) {
      if (row?.product_id && !seenIds.has(row.product_id)) {
        seenIds.add(row.product_id)
        ids.push(row.product_id)
      }
    }
  }
  return { ids: ids.slice(0, SEARCH_SKU_ID_LIMIT), failed }
}

async function readSkuProducts(ids, seen) {
  const missing = ids.filter(id => !seen.has(id))
  if (!missing.length) return { rows: [], failed: false }
  const rows = []
  let failed = false
  for (let start = 0; start < missing.length && rows.length < CANDIDATE_LIMIT; start += 40) {
    const batch = missing.slice(start, start + 40)
    const { data, error } = await supabase.from('products')
      .select(PRODUCT_COLUMNS)
      .in('id', batch)
      .eq('is_active', true)
      .limit(CANDIDATE_LIMIT)
    if (error) { failed = true; break }
    for (const row of data || []) {
      if (!row || row.id == null || seen.has(row.id) || rows.some(item => item.id === row.id)) continue
      rows.push(row)
    }
  }
  return { rows: rows.slice(0, CANDIDATE_LIMIT), failed }
}

// specifications/care_instructions and other product-level indexed text.
async function findProductTextProductIds(terms) {
  const queries = []
  const patterns = new Set()
  for (const term of terms) {
    const pattern = escapePattern(term)
    const key = pattern.toLowerCase()
    if (patterns.has(key)) continue
    patterns.add(key)
    queries.push(supabase.from('products').select(PRODUCT_COLUMNS)
      .eq('is_active', true).ilike('search_text', pattern).limit(CANDIDATE_LIMIT))
  }
  if (!queries.length) return { rows: [], failed: false }
  const settled = await Promise.allSettled(queries)
  const rows = []
  const seenIds = new Set()
  let failed = false
  for (const outcome of settled) {
    if (outcome.status === 'rejected' || outcome.value?.error) {
      const error = outcome.status === 'rejected' ? outcome.reason : outcome.value.error
      // Pre-migration 55: skip the indexed product-text source; product
      // name/description/collection queries still cover the legacy schema.
      if (isMissingSearchColumnError(error)) continue
      failed = true
      continue
    }
    for (const row of outcome.value?.data || []) {
      if (row && row.id != null && !seenIds.has(row.id)) {
        seenIds.add(row.id)
        rows.push(row)
      }
    }
  }
  return { rows: rows.slice(0, CANDIDATE_LIMIT), failed }
}

// Active SKU price evidence for the matched products, in bounded batches with
// an ID cursor so the PostgREST row cap cannot hide a sellable variant.
async function readSellableSkuEvidence(productIds) {
  const skusByProduct = new Map()
  let failed = false
  for (let start = 0; start < productIds.length; start += SELLABLE_SKU_BATCH) {
    const batch = productIds.slice(start, start + SELLABLE_SKU_BATCH)
    let cursor
    for (;;) {
      let query = supabase.from('product_skus')
        .select('id, product_id, price_gbp, is_active')
        .in('product_id', batch).eq('is_active', true)
        .order('id').limit(SELLABLE_SKU_PAGE)
      if (cursor) query = query.gt('id', cursor)
      let result
      try {
        result = await query
      } catch {
        failed = true
        break
      }
      if (result?.error) {
        failed = true
        break
      }
      const rows = Array.isArray(result?.data) ? result.data : []
      for (const sku of rows) {
        if (sku?.product_id == null) continue
        if (!skusByProduct.has(sku.product_id)) skusByProduct.set(sku.product_id, [])
        skusByProduct.get(sku.product_id).push(sku)
      }
      if (rows.length < SELLABLE_SKU_PAGE) break
      cursor = rows.at(-1)?.id
      if (!cursor) {
        failed = true
        break
      }
    }
    if (failed) break
  }
  return { skusByProduct, failed }
}

export async function GET(req) {
  let q
  try {
    q = new URL(req.url).searchParams.get('q')?.trim()
  } catch {
    return NextResponse.json({ code: 'search_unavailable', error: 'Search is temporarily unavailable. Please try again.', results: [], partial: false }, { status: 503 })
  }
  if (!q || q.length < 2 || q.length > 100) return NextResponse.json({ results: [], partial: false })
  const limited = await consumeSearchBudget(req)
  if (limited) return limited
  const cacheKey = q.toLowerCase()
  const cached = readCachedSearch(cacheKey)
  if (cached) return NextResponse.json(cached)
  // PostgREST rewrites even escaped * to %. Use a single-character match
  // for that character, then enforce the literal substring on returned rows.
  try {
    const terms = searchTerms(q)
    const queries = terms.flatMap(term => COLUMNS.map(column => {
      const pattern = escapePattern(term)
      return supabase.from('products').select(PRODUCT_COLUMNS)
        .eq('is_active', true).ilike(column, pattern).limit(CANDIDATE_LIMIT)
    }))
    const settled = await Promise.allSettled(queries)
    let failures = 0
    const candidates = new Map()
    const sellable = new Map()
    // Verify public sellability before capping results. Candidates are checked
    // in discovery order; unsellable matches never consume the visible limit or
    // hide later SKU/specification matches.
    const addCandidates = async rows => {
      const fresh = []
      for (const row of rows) {
        if (!row || row.id == null || candidates.has(row.id)) continue
        candidates.set(row.id, row)
        fresh.push(row)
      }
      if (!fresh.length) return
      const { skusByProduct, failed } = await readSellableSkuEvidence(fresh.map(row => row.id))
      if (failed) failures++
      for (const row of fresh) {
        if (productIsPubliclySellable(row, skusByProduct.get(row.id) || [])) sellable.set(row.id, row)
      }
    }
    const initialRows = []
    for (const outcome of settled) {
      if (outcome.status === 'rejected' || outcome.value?.error) { failures++; continue }
      for (const row of outcome.value.data || []) {
        if (q.includes('*') && !COLUMNS.some(column =>
          typeof row?.[column] === 'string' && terms.some(term => row[column].toLowerCase().includes(term.toLowerCase())))) continue
        initialRows.push(row)
      }
    }
    if (failures === queries.length) {
      return NextResponse.json({ code: 'search_unavailable', error: 'Search is temporarily unavailable. Please try again.', results: [], partial: false }, { status: 503 })
    }
    await addCandidates(initialRows)
    // Colour, width and length live on the SKU rows. Only search them when the
    // product-text matches did not already fill the sellable result list.
    if (sellable.size < RESULT_LIMIT && !q.includes('*')) {
      try {
        const skuMatches = await findSkuProductIds(terms)
        if (skuMatches.failed) failures++
        if (skuMatches.ids.length) {
          const productMatches = await readSkuProducts(skuMatches.ids, candidates)
          if (productMatches.failed) failures++
          await addCandidates(productMatches.rows)
        }
        // Specifications, care instructions and other indexed product text.
        if (sellable.size < RESULT_LIMIT) {
          const textMatches = await findProductTextProductIds(terms)
          if (textMatches.failed) failures++
          await addCandidates(textMatches.rows)
        }
      } catch {
        failures++
      }
    }
    // Only publicly sellable products are searchable. If SKU evidence cannot
    // be read, keep the partial flag set and include only catalogue-only rows
    // that are qualified by product data alone.
    const results = []
    for (const row of sellable.values()) {
      results.push(publicRow(row))
      if (results.length >= RESULT_LIMIT) break
    }
    // A partial failure still returns the readable matches, flagged so the UI can
    // say that some sources are missing instead of "no products found".
    const payload = { results, partial: failures > 0 }
    if (failures === 0) writeCachedSearch(cacheKey, payload)
    return NextResponse.json(payload)
  } catch {
    return NextResponse.json({ code: 'search_unavailable', error: 'Search is temporarily unavailable. Please try again.', results: [], partial: false }, { status: 503 })
  }
}
