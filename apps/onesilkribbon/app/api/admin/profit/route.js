import { randomUUID } from 'node:crypto'
import { supabaseAdmin as db } from '@osr/core/lib/supabase'
import { verifyAdmin } from '@/admin/auth'
import { fetchAll, readSettings, isMissingRpc } from '@/admin/api/_helpers'
import { recordAdminAction } from '@/admin/lib/audit'
import { initialProfit, profitError, validCost } from '@/admin/lib/profit'
import { shippingSettingsFromApi } from '@/lib/pricing'

const key = 'admin_profit_v1'
const conflict = () => Response.json({ error: '其他窗口已保存成本，请刷新后重新核对' }, { status: 409 })

export async function GET(req) {
  if (!await verifyAdmin()) return Response.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const orderId = req.nextUrl.searchParams.get('order')
    if (orderId && !uuid.test(orderId)) return Response.json({ error: '无效订单' }, { status: 400 })
    const stored = await db.rpc('admin_profit_model')
    const migrated = !stored.error
    if (!migrated && !isMissingRpc(stored.error)) throw stored.error
    const modelOnly = !!orderId || req.nextUrl.searchParams.get('view') === 'model'
    const [settings, skus, captured] = await Promise.all([
      readSettings(db, [...(migrated ? [] : [key]), 'shipping_rate', 'free_shipping_threshold', 'free_shipping_enabled']),
      modelOnly ? { data: [] } : fetchAll(() => db.from('product_skus')
        .select('id, product_id, sku_code, stock_qty, colour, attributes, width_mm, length_m, price_gbp, products!inner(name, collection)')
        .eq('is_active', true).eq('products.is_active', true).order('sku_code').order('id')),
      orderId && migrated ? db.from('admin_order_costs').select('*').eq('order_id', orderId).maybeSingle() : null,
    ])
    if (captured?.error) throw captured.error
    if (skus.error) throw skus.error
    const source = migrated ? stored.data : settings[key] == null ? null : JSON.parse(settings[key])
    const { revision, model } = source ?? { revision: null, model: initialProfit }
    if (profitError(model)) throw new Error('Invalid model')
    return Response.json({ migrated, captured: captured?.data || null, revision, model, skus: skus.data, shipping: shippingSettingsFromApi(settings) },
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

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i

export async function PATCH(req) {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })
  const { orderId, revision, freight, fee } = await req.json().catch(() => null) ?? {}
  if (![orderId, revision].every(v => typeof v === 'string' && uuid.test(v)) ||
      ![freight, fee].every(v => v === '' || validCost(v))) {
    return Response.json({ error: '请填写非负金额，最多两位小数，或留空使用原估算' }, { status: 400 })
  }
  const { data, error } = await db.from('admin_order_costs')
    .update({ actual_shipping: freight || null, actual_fee: fee || null, revision: randomUUID() })
    .eq('order_id', orderId).eq('revision', revision).select('*').maybeSingle()
  if (error) return Response.json({ error: '保存订单费用失败' }, { status: 500 })
  if (!data) return Response.json({ error: '记录已更新，请重新加载后核对费用' }, { status: 409 })
  await recordAdminAction(admin, 'profit.actual', { targetType: 'order', targetId: orderId })
  return Response.json({ captured: data })
}
