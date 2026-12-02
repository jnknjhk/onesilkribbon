const path = require('node:path')
const { loadEnvConfig } = require('@next/env')
const { createClient } = require('@supabase/supabase-js')
const guides = require('../content-seeds/seo-buying-guides.json')

async function publishGuides() {
  loadEnvConfig(path.resolve(__dirname, '..'))
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_KEY
  if (!url || !key) throw new Error('The app Supabase URL and service key are required.')

  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
  const publishedAt = new Date().toISOString()
  const posts = guides.map(guide => ({ ...guide, is_published: true, published_at: publishedAt }))
  const { data, error } = await db.from('journal_posts')
    .upsert(posts, { onConflict: 'slug', ignoreDuplicates: true })
    .select('slug')
  if (error) throw new Error('Unable to publish the SEO guides (' + (error.code || 'database error') + ').')

  const created = new Set((data || []).map(row => row.slug))
  for (const { slug } of posts) console.log((created.has(slug) ? 'Published ' : 'Kept existing ') + slug)
}

publishGuides().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
