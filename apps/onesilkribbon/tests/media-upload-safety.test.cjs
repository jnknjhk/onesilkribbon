const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const source = fs.readFileSync(
  path.resolve(__dirname, '../admin/api/media.js'),
  'utf8'
).replace(/^import [\s\S]*? from ['"][^'"]+['"]$/gm, '').replace(/^export /gm, '')

const jpeg = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, ...Array(20).fill(0)])
const png = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, ...Array(16).fill(0)])
const text = Buffer.from('not an image at all')
const mediaUrls = require('../lib/media-url.mjs')
const displaySettings = { ...require('../lib/display-image-settings.mjs'), ...mediaUrls }

function fakeFile({ bytes = jpeg, type = 'image/jpeg', name = 'photo.jpg', size = bytes.length } = {}) {
  return {
    name,
    type,
    size,
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  }
}

function harness({ file = fakeFile(), namespace = 'product', insertError = null, failUploadAt = null } = {}) {
  const calls = { upload: [], remove: [], inserted: null }
  const storage = {
    from() {
      return {
        upload: async (filePath, buffer, options) => {
          calls.upload.push({ filePath, buffer, options })
          return { error: calls.upload.length === failUploadAt ? new Error('upload failed') : null }
        },
        getPublicUrl: filePath => ({ data: { publicUrl: `http://127.0.0.1:8100/storage/v1/object/public/media/${filePath}` } }),
        remove: async paths => { calls.remove.push(paths); return { error: null } },
      }
    },
  }
  const supabaseAdmin = {
    storage,
    from() {
      return {
        insert(row) {
          calls.inserted = row
          return {
            select() {
              return {
                single: async () => insertError
                  ? { data: null, error: insertError }
                  : { data: { id: 'media-1', ...row }, error: null },
              }
            },
          }
        },
      }
    },
  }
  const POST = new Function(
    ...Object.keys(displaySettings), 'encodeDisplayImage',
    'supabaseAdmin', 'verifyAdmin', 'errorResponse', 'fetchAll', 'randomUUID',
    source + ';return POST'
  )(
    ...Object.values(displaySettings), async () => Buffer.from('webp'),
    supabaseAdmin,
    async () => ({ email: 'admin@example.com' }),
    () => Response.json({ error: 'Operation failed safely' }, { status: 500 }),
    async () => ({ data: [], error: null }),
    () => 'abcdef123456'
  )
  const req = {
    formData: async () => ({
      get: key => (key === 'file' ? file : key === 'namespace' ? namespace : null),
    }),
  }
  return { calls, post: () => POST(req) }
}

test('valid JPEG uploads are stored with a generated image extension', async () => {
  const h = harness()
  const response = await h.post()
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.media.id, 'media-1')
  assert.equal(h.calls.inserted.url, mediaUrls.publicMediaUrl(h.calls.upload[0].filePath))
  assert.equal(body.media.url, h.calls.inserted.url)
  assert.equal(h.calls.upload.length, 1 + displaySettings.DISPLAY_IMAGE_WIDTHS.length)
  assert.match(h.calls.upload[0].filePath, /^product\/\d+-abcdef123456-webpv1\.jpg$/)
  assert.deepEqual(h.calls.upload.slice(1).map(call => call.filePath), displaySettings.DISPLAY_IMAGE_WIDTHS.map(width =>
    displaySettings.displayVariant(displaySettings.uploadDisplayImageBase(h.calls.upload[0].filePath), width)
  ))
  assert.ok(h.calls.upload.slice(1).every(call => call.options.contentType === 'image/webp'))
  assert.equal(h.calls.upload[0].options.contentType, 'image/jpeg')
  assert.equal(h.calls.inserted.namespace, 'product')
  assert.equal(h.calls.inserted.size_bytes, jpeg.length)
})

test('valid PNG content is accepted even when the declared type is omitted', async () => {
  const h = harness({ file: fakeFile({ bytes: png, type: '', name: 'image.bin' }) })
  const response = await h.post()
  assert.equal(response.status, 200)
  assert.equal(h.calls.upload[0].options.contentType, 'image/png')
  assert.match(h.calls.upload[0].filePath, /\.png$/)
})

