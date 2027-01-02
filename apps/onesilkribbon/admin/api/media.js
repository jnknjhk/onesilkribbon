// /api/admin/media —— 媒体库
//   GET ?search=&page=   分页浏览（选图弹窗和"内容 → 媒体库"共用）
//   POST formData        上传一张图并登记
//   DELETE { id }        彻底删除文件。正在被商品 / SKU / 网站图片 / 文章使用的图不让删，
//                        以前删了之后那些地方会直接显示成裂图
import { randomUUID } from 'node:crypto'
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { verifyAdmin } from '../auth'
import { errorResponse } from '@osr/core/lib/api-error'
import { fetchAll, isMissingRpc, escapeLike } from './_helpers'
import { recordAdminAction } from '../lib/audit'
import { publicMediaUrl, normalizeMediaUrl, mediaReferences } from '../../lib/media-url.mjs'
import { encodeDisplayImage, validateGifImage } from '../../lib/encode-display-image.mjs'
import {
  DISPLAY_IMAGE_CACHE, DISPLAY_IMAGE_WIDTHS, DISPLAY_UPLOAD_SUFFIX,
  displayVariant, hasUploadDisplayImages, uploadDisplayImageBase,
} from '../../lib/display-image-settings.mjs'

const PAGE_SIZE = 60
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024
const NAMESPACES = new Set(['product', 'journal', 'site', 'general'])
const IMAGE_TYPES = new Map([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
  ['image/avif', 'avif'],
  ['image/gif', 'gif'],
])

function normalizeMimeType(value) {
  const mime = String(value || '').toLowerCase().split(';')[0].trim()
  return mime === 'image/jpg' ? 'image/jpeg' : mime
}

// 只看文件声明不够：把任意文件改名成 .jpg 也能绕过。这里检查常见图片的魔数。
function detectImageMime(buffer) {
  if (!buffer || buffer.length < 12) return null
  if (buffer[0] === 0xFF && buffer[1] === 0xD8 && buffer[2] === 0xFF) return 'image/jpeg'
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]))) return 'image/png'
  if (['GIF87a', 'GIF89a'].includes(buffer.subarray(0, 6).toString('ascii'))) return 'image/gif'
  if (buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp'
  if (buffer.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brands = buffer.subarray(8, Math.min(buffer.length, 32)).toString('ascii')
    if (brands.includes('avif') || brands.includes('avis')) return 'image/avif'
  }
  return null
}

function safeFilename(name) {
  return String(name || 'upload')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .slice(0, 200) || 'upload'
}

