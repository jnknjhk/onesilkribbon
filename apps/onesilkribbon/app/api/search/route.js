import { storefrontCopy, searchTerms as sharedSearchTerms } from '@/lib/storefront-copy'
import { fabricColourSearchTerms } from '@/lib/fabric'
import { clientIpKey as sharedClientIpKey, trustedClientIp as sharedTrustedClientIp } from '@/lib/client-ip'
import { supabaseAdmin as supabase } from '@osr/core/lib/supabase'
import { NextResponse } from 'next/server'

const COLUMNS = ['name', 'description', 'collection']
const RESULT_LIMIT = 8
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
  if (typeof sharedSearchTerms === 'function') return sharedSearchTerms(query)
  const catalogueSpelling = query.replace(/\bcrepe\b/gi, 'crêpe').replace(/\bvivid blossoms\b/gi, 'Chazi Yanhong')
  return [...new Set([query, catalogueSpelling, storefrontCopy(query)])]
}

const escapePattern = term => `%${term.replace(/[\\%_]/g, character => '\\' + character).replace(/\*/g, '_')}%`
const publicRow = row => {
  const { id, name, slug, images, collection } = row
  return { id, name: storefrontCopy(name), slug, images, collection }
}

async function findSkuProductIds(terms) {
  const queries = []
  const patterns = { colour: new Set(), colour_search: new Set(), search_text: new Set() }
  const pushColumn = (column, term) => {
    const pattern = escapePattern(term)
    if (!pattern || patterns[column].has(pattern)) return
    patterns[column].add(pattern)
    queries.push({
      generated: column === 'colour_search' || column === 'search_text',
      query: supabase.from('product_skus').select('product_id')
        .eq('is_active', true).ilike(column, pattern).limit(40),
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
    queries.push({
      generated: false,
      query: supabase.from('product_skus').select('product_id')
        .eq('is_active', true).eq(column, value).limit(40),
    })
  }
  for (const term of terms) {
    pushTerm(term)
    if (typeof fabricColourSearchTerms === 'function') {
      for (const spelling of fabricColourSearchTerms(term) || []) pushTerm(spelling)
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
  return { ids: ids.slice(0, 24), failed }
}

async function readSkuProducts(ids, seen) {
  const missing = ids.filter(id => !seen.has(id))
  if (!missing.length) return { rows: [], failed: false }
  const { data, error } = await supabase.from('products')
    .select('id,name,slug,images,collection,description')
    .in('id', missing.slice(0, 24))
    .eq('is_active', true)
    .limit(RESULT_LIMIT)
  if (error) return { rows: [], failed: true }
  return { rows: (data || []).filter(row => row?.id && !seen.has(row.id)), failed: false }
}

// specifications/care_instructions and other product-level indexed text.
async function findProductTextProductIds(terms) {
  const queries = []
  const patterns = new Set()
  for (const term of terms) {
    const pattern = escapePattern(term)
    if (patterns.has(pattern)) continue
    patterns.add(pattern)
    queries.push(supabase.from('products').select('id,name,slug,images,collection,description')
      .eq('is_active', true).ilike('search_text', pattern).limit(RESULT_LIMIT))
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
      if (row?.id && !seenIds.has(row.id)) {
        seenIds.add(row.id)
        rows.push(row)
      }
    }
  }
  return { rows: rows.slice(0, RESULT_LIMIT), failed }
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
      return supabase.from('products').select('id,name,slug,images,collection,description')
        .eq('is_active', true).ilike(column, pattern).limit(RESULT_LIMIT)
    }))
    const settled = await Promise.allSettled(queries)
    const seen = new Map()
    let failures = 0
    for (const outcome of settled) {
      if (outcome.status === 'rejected' || outcome.value?.error) { failures++; continue }
      for (const row of outcome.value.data || []) {
        if (q.includes('*') && !COLUMNS.some(column =>
          typeof row[column] === 'string' && terms.some(term => row[column].toLowerCase().includes(term.toLowerCase())))) continue
        if (!seen.has(row.id)) seen.set(row.id, publicRow(row))
      }
    }
    if (failures === queries.length) {
      return NextResponse.json({ code: 'search_unavailable', error: 'Search is temporarily unavailable. Please try again.', results: [], partial: false }, { status: 503 })
    }
    // Colour, width and length live on the SKU rows. Only search them when the
    // product-text matches did not already fill the result list.
    if (seen.size < RESULT_LIMIT && !q.includes('*')) {
      try {
        const skuMatches = await findSkuProductIds(terms)
        const productMatches = skuMatches.ids.length
          ? await readSkuProducts(skuMatches.ids, seen)
          : { rows: [], failed: false }
        if (skuMatches.failed || productMatches.failed) failures++
        for (const row of productMatches.rows) {
          if (!seen.has(row.id)) seen.set(row.id, publicRow(row))
        }
        // Specifications, care instructions and other indexed product text.
        if (seen.size < RESULT_LIMIT) {
          const textMatches = await findProductTextProductIds(terms)
          if (textMatches.failed) failures++
          for (const row of textMatches.rows) {
            if (!seen.has(row.id)) seen.set(row.id, publicRow(row))
          }
        }
      } catch {
        failures++
      }
    }
    // A partial failure still returns the readable matches, flagged so the UI can
    // say that some sources are missing instead of "no products found".
    const payload = { results: [...seen.values()].slice(0, RESULT_LIMIT), partial: failures > 0 }
    if (failures === 0) writeCachedSearch(cacheKey, payload)
    return NextResponse.json(payload)
  } catch {
    return NextResponse.json({ code: 'search_unavailable', error: 'Search is temporarily unavailable. Please try again.', results: [], partial: false }, { status: 503 })
  }
}