test('non-image types and mismatched signatures are rejected', async () => {
  for (const file of [
    fakeFile({ bytes: jpeg, type: 'text/plain' }),
    fakeFile({ bytes: jpeg, type: 'image/png' }),
    fakeFile({ bytes: text, type: 'image/jpeg' }),
  ]) {
    const h = harness({ file })
    const response = await h.post()
    assert.equal(response.status, 400)
    assert.equal(h.calls.upload.length, 0)
  }
})

test('invalid namespaces and oversized files are rejected before storage', async () => {
  const badNamespace = harness({ namespace: '../outside' })
  assert.equal((await badNamespace.post()).status, 400)
  assert.equal(badNamespace.calls.upload.length, 0)

  const oversized = harness({ file: fakeFile({ size: 4 * 1024 * 1024 + 1 }) })
  assert.equal((await oversized.post()).status, 413)
  assert.equal(oversized.calls.upload.length, 0)
})

test('a failed database insert removes the just-uploaded storage file', async () => {
  const h = harness({ insertError: { message: 'db down' } })
  const response = await h.post()
  assert.equal(response.status, 500)
  assert.equal(h.calls.upload.length, 1 + displaySettings.DISPLAY_IMAGE_WIDTHS.length)
  assert.equal(h.calls.remove.length, 1)
  assert.deepEqual(h.calls.remove[0], h.calls.upload.map(call => call.filePath))
})

test('a failed WebP upload cleans up the original and earlier variants', async () => {
  const h = harness({ failUploadAt: 3 })
  const response = await h.post()
  assert.equal(response.status, 500)
  assert.equal(h.calls.inserted, null)
  assert.deepEqual(h.calls.remove[0], h.calls.upload.slice(0, 2).map(call => call.filePath))
})

test('production uploads use the public HTTPS site, never the private VPS endpoint', () => {
  const origin = mediaUrls.mediaOrigin('http://127.0.0.1:8100','https://onesilkribbon.com/')
  assert.equal(origin, 'https://onesilkribbon.com')
  assert.equal(mediaUrls.mediaOrigin('http://localhost:8100','https://staging.example.com'), 'https://staging.example.com')
})

test('old SKU, gallery, option and article image URLs resolve without modifying unrelated fields', () => {
  const path = 'product/1797229540157-7d23cfcdc5a9-webpv1.jpg'
  const old = 'http://127.0.0.1:8100' + mediaUrls.MEDIA_PATH + path
  const fixed = mediaUrls.publicMediaUrl(path)
  const row = {images:[old,'/other.jpg'],attribute_config:[{options:['Red',{value:'Rose',image:old}]}]}
  const updated = mediaUrls.normalizeProductMedia(row)
  assert.deepEqual(updated.images,[fixed,'/other.jpg'])
  assert.deepEqual(updated.attribute_config[0].options,['Red',{value:'Rose',image:fixed}])
  assert.equal(row.images[0],old)
  assert.equal(mediaUrls.normalizeMediaUrl(old+'?v=2'),fixed+'?v=2')
  for (const other of ['https://other.example/image.jpg','http://127.0.0.1:8100/storage/v1/object/sign/media/a','http://127.0.0.1:8100/other','/images/main.png',null]) {
    assert.equal(mediaUrls.normalizeMediaUrl(other),other)
  }
  assert.ok(mediaUrls.mediaReferences(old).includes(fixed))
  assert.ok(mediaUrls.mediaReferences(fixed).includes(old))
})

test('deletion is blocked when a legacy media record has a public SKU reference', async () => {
  const path = 'product/1797229540157-7d23cfcdc5a9-webpv1.jpg'
  const url = 'http://127.0.0.1:8100' + mediaUrls.MEDIA_PATH + path
  const db = {
    from:()=>({select(){return this},eq(){return this},maybeSingle:async()=>({data:{path,url}})}),
    rpc:async (_,args)=>({data:args.p_url===mediaUrls.publicMediaUrl(path)?['SKU']:[]}),
  }
  const remove = new Function('supabaseAdmin','verifyAdmin','mediaReferences','errorResponse',source+';return DELETE')(
    db,async()=>true,mediaUrls.mediaReferences,e=>{throw e})
  const response = await remove({json:async()=>({id:'media-1'})})
  assert.equal(response.status,409)
  assert.deepEqual((await response.json()).usedBy,['SKU'])
})
