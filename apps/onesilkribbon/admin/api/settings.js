// /api/admin/settings
//   GET   全部设置项（只有后台能看；前台读运费走公开的 /api/settings，只返回那三项）
//   POST  { key: value, ... } 写入，没有的键会新建
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { verifyAdmin } from '../auth'
import { errorResponse } from '@osr/core/lib/api-error'
import { readSettings } from './_helpers'
import { revalidateSettings } from '../lib/revalidate'
import { recordAdminAction } from '../lib/audit'

const rules = {
  shipping_rate: /^\d{1,6}(?:\.\d{1,2})?$/,
  free_shipping_threshold: /^\d{1,6}(?:\.\d{1,2})?$/,
  free_shipping_enabled: /^(true|false)$/,
  low_stock_threshold: /^\d{1,7}$/,
}

export async function GET() {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const settings = await readSettings(supabaseAdmin, Object.keys(rules))
    return Response.json({ settings })
  } catch (err) {
    return errorResponse(err, { tag: 'admin-settings-get' })
  }
}

export async function POST(req) {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const body = await req.json()
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.entries(body).some(([key, value]) => !Object.hasOwn(rules, key) ||
        typeof value !== 'string' || !rules[key].test(value))) {
      return Response.json({ error: '请核对设置。金额最多两位小数，库存提醒须为非负整数。' }, { status: 400 })
    }
    const rows = Object.entries(body || {}).map(([key, value]) => ({ key, value: String(value) }))
    if (rows.length === 0) return Response.json({ error: '没有要保存的设置' }, { status: 400 })
    // 以前逐条写、错误不检查，后台照样显示"已保存"。现在一次写完，失败就报错
    const { error } = await supabaseAdmin.from('settings').upsert(rows, { onConflict: 'key' })
    if (error) return errorResponse(error, { tag: 'admin-settings-post', message: '保存失败，请重试' })
    await recordAdminAction(admin, 'settings.update', {
      targetType: 'settings', detail: { keys: rows.map(row => row.key) },
    })
    try { revalidateSettings() } catch {}
    return Response.json({ ok: true })
  } catch (err) {
    return errorResponse(err, { tag: 'admin-settings-post' })
  }
}