const MEDIA_OBJECT_PATH_RE = /\/storage\/v1\/object\/public\/media\/([^?#"'\\\s]+)/g

function extractMediaObjectPath(row) {
  if (typeof row?.url === 'string') {
    const match = row.url.match(/\/storage\/v1\/object\/public\/media\/([^?#"'\\\s]+)/)
    if (match?.[1]) return match[1]
  }
  return typeof row?.path === 'string' && row.path ? row.path : ''
}

// 批量构建一次「媒体对象路径 -> 引用位置列表」索引，供列表页展示使用状态和筛选未使用图片，
// 避免对单页 60 张图发 60 次数据库查询。
async function buildUsageIndex() {
  const index = new Map()
  const add = (objectPath, label) => {
    if (!objectPath) return
    if (!index.has(objectPath)) index.set(objectPath, new Set())
    index.get(objectPath).add(label)
  }
  const tables = [
    { table: 'products',        cols: 'id, name, images, attribute_config, specifications', label: r => `商品「${r.name}」` },
    { table: 'product_skus',    cols: 'id, product_id, images',                             label: () => '商品 SKU' },
    { table: 'site_images',     cols: 'key, url',                                           label: r => `网站图片 ${r.key}` },
    { table: 'journal_posts',   cols: 'id, title, cover_image, sections',                   label: r => `文章「${r.title}」` },
    { table: 'product_reviews', cols: 'id, photos',                                         label: () => '商品评价', optional: true },
  ]
  const results = await Promise.all(tables.map(async u => {
    const { data, error } = await fetchAll(() => supabaseAdmin.from(u.table).select(u.cols).order(u.cols.split(',')[0].trim()))
    if (error) {
      if (u.optional && (error.code === 'PGRST205' || error.code === '42P01')) return { u, rows: [] }
      throw error
    }
    return { u, rows: data || [] }
  }))
  for (const { u, rows } of results) {
    for (const row of rows) {
      const text = JSON.stringify(row)
      MEDIA_OBJECT_PATH_RE.lastIndex = 0
      let match
      while ((match = MEDIA_OBJECT_PATH_RE.exec(text)) !== null) {
        add(match[1], u.label(row))
      }
    }
  }
  return index
}

export async function GET(req) {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const { searchParams } = new URL(req.url)
    const search = (searchParams.get('search') || '').trim()
    const namespace = (searchParams.get('namespace') || '').trim()
    const usageFilter = (searchParams.get('usage') || '').trim()
    const includeUsage = searchParams.get('includeUsage') === '1' || usageFilter === 'used' || usageFilter === 'unused'
    const page = Math.max(1, parseInt(searchParams.get('page'), 10) || 1)
    const from = (page - 1) * PAGE_SIZE

    const applyFilters = query => {
      let next = query.order('created_at', { ascending: false }).order('id')
      if (search) next = next.ilike('filename', `%${escapeLike(search)}%`)
      if (namespace && NAMESPACES.has(namespace)) next = next.eq('namespace', namespace)
      return next
    }

    if (usageFilter === 'used' || usageFilter === 'unused') {
      const [{ data, error }, usageIndex] = await Promise.all([
        fetchAll(() => applyFilters(supabaseAdmin.from('media').select('*'))),
        buildUsageIndex(),
      ])
      if (error) return errorResponse(error, { tag: 'admin-media-get' })
      const enriched = (data || []).map(row => {
        const objectPath = extractMediaObjectPath(row)
        const usedBy = objectPath && usageIndex.has(objectPath) ? [...usageIndex.get(objectPath)].sort() : []
        return { ...row, url: normalizeMediaUrl(row.url), usedBy }
      })
      const filtered = enriched.filter(row => (usageFilter === 'used' ? row.usedBy.length > 0 : row.usedBy.length === 0))
      const total = filtered.length
      const media = filtered.slice(from, from + PAGE_SIZE)
      return Response.json({ media, total, page, totalPages: Math.max(1, Math.ceil(total / PAGE_SIZE)) })
    }

    const query = applyFilters(supabaseAdmin.from('media').select('*', { count: 'exact' }))
    const [{ data, error, count }, usageIndex] = await Promise.all([
      query.range(from, from + PAGE_SIZE - 1),
      includeUsage ? buildUsageIndex() : Promise.resolve(null),
    ])
    if (error) return errorResponse(error, { tag: 'admin-media-get' })
    const media = (data || []).map(row => {
      const normalized = { ...row, url: normalizeMediaUrl(row.url) }
      if (usageIndex) {
        const objectPath = extractMediaObjectPath(row)
        normalized.usedBy = objectPath && usageIndex.has(objectPath) ? [...usageIndex.get(objectPath)].sort() : []
      }
      return normalized
    })
    return Response.json({ media, total: count || 0, page, totalPages: Math.max(1, Math.ceil((count || 0) / PAGE_SIZE)) })
  } catch (err) {
    return errorResponse(err, { tag: 'admin-media-get' })
  }
}

export async function POST(req) {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const contentLength = Number(req?.headers?.get?.('content-length'))
    if (Number.isFinite(contentLength) && contentLength > MAX_UPLOAD_BYTES + 256 * 1024) {
      return Response.json({ error: '图片太大，请压缩后重试（最大 4MB）' }, { status: 413 })
    }
    const formData = await req.formData()
    const file = formData.get('file')
    const namespace = String(formData.get('namespace') || 'general')
    if (!file || typeof file === 'string' || typeof file.arrayBuffer !== 'function') {
      return Response.json({ error: '没有收到图片文件' }, { status: 400 })
    }
    if (!NAMESPACES.has(namespace)) {
      return Response.json({ error: '无效的图片分类' }, { status: 400 })
    }
    if (!Number.isFinite(file.size) || file.size <= 0) {
      return Response.json({ error: '图片文件为空' }, { status: 400 })
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      return Response.json({ error: '图片太大，请压缩后重试（最大 4MB）' }, { status: 413 })
    }

    const declared = normalizeMimeType(file.type)
    if (declared && !IMAGE_TYPES.has(declared)) {
      return Response.json({ error: '只支持 JPG、PNG、WebP、AVIF 或 GIF 图片' }, { status: 400 })
    }

    const buffer = Buffer.from(await file.arrayBuffer())
    if (buffer.length > MAX_UPLOAD_BYTES) {
      return Response.json({ error: '图片太大，请压缩后重试（最大 4MB）' }, { status: 413 })
    }
    const detected = detectImageMime(buffer)
    if (!detected) {
      return Response.json({ error: '文件内容不是可识别的图片' }, { status: 400 })
    }
    if (declared && declared !== detected) {
      return Response.json({ error: '图片类型与文件内容不一致' }, { status: 400 })
    }

    const ext = IMAGE_TYPES.get(detected)
    const filename = safeFilename(file.name)
    const hasVariants = detected !== 'image/gif'
    const suffix = hasVariants ? DISPLAY_UPLOAD_SUFFIX : ''
    const path = `${namespace}/${Date.now()}-${randomUUID().replace(/-/g, '').slice(0, 12)}${suffix}.${ext}`
    const url = publicMediaUrl(path)
    const variants = []
    if (hasVariants) {
      try {
        for (const width of DISPLAY_IMAGE_WIDTHS) {
          variants.push({
            path: displayVariant(uploadDisplayImageBase(path), width),
            buffer: await encodeDisplayImage(buffer, width),
          })
        }
      } catch {
        return Response.json({ error: '图片无法解码或尺寸过大，请重新导出后上传' }, { status: 400 })
      }
    } else if (typeof validateGifImage === 'function') {
      try {
        await validateGifImage(buffer)
      } catch {
        return Response.json({ error: '图片无法解码或尺寸过大，请重新导出后上传' }, { status: 400 })
      }
    }

    const bucket = supabaseAdmin.storage.from('media')
    const { error: uploadError } = await bucket.upload(path, buffer, { contentType: detected, upsert: false })
    if (uploadError) return errorResponse(uploadError, { tag: 'admin-media-upload' })

    const uploaded = [path]
    for (const variant of variants) {
      const { error } = await bucket.upload(variant.path, variant.buffer, {
        contentType: 'image/webp', cacheControl: DISPLAY_IMAGE_CACHE, upsert: false,
      })
      if (error) {
        await bucket.remove(uploaded)
        return errorResponse(error, { tag: 'admin-media-variant-upload' })
      }
      uploaded.push(variant.path)
    }

    const { data: record, error: insertError } = await supabaseAdmin.from('media')
      .insert({ url, path, filename, size_bytes: buffer.length, namespace })
      .select().single()
    if (insertError) {
      // 数据库登记失败时把刚上传的文件删掉，避免留下无法管理的孤儿文件。
      await bucket.remove(uploaded)
      return errorResponse(insertError, { tag: 'admin-media-insert' })
    }
    return Response.json({ media: record })
  } catch (err) {
    return errorResponse(err, { tag: 'admin-media-post' })
  }
}

// 哪些地方在用这张图。整行转成文字查找 url，不依赖列是 text[] 还是 jsonb
const USAGE = [
  { table: 'products',        cols: 'id, name, images, attribute_config', label: r => `商品「${r.name}」` },
  { table: 'product_skus',    cols: 'id, product_id, images',             label: () => '商品 SKU' },
  { table: 'site_images',     cols: 'key, url',                           label: r => `网站图片 ${r.key}` },
  { table: 'journal_posts',   cols: 'id, title, cover_image, sections',   label: r => `文章「${r.title}」` },
  { table: 'product_reviews', cols: 'id, photos',                         label: () => '商品评价', optional: true },
]

// 优先让数据库做包含查询，避免把商品、SKU、文章整表拉到 Node 再逐行匹配。
async function findUsage(url) {
  const { data, error } = await supabaseAdmin.rpc('admin_media_usage', { p_url: url })
  if (!error) return Array.isArray(data) ? data : []
  if (!isMissingRpc(error)) throw error
  return legacyFindUsage(url)
}

async function legacyFindUsage(url) {
  const used = []
  for (const u of USAGE) {
    const { data, error } = await fetchAll(() => supabaseAdmin.from(u.table).select(u.cols).order(u.cols.split(',')[0].trim()))
    if (error) {
      if (u.optional && (error.code === 'PGRST205' || error.code === '42P01')) continue
      throw error
    }
    for (const row of data) if (JSON.stringify(row).includes(url)) used.push(u.label(row))
  }
  return [...new Set(used)]
}

export async function DELETE(req) {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const body = await req.json().catch(() => null)
    const id = body?.id
    if (!id || typeof id !== 'string' || !id.trim()) {
      return Response.json({ error: 'Missing id' }, { status: 400 })
    }

    let record = null
    // Atomic path: the database locks the media row/reference path, re-checks
    // usages and deletes the row in one transaction before storage is touched.
    if (typeof supabaseAdmin?.rpc === 'function') {
      const { data, error } = await supabaseAdmin.rpc('admin_delete_media', { p_id: id })
      if (error) {
        if (!isMissingRpc(error)) return errorResponse(error, { tag: 'admin-media-delete' })
      } else if (data && typeof data === 'object' && !Array.isArray(data) && typeof data.ok === 'boolean') {
        if (data.notFound) return Response.json({ error: '这张图已经不在媒体库里了' }, { status: 404 })
        const usedBy = Array.isArray(data.usedBy) ? data.usedBy : []
        if (usedBy.length) {
          return Response.json({
            error: `这张图正在被使用：${usedBy.slice(0, 5).join('、')}${usedBy.length > 5 ? ` 等 ${usedBy.length} 处` : ''}。请先在那里换掉或移除，再来删除。`,
            usedBy,
          }, { status: 409 })
        }
        if (data.ok) record = { path: data.path, url: data.url }
      }
    }

    if (!record) {
      // Fallback for databases before 2026-12-17-admin-media-atomic-delete.sql.
      const { data } = await supabaseAdmin.from('media').select('path, url').eq('id', id).maybeSingle()
      if (!data) return Response.json({ error: '这张图已经不在媒体库里了' }, { status: 404 })
      record = data
      // The media record and its references may have been saved on different releases.
      const usages = await Promise.all(mediaReferences(record.url).map(findUsage))
      const usedBy = [...new Set(usages.flat())]
      if (usedBy.length) {
        return Response.json({
          error: `这张图正在被使用：${usedBy.slice(0, 5).join('、')}${usedBy.length > 5 ? ` 等 ${usedBy.length} 处` : ''}。请先在那里换掉或移除，再来删除。`,
          usedBy,
        }, { status: 409 })
      }
      const { error } = await supabaseAdmin.from('media').delete().eq('id', id)
      if (error) return errorResponse(error, { tag: 'admin-media-delete' })
    }

    const paths = [record.path]
    if (hasUploadDisplayImages(record.path)) {
      paths.push(...DISPLAY_IMAGE_WIDTHS.map(width => displayVariant(uploadDisplayImageBase(record.path), width)))
    }
    const { error: storageError } = await supabaseAdmin.storage.from('media').remove(paths)
    if (storageError) {
      // The database row is already gone; keep the deletion durable and log the
      // orphaned file for retry instead of resurrecting a broken record.
      console.error('[admin-media-delete] storage cleanup failed:', storageError?.message || storageError)
    }
    await recordAdminAction(admin, 'media.delete', { targetType: 'media', targetId: id })
    return Response.json({ success: true })
  } catch (err) {
    return errorResponse(err, { tag: 'admin-media-delete' })
  }
}
