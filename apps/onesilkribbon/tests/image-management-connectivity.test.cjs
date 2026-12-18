const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const compile = (file, bindings, exportsList) => {
  const source = read(file)
    .replace(/^import [\s\S]*? from ['"][^'"]+['"]$/gm, '')
    .replace(/^export /gm, '')
  return new Function(...Object.keys(bindings), source + `;return {${exportsList}}`)(...Object.values(bindings))
}

const collections = compile('lib/collections.js', {}, 'COLLECTIONS, COLLECTION_SLUGS')
const mediaUrls = require('../lib/media-url.mjs')
const displaySettings = require('../lib/display-image-settings.mjs')

test('every configured site_images slot is consumed by a storefront surface', () => {
  const { siteConfig } = compile('admin/site-config.js', { COLLECTIONS: collections.COLLECTIONS }, 'siteConfig')
  const keys = siteConfig.imageSlots.flatMap(group => group.keys.map(item => item.key))

  // Legacy dead hero carousel keys are retired from the admin config
  for (let i = 1; i <= 5; i++) {
    assert.ok(!keys.includes(`home_hero_${i}`), `legacy key home_hero_${i} should be removed`)
  }

  const home = read('app/page.jsx')
  const homeClient = read('app/HomeClient.jsx')
  const hero = read('components/home/GalleryHero.jsx')
  const chrome = read('components/StorefrontChrome.jsx')
  const collectionsPage = read('app/collections/page.jsx')
  const ribbonHub = read('app/collections/silk-ribbons/page.jsx')
  const collectionDetail = read('app/collections/[slug]/page.jsx')
  const about = read('app/about/page.jsx')

  for (const key of ['home_hero_desktop', 'home_hero_tablet', 'home_hero_mobile', 'home_story']) {
    assert.ok(keys.includes(key), `site-config missing ${key}`)
    assert.ok(home.includes(key), `app/page.jsx must read ${key}`)
  }
  assert.match(homeClient, /<GalleryHero heroImages=\{heroImages\}/)
  assert.match(hero, /heroImages\?\.desktop/)
  assert.match(hero, /heroImages\?\.tablet/)
  assert.match(hero, /heroImages\?\.mobile/)

  assert.ok(keys.includes('nav_mega'))
  assert.match(chrome, /eq\('key', 'nav_mega'\)/)
  assert.match(chrome, /STOREFRONT_SITE_IMAGES_CACHE_TAG/)

  assert.match(ribbonHub, /from\('site_images'\)/)
  assert.match(ribbonHub, /STOREFRONT_SITE_IMAGES_CACHE_TAG/)
  assert.match(collectionsPage, /home_col_\$\{collection\.slug\}/)
  assert.match(collectionDetail, /hero_\$\{slug\}/)

  for (const key of ['about_hero', 'about_main', 'about_craft', 'about_colour', 'about_wedding', 'about_gifting', 'about_making']) {
    assert.ok(keys.includes(key))
    assert.ok(about.includes(key))
  }
})

