// /api/admin/site-images —— 网站各处图片位置（首页轮播、系列封面……）
//   GET              全部 { key, url }
//   POST {key,url}   把某个位置指向媒体库里的一张图（只存引用，上传在 /api/admin/media 完成）
//   DELETE {key}     清空某个位置（只清引用，不删媒体库里的文件）
import { supabaseAdmin as supabase } from '@osr/core/lib/supabase'
import { verifyAdmin } from '../auth'
import { errorResponse } from '@osr/core/lib/api-error'
import { revalidateSiteImages } from '../lib/revalidate'
import { recordAdminAction } from '../lib/audit'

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
  try {
    const { key, url } = await req.json()
    if (!key || !url) return Response.json({ error: '缺少 key 或图片地址' }, { status: 400 })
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
  try {
    const { key } = await req.json()
    if (!key) return Response.json({ error: '缺少 key' }, { status: 400 })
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
