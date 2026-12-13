import { randomUUID } from 'node:crypto'
import { supabaseAdmin as db } from '@osr/core/lib/supabase'
import { verifyAdmin } from '@/admin/auth'
import { fetchAll, readSettings } from '@/admin/api/_helpers'
import { recordAdminAction } from '@/admin/lib/audit'
import { initialProfit, profitError } from '@/admin/lib/profit'
import { shippingSettingsFromApi } from '@/lib/pricing'

const key = 'admin_profit_v1'
const conflict = () => Response.json({ error: '其他窗口已保存成本，请刷新后重新核对' }, { status: 409 })

export async function GET(req) {
  if (!await verifyAdmin()) return Response.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const modelOnly = req.nextUrl.searchParams.get('view') === 'model'
    const [settings, skus] = await Promise.all([
      readSettings(db, [key, 'shipping_rate', 'free_shipping_threshold', 'free_shipping_enabled']),
      modelOnly ? { data: [] } : fetchAll(() => db.from('product_skus')
        .select('id, sku_code, colour, attributes, width_mm, length_m, price_gbp, products!inner(name, collection)')
        .eq('is_active', true).eq('products.is_active', true).order('sku_code').order('id')),
    ])
    if (skus.error) throw skus.error
    const { revision, model } = settings[key] == null
      ? { revision: null, model: initialProfit } : JSON.parse(settings[key])
    if (profitError(model)) throw new Error('Invalid model')
    return Response.json({ revision, model, skus: skus.data, shipping: shippingSettingsFromApi(settings) },
      { headers: { 'Cache-Control': 'private, no-store' } })
  } catch {
    return Response.json({ error: '加载成本或商品失败，请刷新重试' }, { status: 500 })
  }
}

export async function POST(req) {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })
  const { revision, model } = await req.json().catch(() => null) ?? {}
  const error = profitError(model)
  if (error || (revision !== null && (typeof revision !== 'string' || !/^[0-9a-f-]{36}$/.test(revision)))) {
    return Response.json({ error: error || '无效版本' }, { status: 400 })
  }
  const next = randomUUID()
  const value = JSON.stringify({ revision: next, model })
  // settings.value 为文本。仅匹配固定长度的版本前缀，避免同时编辑时覆盖他人已保存的成本。
  const result = revision === null
    ? await db.from('settings').insert({ key, value })
    : await db.from('settings').update({ value }).eq('key', key)
      .like('value', '{"revision":"' + revision + '"%').select('key')
  if (result.error?.code === '23505') return conflict()
  if (result.error) return Response.json({ error: '保存成本失败，请重试' }, { status: 500 })
  if (revision && !result.data?.length) return conflict()
  await recordAdminAction(admin, 'profit.update', { targetType: 'settings', detail: { count: Object.keys(model.costs).length } })
  return Response.json({ revision: next })
}
