// /api/admin/site-images —— 网站各处图片位置（首页轮播、系列封面……）
//   GET              全部 { key, url }
//   POST {key,url}   把某个位置指向媒体库里的一张图（只存引用，上传在 /api/admin/media 完成）
//   DELETE {key}     清空某个位置（只清引用，不删媒体库里的文件）
import { supabaseAdmin as supabase } from '@osr/core/lib/supabase'
import { verifyAdmin } from '../auth'
import { errorResponse } from '@osr/core/lib/api-error'
import { revalidateSiteImages } from '../lib/revalidate'
import { recordAdminAction } from '../lib/audit'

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

export async function GET() {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const { data, error } = await supabase.from('site_images').select('*').order('key')
    if (error) throw error
    return Response.json(data || [])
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
