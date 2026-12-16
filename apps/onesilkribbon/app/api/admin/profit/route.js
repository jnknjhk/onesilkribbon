import { randomUUID } from 'node:crypto'
import { supabaseAdmin as db } from '@osr/core/lib/supabase'
import { verifyAdmin } from '@/admin/auth'
import { fetchAll, readSettings, isMissingRpc } from '@/admin/api/_helpers'
import { recordAdminAction } from '@/admin/lib/audit'
import { initialProfit, profitError, validCost } from '@/admin/lib/profit'
import { shippingSettingsFromApi } from '@/lib/pricing'
import { marketDocument, marketKey } from '@/lib/markets'

const key = 'admin_profit_v1'
const conflict = () => Response.json({ error: '其他窗口已保存成本，请刷新后重新核对' }, { status: 409 })
const moneyPattern = /^\d{1,5}(?:\.\d{1,2})?$/
const marketSettingsKey = typeof marketKey === 'string' ? marketKey : 'store_markets_v1'

// Resolve per-market delivery rules from store_markets_v1. Falls back to the
// local safe subset only when imports are stripped by isolated route tests.
function readMarketRules(settings = {}) {
  if (typeof marketDocument === 'function') {
    try {
      const model = marketDocument(settings)?.model
      return model?.rules && typeof model.rules === 'object' && !Array.isArray(model.rules) ? model.rules : {}
    } catch { return {} }
  }
  try {
    const raw = settings?.[marketSettingsKey]
    if (raw == null) return {}
    const doc = typeof raw === 'string' ? JSON.parse(raw) : raw
    const rules = doc?.model?.rules
    if (!rules || typeof rules !== 'object' || Array.isArray(rules)) return {}
    const output = {}
    for (const [code, rule] of Object.entries(rules)) {
      if (!/^[A-Z]{2}$/.test(code) || code === 'GB' || !rule || typeof rule !== 'object' || Array.isArray(rule)) continue
      if (!['inherit', 'custom', 'closed'].includes(rule.mode)) continue
      if (rule.mode === 'custom' &&
          !(moneyPattern.test(String(rule.shipping ?? '')) && moneyPattern.test(String(rule.threshold ?? '')) && typeof rule.free === 'boolean')) continue
      output[code] = rule
    }
    return output
  } catch { return {} }
}

function resolveMarketShipping(country, baseShipping, rules = {}) {
  if (!country) return { mode: 'inherit', closed: false, shipping: baseShipping }
  const code = String(country).trim().toUpperCase()
  if (!/^[A-Z]{2}$/.test(code)) return null
  const rule = rules && Object.hasOwn(rules, code) ? rules[code] : null
  if (rule?.mode === 'closed') return { code, mode: 'closed', closed: true, blocked: true, shipping: null }
  if (rule?.mode === 'custom' &&
      moneyPattern.test(String(rule.shipping ?? '')) && moneyPattern.test(String(rule.threshold ?? '')) &&
      typeof rule.free === 'boolean') {
    return {
      code, mode: 'custom', closed: false,
      shipping: shippingSettingsFromApi({
        shipping_rate: rule.shipping,
        free_shipping_threshold: rule.threshold,
        free_shipping_enabled: rule.free,
      }),
    }
  }
  return { code, mode: 'inherit', closed: false, shipping: baseShipping }
}

export async function GET(req) {
  if (!await verifyAdmin()) return Response.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const searchParams = req.nextUrl?.searchParams
    const orderId = searchParams?.get('order')
    if (orderId && !uuid.test(orderId)) return Response.json({ error: '无效订单' }, { status: 400 })
    const rawCountry = searchParams?.get('country')
    const country = rawCountry == null ? '' : rawCountry.trim().toUpperCase()
    if (country && !/^[A-Z]{2}$/.test(country)) return Response.json({ error: '无效的配送地区' }, { status: 400 })
    const stored = await db.rpc('admin_profit_model')
    const migrated = !stored.error
    if (!migrated && !isMissingRpc(stored.error)) throw stored.error
    const modelOnly = !!orderId || searchParams?.get('view') === 'model'
    const [settings, skus, captured] = await Promise.all([
      readSettings(db, [...(migrated ? [] : [key]), 'shipping_rate', 'free_shipping_threshold', 'free_shipping_enabled', marketSettingsKey]),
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
    const baseShipping = shippingSettingsFromApi(settings)
    const rules = readMarketRules(settings)
    const market = resolveMarketShipping(country, baseShipping, rules)
    return Response.json({
      migrated, captured: captured?.data || null, revision, model, skus: skus.data,
      shipping: market.shipping,
      baseShipping,
      markets: { rules },
      ...(country ? { country: market.code, market, blocked: Boolean(market.blocked) } : {}),
    }, { headers: { 'Cache-Control': 'private, no-store' } })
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
