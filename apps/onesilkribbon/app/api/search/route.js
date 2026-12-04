import { storefrontCopy } from '@/lib/storefront-copy'
import { supabaseAdmin as supabase } from '@osr/core/lib/supabase'
import { NextResponse } from 'next/server'

const COLUMNS = ['name', 'description', 'collection']

function searchTerms(query) {
  const catalogueSpelling = query.replace(/\bcrepe\b/gi, 'crêpe').replace(/\bvivid blossoms\b/gi, 'Chazi Yanhong')
  return [...new Set([query, catalogueSpelling, storefrontCopy(query)])]
}

export async function GET(req) {
  let q
  try {
    q = new URL(req.url).searchParams.get('q')?.trim()
  } catch {
    return NextResponse.json({ code: 'search_unavailable', error: 'Search is temporarily unavailable. Please try again.', results: [], partial: false }, { status: 503 })
  }
  if (!q || q.length < 2 || q.length > 100) return NextResponse.json({ results: [], partial: false })
  // PostgREST rewrites even escaped * to %. Use a single-character match
  // for that character, then enforce the literal substring on returned rows.
  try {
    const terms = searchTerms(q)
    const queries = terms.flatMap(term => COLUMNS.map(column => {
      const pattern = `%${term.replace(/[\\%_]/g, character => '\\' + character).replace(/\*/g, '_')}%`
      return supabase.from('products').select('id,name,slug,images,collection,description')
        .eq('is_active', true).ilike(column, pattern).limit(8)
    }))
    const settled = await Promise.allSettled(queries)
    const seen = new Map()
    let failures = 0
    for (const outcome of settled) {
      if (outcome.status === 'rejected' || outcome.value?.error) { failures++; continue }
      for (const row of outcome.value.data || []) {
        if (q.includes('*') && !COLUMNS.some(column =>
          typeof row[column] === 'string' && terms.some(term => row[column].toLowerCase().includes(term.toLowerCase())))) continue
        if (!seen.has(row.id)) {
          const { id, name, slug, images, collection } = row
          seen.set(id, { id, name: storefrontCopy(name), slug, images, collection })
        }
      }
    }
    if (failures === queries.length) {
      return NextResponse.json({ code: 'search_unavailable', error: 'Search is temporarily unavailable. Please try again.', results: [], partial: false }, { status: 503 })
    }
    // A partial failure still returns the readable matches, flagged so the UI can
    // say that some sources are missing instead of "no products found".
    return NextResponse.json({ results: [...seen.values()].slice(0, 8), partial: failures > 0 })
  } catch {
    return NextResponse.json({ code: 'search_unavailable', error: 'Search is temporarily unavailable. Please try again.', results: [], partial: false }, { status: 503 })
  }
}
