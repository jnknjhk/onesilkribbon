const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')

test('SEO guide seeding reports conflicting slugs and only overwrites with explicit opt-in', () => {
  const { planGuideSync } = require('../scripts/seed-seo-guides.cjs')
  const posts = [{
    slug: 'guide-a', title: 'Seed title', category: 'Silk Fabric', excerpt: 'Seed excerpt',
    intro: 'Intro', read_time: '3 min read', sections: [{ heading: 'H', body: 'B' }], closing: 'End',
    is_published: true, published_at: '2026-12-01T00:00:00Z',
  }]
  assert.throws(() => planGuideSync(posts, [{
    slug: 'guide-a', title: 'Different title', category: 'Silk Fabric', excerpt: 'Seed excerpt',
    intro: 'Intro', read_time: '3 min read', sections: [{ body: 'B', heading: 'H' }], closing: 'End',
    is_published: true, published_at: '2025-01-01T00:00:00Z',
  }]), /Existing journal post differs from the seed.*guide-a.*title/)

  const updated = planGuideSync(posts, [{
    slug: 'guide-a', title: 'Different title', category: 'Silk Fabric', excerpt: 'Seed excerpt',
    intro: 'Intro', read_time: '3 min read', sections: [{ body: 'B', heading: 'H' }], closing: 'End',
    is_published: true, published_at: '2025-01-01T00:00:00Z',
  }], { updateExisting: true })
  assert.deepEqual(updated.conflicts, [{ slug: 'guide-a', title: 'Different title', fields: ['title'] }])
  // Section object key order and runtime-only published_at do not count as content differences.
  const same = planGuideSync(posts, [{
    slug: 'guide-a', title: 'Seed title', category: 'Silk Fabric', excerpt: 'Seed excerpt',
    intro: 'Intro', read_time: '3 min read', sections: [{ body: 'B', heading: 'H' }], closing: 'End',
    is_published: true, published_at: '2025-01-01T00:00:00Z',
  }])
  assert.deepEqual(same.conflicts, [])
})

test('SEO guide seeding uses ignoreDuplicates by default and overwrites only with --update-existing', async () => {
  const { publishGuides } = require('../scripts/seed-seo-guides.cjs')
  const upserts = []
  const db = { from(table) {
    assert.equal(table, 'journal_posts')
    const q = {
      select: () => q,
      in: async () => ({ data: [{
        slug: 'guide-a', title: 'Old title', category: 'Silk Fabric', excerpt: 'Seed excerpt',
        intro: 'Intro', read_time: '3 min read', sections: [], closing: 'End',
        is_published: true, published_at: '2025-01-01T00:00:00Z',
      }], error: null }),
      upsert: (rows, options) => {
        upserts.push({ rows, options })
        return { select: async () => ({ data: rows.map(row => ({ slug: row.slug })), error: null }) }
      },
    }
    return q
  } }
  const guides = [{
    slug: 'guide-a', title: 'Seed title', category: 'Silk Fabric', excerpt: 'Seed excerpt',
    intro: 'Intro', read_time: '3 min read', sections: [], closing: 'End',
  }]
  await assert.rejects(
    publishGuides({ db, guides, updateExisting: false }),
    /--update-existing/
  )
  assert.equal(upserts.length, 0)

  const result = await publishGuides({ db, guides, updateExisting: true, publishedAt: '2026-12-16T00:00:00Z' })
  assert.equal(upserts.length, 1)
  assert.deepEqual(upserts[0].options, { onConflict: 'slug' })
  // An existing publication date is preserved when content is refreshed.
  assert.equal(upserts[0].rows[0].published_at, '2025-01-01T00:00:00Z')
  assert.deepEqual(result.log, ['Updated guide-a'])
  assert.deepEqual(result.conflicts.map(item => item.fields), [['title']])

  // With no existing conflicting row the default path still uses ignoreDuplicates.
  const noExisting = { from: () => {
    const q = {
      select: () => q,
      in: async () => ({ data: [], error: null }),
      upsert: (rows, options) => {
        upserts.push({ rows, options })
        return { select: async () => ({ data: rows.map(row => ({ slug: row.slug })), error: null }) }
      },
    }
    return q
  } }
  const created = await publishGuides({ db: noExisting, guides, updateExisting: false })
  assert.deepEqual(created.log, ['Published guide-a'])
  assert.equal(upserts.at(-1).options.ignoreDuplicates, true)
})

