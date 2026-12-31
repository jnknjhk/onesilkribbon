import { randomUUID } from 'node:crypto'
import { supabaseAdmin as db } from '@osr/core/lib/supabase'
import { verifyAdmin } from '@/admin/auth'
import { recordAdminAction } from '@/admin/lib/audit'
import { revalidateSettings } from '@/admin/lib/revalidate'
import { markets } from '@/lib/market-server'
import { marketKey, validMarkets } from '@/lib/markets'

export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'

export async function GET() {
  if (!await verifyAdmin()) return Response.json({ error: 'Unauthorized' }, { status: 401 })
  try { return Response.json(await markets(), { headers: { 'Cache-Control': 'private, no-store' } }) }
  catch { return Response.json({ error: '市场配置加载失败' }, { status: 503 }) }
}

export async function POST(req) {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })
  const { model, revision } = await req.json().catch(() => null) ?? {}
  if (!validMarkets(model) || !(revision === null || (typeof revision === 'string' && /^[a-f0-9-]{36}$/.test(revision)))) {
    return Response.json({ error: '请核对目的地、金额和汇率' }, { status: 400 })
  }
  const next = randomUUID()
  const value = JSON.stringify({ revision: next, model })
  const result = revision === null
    ? await db.from('settings').insert({ key: marketKey, value })
    : await db.from('settings').update({ value }).eq('key', marketKey)
      .like('value', '{"revision":"' + revision + '"%').select('key')
  if (result.error?.code === '23505' || (!result.error && revision && !result.data?.length)) {
    return Response.json({ error: '其他窗口已修改市场设置，请刷新核对' }, { status: 409 })
  }
  if (result.error) return Response.json({ error: '市场保存失败' }, { status: 500 })
  await recordAdminAction(admin, 'markets.update', { targetType: 'settings', detail: {
    destinations: Object.keys(model.rules), manualRates: Object.keys(model.manual),
  } })
  try { revalidateSettings() } catch {}
  return Response.json({ revision: next })
}