test('admin media GET filters by namespace and usage and attaches usedBy labels', async () => {
  const mediaRows = [
    { id: 'm1', namespace: 'site', filename: 'hero.jpg', path: 'site/1-a.jpg', url: 'https://onesilkribbon.com/storage/v1/object/public/media/site/1-a.jpg', created_at: '2026-12-03' },
    { id: 'm2', namespace: 'product', filename: 'ribbon.jpg', path: 'product/2-b.jpg', url: 'http://127.0.0.1:8100/storage/v1/object/public/media/product/2-b.jpg', created_at: '2026-12-02' },
    { id: 'm3', namespace: 'site', filename: 'unused-banner.jpg', path: 'site/3-c.jpg', url: 'https://onesilkribbon.com/storage/v1/object/public/media/site/3-c.jpg', created_at: '2026-12-01' },
  ]
  const tableData = {
    media: mediaRows,
    products: [{ id: 'p1', name: 'Pearl White', images: ['https://onesilkribbon.com/storage/v1/object/public/media/product/2-b.jpg'], attribute_config: [], specifications: [] }],
    product_skus: [],
    site_images: [{ key: 'home_hero_desktop', url: 'https://onesilkribbon.com/storage/v1/object/public/media/site/1-a.jpg' }],
    journal_posts: [],
  }

  function makeQuery(table) {
    let rows = [...(tableData[table] || [])]
    const q = {
      select() { return q },
      order() { return q },
      eq(col, val) { rows = rows.filter(r => r[col] === val); return q },
      ilike(col, pat) {
        const needle = pat.replace(/^%|%$/g, '').toLowerCase()
        rows = rows.filter(r => String(r[col] || '').toLowerCase().includes(needle))
        return q
      },
      range(from, to) {
        return Promise.resolve({ data: rows.slice(from, to + 1), error: null, count: rows.length })
      },
    }
    return q
  }

  const supabaseAdmin = { from: makeQuery }
  const fetchAll = async build => build().range(0, 999)
  const { GET } = compile('admin/api/media.js', {
    ...displaySettings,
    ...mediaUrls,
    encodeDisplayImage: async () => Buffer.from('webp'),
    supabaseAdmin,
    verifyAdmin: async () => ({ email: 'admin@example.test' }),
    errorResponse: e => { throw e },
    fetchAll,
    isMissingRpc: () => false,
    escapeLike: s => s,
    recordAdminAction: async () => {},
    randomUUID: () => '1234567890ab',
  }, 'GET')

  const resAll = await (await GET({ url: 'https://onesilkribbon.com/api/admin/media?includeUsage=1' })).json()
  assert.equal(resAll.total, 3)
  assert.deepEqual(resAll.media.find(m => m.id === 'm1').usedBy, ['网站图片 home_hero_desktop'])
  assert.deepEqual(resAll.media.find(m => m.id === 'm2').usedBy, ['商品「Pearl White」'])
  assert.deepEqual(resAll.media.find(m => m.id === 'm3').usedBy, [])

  const resSite = await (await GET({ url: 'https://onesilkribbon.com/api/admin/media?namespace=site&includeUsage=1' })).json()
  assert.deepEqual(resSite.media.map(m => m.id), ['m1', 'm3'])

  const resUnused = await (await GET({ url: 'https://onesilkribbon.com/api/admin/media?usage=unused' })).json()
  assert.equal(resUnused.total, 1)
  assert.deepEqual(resUnused.media.map(m => m.id), ['m3'])

  const resUsed = await (await GET({ url: 'https://onesilkribbon.com/api/admin/media?usage=used' })).json()
  assert.equal(resUsed.total, 2)
  assert.deepEqual(resUsed.media.map(m => m.id), ['m1', 'm2'])
})

test('admin site-images GET preserves array shape and returns fallback previews with ?withFallbacks=1', async () => {
  const siteRows = [
    { key: 'home_hero_desktop', url: 'https://onesilkribbon.com/storage/v1/object/public/media/site/hero.jpg' },
    { key: 'home_hero_1', url: 'https://onesilkribbon.com/storage/v1/object/public/media/site/legacy.jpg' },
  ]
  const productsByCollection = {
    'fine-silk-ribbons': [{ images: ['https://onesilkribbon.com/storage/v1/object/public/media/product/fine.jpg'] }],
    'hand-frayed-silk-ribbons': [{ images: ['https://onesilkribbon.com/storage/v1/object/public/media/product/frayed.jpg'] }],
  }
  const supabase = {
    from(table) {
      if (table === 'site_images') {
        return { select: () => ({ order: async () => ({ data: siteRows, error: null }) }) }
      }
      if (table === 'products') {
        let slug = ''
        const q = {
          select() { return q },
          eq(col, val) { if (col === 'collection') slug = val; return q },
          order() { return q },
          limit: async () => ({ data: productsByCollection[slug] || [], error: null }),
        }
        return q
      }
      throw new Error('Unexpected table: ' + table)
    },
  }

  const { GET } = compile('admin/api/site-images.js', {
    supabase,
    verifyAdmin: async () => ({ email: 'admin@example.test' }),
    errorResponse: e => { throw e },
    revalidateSiteImages: () => {},
    recordAdminAction: async () => {},
    COLLECTION_SLUGS: collections.COLLECTION_SLUGS,
    normalizeMediaUrl: mediaUrls.normalizeMediaUrl,
  }, 'GET')

  const plain = await (await GET({ url: 'https://onesilkribbon.com/api/admin/site-images' })).json()
  assert.ok(Array.isArray(plain))
  assert.equal(plain.length, 2)

  const rich = await (await GET({ url: 'https://onesilkribbon.com/api/admin/site-images?withFallbacks=1' })).json()
  assert.equal(rich.images.length, 2)
  assert.equal(rich.fallbacks.home_hero_desktop.url, '/images/silk-gallery/hero-silk-collection-desktop.webp')
  // Tablet & mobile inherit custom desktop hero when not separately configured
  assert.equal(rich.fallbacks.home_hero_tablet.url, siteRows[0].url)
  assert.equal(rich.fallbacks.home_hero_mobile.url, siteRows[0].url)
  assert.equal(rich.fallbacks.nav_mega.url, '/images/silk-gallery/hero-desktop.jpg')
  assert.equal(rich.fallbacks['home_col_fine-silk-ribbons'].url, 'https://onesilkribbon.com/storage/v1/object/public/media/product/fine.jpg')
  assert.equal(rich.fallbacks.home_story.url, 'https://onesilkribbon.com/storage/v1/object/public/media/product/frayed.jpg')
})
