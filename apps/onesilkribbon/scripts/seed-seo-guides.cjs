const path = require('node:path')
const { loadEnvConfig } = require('@next/env')
const { createClient } = require('@supabase/supabase-js')
const guides = require('../content-seeds/seo-buying-guides.json')

const CONTENT_FIELDS = ['title', 'category', 'excerpt', 'intro', 'read_time', 'sections', 'closing', 'is_published']

function canonicalJson(value) {
  if (Array.isArray(value)) return value.map(canonicalJson)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonicalJson(value[key])]))
  }
  return value
}

// Compare seed posts with rows already using the same slug. Silent
// ignoreDuplicates used to hide a different article squatting on the slug and
// meant seed revisions never reached the database.
function planGuideSync(posts, existingRows, { updateExisting = false } = {}) {
  const existing = new Map((existingRows || []).map(row => [row.slug, row]))
  const conflicts = []
  for (const post of posts) {
    const row = existing.get(post.slug)
    if (!row) continue
    const normalise = (source, field) => JSON.stringify(canonicalJson(
      field === 'is_published' ? source?.[field] === true : source?.[field] ?? null
    ))
    const fields = CONTENT_FIELDS.filter(field =>
      normalise(row, field) !== normalise(post, field))
    if (fields.length) conflicts.push({ slug: post.slug, title: row.title ?? null, fields })
  }
  if (conflicts.length && !updateExisting) {
    const details = conflicts
      .map(conflict => `${conflict.slug}（${conflict.fields.join(', ')}）`)
      .join('; ')
    throw new Error(
      `Existing journal post differs from the seed: ${details}. ` +
      'Re-run with --update-existing to overwrite those fields, or change the seed slug.'
    )
  }
  return { conflicts, existingSlugs: new Set(existing.keys()), updateExisting }
}

async function publishGuides({
  updateExisting = process.argv.includes('--update-existing'),
  db: injectedDb,
  guides: inputGuides = guides,
  publishedAt = new Date().toISOString(),
} = {}) {
  let db = injectedDb
  if (!db) {
    loadEnvConfig(path.resolve(__dirname, '..'))
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL
    const key = process.env.SUPABASE_SERVICE_KEY
    if (!url || !key) throw new Error('The app Supabase URL and service key are required.')
    db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
  }

  const posts = inputGuides.map(guide => ({ ...guide, is_published: true, published_at: publishedAt }))
  const slugs = posts.map(post => post.slug)
  const { data: existing, error: readError } = await db.from('journal_posts')
    .select('slug,title,category,excerpt,intro,read_time,sections,closing,is_published,published_at')
    .in('slug', slugs)
  if (readError) throw new Error('Unable to read existing SEO guides (' + (readError.code || 'database error') + ').')

  const plan = planGuideSync(posts, existing || [], { updateExisting })
  if (updateExisting) {
    for (const conflict of plan.conflicts) {
      console.log(`Overwriting ${conflict.slug}: ${conflict.fields.join(', ')}`)
    }
  }
  const previousBySlug = new Map((existing || []).map(row => [row.slug, row]))
  const rows = posts.map(post => {
    const previous = previousBySlug.get(post.slug)
    return updateExisting && previous?.published_at
      ? { ...post, published_at: previous.published_at }
      : post
  })
  const { data, error } = updateExisting
    ? await db.from('journal_posts').upsert(rows, { onConflict: 'slug' }).select('slug')
    : await db.from('journal_posts')
      .upsert(rows, { onConflict: 'slug', ignoreDuplicates: true })
      .select('slug')
  if (error) throw new Error('Unable to publish the SEO guides (' + (error.code || 'database error') + ').')

  const returned = new Set((data || []).map(row => row.slug))
  const log = []
  for (const { slug } of posts) {
    let line
    if (updateExisting) {
      line = returned.has(slug)
        ? (plan.existingSlugs.has(slug) ? 'Updated ' : 'Published ') + slug
        : 'Unchanged ' + slug
    } else {
      line = (returned.has(slug) ? 'Published ' : 'Kept existing ') + slug
    }
    log.push(line)
    console.log(line)
  }
  return { log, conflicts: plan.conflicts }
}

module.exports = { planGuideSync, publishGuides }

if (require.main === module) {
  publishGuides().catch(error => {
    console.error(error.message)
    process.exitCode = 1
  })
}
