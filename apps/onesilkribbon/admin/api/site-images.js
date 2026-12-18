// /api/admin/site-images —— 网站各处图片位置（首页主视觉、导航配图、系列封面……）
//   GET                全部 { key, url }（带 ?withFallbacks=1 时返回 { images, fallbacks }）
//   POST {key,url}     把某个位置指向媒体库里的一张图（只存引用，上传在 /api/admin/media 完成）
//   DELETE {key}       清空某个位置（只清引用，不删媒体库里的文件）
import { supabaseAdmin as supabase } from '@osr/core/lib/supabase'
import { verifyAdmin } from '../auth'
import { errorResponse } from '@osr/core/lib/api-error'
import { revalidateSiteImages } from '../lib/revalidate'
import { recordAdminAction } from '../lib/audit'
import { COLLECTION_SLUGS } from '@/lib/collections'
import { normalizeMediaUrl } from '@/lib/media-url.mjs'

const isPlainObject = value => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}
const badRequest = error => Response.json({ error }, { status: 400 })
const isSiteImageKey = value => typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,99}$/.test(value)

function isAllowedImageUrl(value) {
  if (typeof value !== 'string' || !value || value.length > 2000 || /[\s\u0000-\u001F\u007F]/.test(value)) return false
  if (value.startsWith('/storage/') || value.startsWith('/images/')) return !value.startsWith('//') && !value.includes('\\')
  try {
    const url = new URL(value)
    return url.protocol === 'https:'
  } catch {
    return false
  }
}

function firstProductImageUrl(images) {
  if (!Array.isArray(images)) return null
  const found = images.find(item => typeof item === 'string' && item.trim())
  return found ? (typeof normalizeMediaUrl === 'function' ? normalizeMediaUrl(found) : found) : null
}

async function computeFallbacks(rows) {
  const custom = {}
  for (const row of rows) {
    if (row?.key && row?.url) {
      custom[row.key] = typeof normalizeMediaUrl === 'function' ? normalizeMediaUrl(row.url) : row.url
    }
  }

  const slugs = typeof COLLECTION_SLUGS !== 'undefined' && Array.isArray(COLLECTION_SLUGS) ? COLLECTION_SLUGS : []
  const firstByCollection = {}
  await Promise.all(slugs.map(async slug => {
    const { data: products } = await supabase
      .from('products')
      .select('images')
      .eq('collection', slug)
      .eq('is_active', true)
      .order('sort_order', { ascending: true, nullsFirst: false })
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .limit(20)
    for (const product of products || []) {
      const img = firstProductImageUrl(product.images)
      if (img) { firstByCollection[slug] = img; break }
    }
  }))

  const fallbacks = {
    home_hero_desktop: { url: '/images/silk-gallery/hero-silk-collection-desktop.webp', source: '系统默认图' },
    home_hero_tablet: custom.home_hero_desktop
      ? { url: custom.home_hero_desktop, source: '沿用桌面端主图' }
      : { url: '/images/silk-gallery/hero-silk-collection-tablet.webp', source: '系统默认图' },
    home_hero_mobile: custom.home_hero_desktop
      ? { url: custom.home_hero_desktop, source: '沿用桌面端主图' }
      : { url: '/images/silk-gallery/hero-silk-collection-mobile.webp', source: '系统默认图' },
    nav_mega: { url: '/images/silk-gallery/hero-desktop.jpg', source: '系统默认图' },
    home_story: custom['home_col_hand-frayed-silk-ribbons']
      ? { url: custom['home_col_hand-frayed-silk-ribbons'], source: '沿用手工磨边系列图' }
      : firstByCollection['hand-frayed-silk-ribbons']
        ? { url: firstByCollection['hand-frayed-silk-ribbons'], source: '沿用手工磨边商品首图' }
        : { url: '/images/silk-gallery/hero-desktop.jpg', source: '系统默认图' },
    about_hero:    { url: null, source: '默认暖金渐变背景' },
    about_main:    { url: null, source: '默认暖金渐变色块' },
    about_craft:   { url: null, source: '未设置时自动隐藏横幅' },
    about_colour:  { url: null, source: '默认多色渐变色块' },
    about_wedding: { url: null, source: '默认暖金渐变色块' },
    about_gifting: { url: null, source: '默认暖金渐变色块' },
    about_making:  { url: null, source: '默认暖金渐变色块' },
  }

  for (const slug of slugs) {
    const productImg = firstByCollection[slug] || null
    fallbacks[`home_col_${slug}`] = productImg
      ? { url: productImg, source: '自动使用商品首图' }
      : { url: null, source: '暂无商品图，显示默认色块' }
    fallbacks[`hero_${slug}`] = productImg
      ? { url: productImg, source: '自动使用商品首图' }
      : { url: null, source: '暂无商品图，显示默认渐变' }
  }
  return fallbacks
}

export async function GET(req) {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const { data, error } = await supabase.from('site_images').select('*').order('key')
    if (error) throw error
    const rows = (data || []).map(row => ({
      ...row,
      url: row.url && typeof normalizeMediaUrl === 'function' ? normalizeMediaUrl(row.url) : row.url,
    }))
    const withFallbacks = req?.url && new URL(req.url).searchParams.get('withFallbacks') === '1'
    if (withFallbacks) {
      const fallbacks = await computeFallbacks(rows)
      return Response.json({ images: rows, fallbacks })
    }
    return Response.json(rows)
  } catch (err) {
    return errorResponse(err, { tag: 'admin-site-images-get' })
  }
}

export async function POST(req) {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })
  const body = await req.json().catch(() => null)
  if (!isPlainObject(body)) return badRequest('无效的图片设置')
  const { key, url } = body
  if (!isSiteImageKey(key)) return badRequest('无效的图片位置')
  if (!isAllowedImageUrl(url)) return badRequest('缺少有效的图片地址')
  try {
    const { error } = await supabase.from('site_images')
      .upsert({ key, url, updated_at: new Date().toISOString() }, { onConflict: 'key' })
    if (error) throw error
    if (typeof recordAdminAction === 'function') {
      await recordAdminAction(admin, 'site-image.set', { targetType: 'site_image', targetId: key, detail: { key } })
    }
    try { revalidateSiteImages() } catch {}
    return Response.json({ url })
  } catch (err) {
    return errorResponse(err, { tag: 'admin-site-images-post' })
  }
}

export async function DELETE(req) {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })
  const body = await req.json().catch(() => null)
  if (!isPlainObject(body)) return badRequest('无效的图片设置')
  const { key } = body
  if (!isSiteImageKey(key)) return badRequest('无效的图片位置')
  try {
    const { error } = await supabase.from('site_images')
      .update({ url: null, updated_at: new Date().toISOString() }).eq('key', key)
    if (error) throw error
    if (typeof recordAdminAction === 'function') {
      await recordAdminAction(admin, 'site-image.clear', { targetType: 'site_image', targetId: key, detail: { key } })
    }
    try { revalidateSiteImages() } catch {}
    return Response.json({ ok: true })
  } catch (err) {
    return errorResponse(err, { tag: 'admin-site-images-delete' })
  }
}
