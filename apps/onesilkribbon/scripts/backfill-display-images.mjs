import { createHash } from 'node:crypto'
import { readdir, readFile, rename, writeFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createClient } from '@supabase/supabase-js'
import { encodeDisplayImage } from '../lib/encode-display-image.mjs'
import {
  DISPLAY_IMAGE_CACHE, DISPLAY_IMAGE_DIR, DISPLAY_IMAGE_WIDTHS, displayVariant,
} from '../lib/display-image-settings.mjs'

const APP = fileURLToPath(new URL('../', import.meta.url))
const PUBLIC = path.join(APP, 'public')
const MANIFEST = path.join(APP, 'lib', 'display-image-manifest.json')
const SITE = 'https://onesilkribbon.com'
const FORMAT = /\.(?:png|jpe?g|avif)$/i
const SOURCE_TABLES = [
  ['products', 'id,images,attribute_config,specifications', 'id', ['is_active']],
  ['product_skus', 'id,images,products!inner(id)', 'id', ['is_active', 'products.is_active']],
  ['site_images', 'key,url', 'key', []],
  ['journal_posts', 'id,cover_image,sections', 'id', ['is_published']],
]
const STORAGE_BUCKETS = new Set(['media', 'products', 'site-images'])
const EXTERNAL_HOSTS = new Set(['cdn.shopify.com'])
const args = process.argv.slice(2)
const mode = args.shift()
if (!['--inventory', '--sample', '--apply'].includes(mode)) {
  throw new Error('Use --inventory, --sample, or --apply')
}

const host = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).origin
const db = createClient(host, process.env.SUPABASE_SERVICE_KEY, { auth: { persistSession: false } })
const bucket = db.storage.from('media')
const manifest = JSON.parse(await readFile(MANIFEST, 'utf8'))
const candidates = new Set()
const skippedHosts = new Set()

function addCandidate(input) {
  try {
    const url = new URL(input, SITE)
    if (!FORMAT.test(url.pathname)) return
    if (url.origin === SITE || url.origin === 'https://www.onesilkribbon.com') return
    const bucketName = url.pathname.match(/^\/storage\/v1\/object\/public\/([^/]+)\//)?.[1]
    if (url.protocol === 'https:' &&
        ((url.origin === host && STORAGE_BUCKETS.has(bucketName)) || EXTERNAL_HOSTS.has(url.hostname))) {
      candidates.add(url.href)
    } else {
      skippedHosts.add(url.hostname)
    }
  } catch {
    // Non-URL strings are also present in these JSON fields.
  }
}

async function addTableImages() {
  for (const [table, fields, key, filters] of SOURCE_TABLES) {
    for (let offset = 0; ; offset += 500) {
      let query = db.from(table).select(fields).order(key).range(offset, offset + 499)
      for (const filter of filters) query = query.eq(filter, true)
      const { data, error } = await query
      if (error) throw new Error(`${table}: ${error.message}`)
      for (const row of data) {
        for (const [url] of JSON.stringify(row).matchAll(/https?:\/\/[^\s"'<>\\]+/g)) addCandidate(url)
      }
      if (data.length < 500) break
    }
  }
}

async function addLocalImages(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const filename = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      await addLocalImages(filename)
    } else if (FORMAT.test(filename)) {
      candidates.add('/' + path.relative(PUBLIC, filename).split(path.sep).join('/'))
    }
  }
}

function imageGroup(source) {
  if (source.startsWith('/')) return 'local'
  return new URL(source).hostname
}

async function saveManifest() {
  const entries = Object.entries(manifest).filter(([source]) => candidates.has(source))
  const sorted = Object.fromEntries(entries.sort(([a], [b]) => a.localeCompare(b)))
  await writeFile(`${MANIFEST}.tmp`, JSON.stringify(sorted, null, 2) + '\n')
  await rename(`${MANIFEST}.tmp`, MANIFEST)
}

async function convert(source, sample) {
  const local = source.startsWith('/')
  let bytes
  if (local) {
    bytes = await readFile(path.join(PUBLIC, source.slice(1)))
  } else {
    const response = await fetch(source, { redirect: 'error', signal: AbortSignal.timeout(30_000) })
    if (!response.ok) throw new Error(`source HTTP ${response.status}`)
    bytes = Buffer.from(await response.arrayBuffer())
  }

  const key = createHash('sha256').update(source).digest('hex').slice(0, 32)
  const objectBase = `${DISPLAY_IMAGE_DIR}/${key}`
  const publicBase = local ? `/${objectBase}` : bucket.getPublicUrl(objectBase).data.publicUrl
  let fullBytes
  for (const width of DISPLAY_IMAGE_WIDTHS) {
    const output = await encodeDisplayImage(bytes, width)
    fullBytes = output.length
    const name = displayVariant(objectBase, width)
    if (local || sample) {
      const destination = path.join(sample ? args[0] : PUBLIC, name)
      await mkdir(path.dirname(destination), { recursive: true })
      await writeFile(destination, output)
    } else {
      const { error } = await bucket.upload(name, output, {
        contentType: 'image/webp', cacheControl: DISPLAY_IMAGE_CACHE, upsert: false,
      })
      if (error && String(error.statusCode) !== '409' && error.error !== 'Duplicate') {
        throw new Error(`upload ${width}px: ${error.message}`)
      }
    }
  }

  if (!sample) manifest[source] = publicBase
  return { source, originalBytes: bytes.length, fullBytes }
}

await addTableImages()
await addLocalImages(path.join(PUBLIC, 'images'))
const pending = [...candidates].filter(source => !Object.hasOwn(manifest, source))
const groups = {}
for (const source of pending) groups[imageGroup(source)] = (groups[imageGroup(source)] ?? 0) + 1
console.log(JSON.stringify({ total: candidates.size, pending: groups, skippedHosts: [...skippedHosts] }))
if (mode === '--inventory') process.exit(0)
if (mode === '--sample' && !args[0]) throw new Error('--sample requires an output directory')
const queue = mode === '--sample'
  ? pending.filter(source => /shared-fabric\/(?:habotai|crepe-de-chine|organza)\//.test(source))
      .filter((source, _, all) => all.find(item => item.split('/').at(-2) === source.split('/').at(-2)) === source)
  : pending

let complete = 0
let failed = 0
let originalBytes = 0
let fullBytes = 0
let index = 0
async function worker() {
  while (index < queue.length) {
    const source = queue[index++]
    try {
      const result = await convert(source, mode === '--sample')
      originalBytes += result.originalBytes
      fullBytes += result.fullBytes
      complete++
      if (mode === '--sample') console.log(JSON.stringify(result))
    } catch (error) {
      failed++
      console.error(`${source}: ${error.message}`)
    }
  }
}
await Promise.all(Array.from({ length: 5 }, worker))
if (mode === '--apply') await saveManifest()
console.log(JSON.stringify({ complete, failed, originalBytes, fullBytes }))
if (failed) process.exitCode = 1