test('backfill display image script loads .env and fails clearly when Supabase env is missing', () => {
  const source = read('scripts/backfill-display-images.mjs')
  assert.match(source, /loadEnvConfig\(APP\)/)
  assert.match(source, /if \(!supabaseUrl \|\| !serviceKey\)/)
  assert.match(source, /NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_KEY are required/)
  assert.match(source, /--verify/)
  assert.match(source, /findMissingVariants/)
  // Run the script with an explicitly empty environment so it cannot reach a database.
  const result = spawnSync(process.execPath, [path.join(root, 'scripts', 'backfill-display-images.mjs'), '--inventory'], {
    cwd: root,
    env: {
      ...process.env,
      NEXT_PUBLIC_SUPABASE_URL: '',
      SUPABASE_SERVICE_KEY: '',
    },
    encoding: 'utf8',
  })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_KEY are required/)
})

test('halloween journal sync validates both Supabase URL and service key', () => {
  const source = read('scripts/sync-halloween-journal.cjs')
  assert.match(source, /const url = process\.env\.NEXT_PUBLIC_SUPABASE_URL/)
  assert.match(source, /const key = process\.env\.SUPABASE_SERVICE_KEY/)
  assert.match(source, /if \(!url \|\| !key\) throw Error\('The app Supabase URL and service key are required\.'\)/)
  const result = spawnSync(process.execPath, [path.join(root, 'scripts', 'sync-halloween-journal.cjs')], {
    cwd: root,
    env: {
      ...process.env,
      NEXT_PUBLIC_SUPABASE_URL: '',
      SUPABASE_SERVICE_KEY: '',
    },
    encoding: 'utf8',
  })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /URL and service key are required/)
})

test('catalog split scripts preflight slug conflicts and validate wooden spool specifications', () => {
  const fine = read('scripts/split-fine-silk-ribbons.sql')
  assert.match(fine, /Target product slug conflict\(s\) for Fine Silk Ribbons/)
  assert.match(fine, /having count\(\*\) > 1/)
  assert.match(fine, /where product\.slug = any\(target_slugs\)/)
  const wooden = read('scripts/split-wooden-spools.sql')
  assert.match(wooden, /Target product slug conflict\(s\) for Wooden Spools/)
  assert.match(wooden, /Wooden spool specifications must be a JSON array/)
  assert.match(wooden, /jsonb_typeof\(source_product\.specifications\) is distinct from 'array'/)
})

test('Playwright config refuses to start the local dev server against remote Supabase', () => {
  const configPath = path.join(root, 'playwright.config.js')
  const result = spawnSync(process.execPath, ['-e', `require(${JSON.stringify(configPath)})`], {
    cwd: root,
    env: {
      ...process.env,
      E2E_BASE_URL: '',
      E2E_ALLOW_PRODUCTION: '',
      NEXT_PUBLIC_SUPABASE_URL: 'https://production-project.supabase.co',
    },
    encoding: 'utf8',
  })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /Refusing to start local E2E dev server against remote Supabase/)

  const allowed = spawnSync(process.execPath, ['-e', `require(${JSON.stringify(configPath)})`], {
    cwd: root,
    env: {
      ...process.env,
      E2E_BASE_URL: 'https://staging.example.test',
      NEXT_PUBLIC_SUPABASE_URL: 'https://production-project.supabase.co',
    },
    encoding: 'utf8',
  })
  assert.equal(allowed.status, 0, allowed.stderr)
  const source = read('playwright.config.js')
  assert.match(source, /reuseExistingServer: process\.env\.E2E_REUSE === '1'/)
})
