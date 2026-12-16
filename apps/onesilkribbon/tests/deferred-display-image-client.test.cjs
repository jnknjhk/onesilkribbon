const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const manifest = JSON.parse(read('lib/display-image-manifest.json'))

const walk = (dir, out = []) => {
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = path.posix.join(dir, entry.name)
    if (entry.isDirectory()) walk(rel, out)
    else if (/\.(?:js|jsx)$/.test(entry.name)) out.push(rel)
  }
  return out
}

test('server resolver still maps manifest and upload sources exactly as before', async () => {
  const { createDisplayImageUrl } = await import(pathToFileURL(path.join(root, 'lib/display-image-core.mjs')).href)
  const displayImageUrl = createDisplayImageUrl(manifest)
  const local = '/images/silk-gallery/hero-desktop.jpg'
  assert.equal(displayImageUrl(local, 480), manifest[local] + '-480.webp')
  assert.equal(displayImageUrl(local), manifest[local] + '-1600.webp')
  const shopify = Object.keys(manifest).find(key => key.startsWith('https://cdn.shopify.com/'))
  assert.equal(displayImageUrl(shopify, 160), manifest[shopify] + '-160.webp')
  const storage = Object.keys(manifest).find(key => key.startsWith('/storage/v1/object/public/products/'))
  assert.equal(displayImageUrl(storage, 960), manifest[storage] + '-960.webp')
  const upload = '/storage/v1/object/public/media/product/1700000000-abcdef123456-webpv1.jpg'
  assert.equal(
    displayImageUrl(upload, 480),
    'https://onesilkribbon.com/storage/v1/object/public/media/display-webp-v1/uploads/product/1700000000-abcdef123456-webpv1.jpg-480.webp'
  )
  assert.equal(displayImageUrl('https://example.org/unmapped.jpg', 480), 'https://example.org/unmapped.jpg')
})

test('client resolver rewrites server-mapped display variants and bases without the manifest', async () => {
  const { clientDisplayImageUrl } = await import(pathToFileURL(path.join(root, 'lib/display-image-client.mjs')).href)
  const hash = 'a'.repeat(32)
  const relativeBase = `/display-webp-v1/${hash}`
  const relativeVariant = `${relativeBase}-1600.webp`
  assert.equal(clientDisplayImageUrl(relativeVariant, 160), `${relativeBase}-160.webp`)
  assert.equal(clientDisplayImageUrl(relativeVariant, 500), `${relativeBase}-960.webp`)
  assert.equal(clientDisplayImageUrl(relativeVariant, 9999), `${relativeBase}-1600.webp`)
  assert.equal(clientDisplayImageUrl(relativeBase, 480), `${relativeBase}-480.webp`)
  const absolute = `https://onesilkribbon.com/storage/v1/object/public/media/display-webp-v1/${hash}-1600.webp`
  assert.equal(clientDisplayImageUrl(absolute, 160), `https://onesilkribbon.com/storage/v1/object/public/media/display-webp-v1/${hash}-160.webp`)
  const uploadBase = `https://onesilkribbon.com/storage/v1/object/public/media/display-webp-v1/uploads/product/1700000000-abcdef123456-webpv1.jpg`
  assert.equal(clientDisplayImageUrl(`${uploadBase}-1600.webp`, 480), `${uploadBase}-480.webp`)
  assert.equal(
    clientDisplayImageUrl('/storage/v1/object/public/media/product/1700000000-abcdef123456-webpv1.jpg', 480),
    `${uploadBase}-480.webp`
  )
  assert.equal(clientDisplayImageUrl('/images/silk-gallery/hero-silk-collection-desktop.webp', 480), '/images/silk-gallery/hero-silk-collection-desktop.webp')
  assert.equal(clientDisplayImageUrl('', 480), '')
})

test('the custom loader and storefront client components never import the manifest resolver', () => {
  const loader = read('lib/display-image-loader.js')
  assert.doesNotMatch(loader, /display-image-manifest|from ['"]\.\/display-image['"]|display-image-admin/)
  assert.match(loader, /clientDisplayImageUrl/)
  const client = read('lib/display-image-client.mjs')
  assert.doesNotMatch(client, /display-image-manifest|from ['"]\.\/display-image(?:['"]|-core)/)

  for (const file of [...walk('app'), ...walk('components'), ...walk('admin')]) {
    const source = read(file)
    if (source.startsWith("'use client'") || source.startsWith('"use client"')) {
      assert.doesNotMatch(source, /from ['"]@\/lib\/display-image['"]/, `${file} must not import the server display image manifest`)
    }
  }
  for (const file of ['lib/display-image.js', 'lib/display-image-admin.js']) {
    assert.match(read(file), /display-image-manifest\.json/)
  }
  assert.ok(read('app/login/page.jsx').includes(manifest['/images/logo.png']),
    'login logo must use the server-resolved display base instead of the unmapped original')
})
