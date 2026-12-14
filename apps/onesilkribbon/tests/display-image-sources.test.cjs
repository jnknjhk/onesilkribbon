const { test } = require('node:test')
const assert = require('node:assert/strict')

const options = {
  host: 'https://project.supabase.co',
  buckets: new Set(['media', 'products', 'site-images']),
  externalHosts: new Set(['cdn.shopify.com']),
}

test('own-site storage references share the pathname key used by displayImageUrl', async () => {
  const { classifyImageSource, storageObject } = await import('../scripts/display-image-sources.mjs')
  const relative = '/storage/v1/object/public/media/journal/hero.jpg'
  assert.equal(classifyImageSource(relative, options).key, relative)
  assert.equal(classifyImageSource(`https://onesilkribbon.com${relative}?v=1`, options).key, relative)
  assert.equal(classifyImageSource(`https://www.onesilkribbon.com${relative}`, options).key, relative)
  assert.deepEqual(storageObject('/storage/v1/object/public/media/a%20b.jpg'), {
    bucket: 'media', path: 'a b.jpg',
  })
})

test('Supabase-host and external media keep their full URL key', async () => {
  const { classifyImageSource } = await import('../scripts/display-image-sources.mjs')
  const supabase = 'https://project.supabase.co/storage/v1/object/public/products/a.jpg'
  assert.equal(classifyImageSource(supabase, options).key, supabase)
  const shopify = 'https://cdn.shopify.com/s/files/1/0732/a.jpg?v=1'
  assert.equal(classifyImageSource(shopify, options).key, shopify)
})

test('non-media, unsupported buckets and unknown hosts are not converted', async () => {
  const { classifyImageSource } = await import('../scripts/display-image-sources.mjs')
  assert.deepEqual(classifyImageSource('https://onesilkribbon.com/images/logo.png', options), {})
  assert.deepEqual(classifyImageSource('/storage/v1/object/public/private/a.jpg', options), {})
  assert.deepEqual(classifyImageSource('https://example.com/a.jpg', options), { skippedHost: 'example.com' })
  assert.deepEqual(classifyImageSource('not a url', options), {})
  assert.deepEqual(classifyImageSource('https://cdn.shopify.com/a.pdf', options), {})
})

test('manifest entries are preserved unless pruning is explicit', async () => {
  const { selectManifestEntries } = await import('../scripts/display-image-sources.mjs')
  const manifest = { '/old.jpg': '/old-webp', '/keep.jpg': '/keep-webp' }
  const candidates = new Set(['/keep.jpg', '/new.jpg'])
  assert.deepEqual(selectManifestEntries(manifest, candidates), [
    ['/keep.jpg', '/keep-webp'],
    ['/old.jpg', '/old-webp'],
  ])
  assert.deepEqual(selectManifestEntries(manifest, candidates, true), [
    ['/keep.jpg', '/keep-webp'],
  ])
})
