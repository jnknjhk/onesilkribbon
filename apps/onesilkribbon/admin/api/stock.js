import { recordAdminAction } from '../lib/audit'
// PATCH /api/admin/stock —— 库存视图里直接改数字用
// body: { updates: [{ id, stock_qty, expected }] }
//
// 只改 product_skus.stock_qty 这一个字段，不走"保存整个商品"那条路（那条路会删除
// 提交列表里没有的 SKU，拿来改库存太危险）。
// expected 是页面加载时看到的库存：数据库里的值已经变了（比如刚有订单扣了库存），
// 这一行就不改，返回最新值让页面提示，避免把别人刚扣掉的库存覆盖回去。
//
// 整批在一个数据库事务里提交（admin_apply_stock_updates）：不会出现前面几行已写、
// 后面超时中断的半批状态；重试时若目标值已经写入，会按成功返回。
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { verifyAdmin } from '../auth'
import { errorResponse } from '@osr/core/lib/api-error'
import { parseStockQuantity } from '../lib/stock-quantity'
import { revalidateProductDetails } from '../lib/revalidate'

export async function PATCH(req) {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const body = await req.json().catch(() => null)
    const updates = body?.updates
    if (!Array.isArray(updates) || updates.length === 0) {
      return Response.json({ error: '没有要保存的修改' }, { status: 400 })
    }
    if (updates.length > 500) return Response.json({ error: '一次最多改 500 个 SKU' }, { status: 400 })

    // Validate the entire batch before the first write; a broken later row
    // must not leave earlier rows saved with an overall failure response.
    const ids = new Set()
    const payload = []
    for (const u of updates) {
      if (!u || typeof u.id !== 'string' || !u.id.trim() || ids.has(u.id) ||
          parseStockQuantity(u.stock_qty, { allowFraction: true }) === null || !Object.hasOwn(u, 'expected') ||
          (u.expected !== null && parseStockQuantity(u.expected, { allowNegative: true, allowFraction: true }) === null)) {
        return Response.json({ error: '请填写有效库存并带上加载时的库存。' }, { status: 400 })
      }
      ids.add(u.id)
      payload.push({
        id: u.id,
        stock_qty: parseStockQuantity(u.stock_qty, { allowFraction: true }),
        expected: u.expected === null ? null : parseStockQuantity(u.expected, { allowNegative: true, allowFraction: true }),
      })
    }

    const { data: results, error } = await supabaseAdmin.rpc('admin_apply_stock_updates', { p_updates: payload })
    if (error) {
      if (/fractional_stock_requires_fabric/.test(error.message || '')) {
        return Response.json({ error: '仅真丝面料库存可按 0.1 米填写。' }, { status: 400 })
      }
      if (/invalid_stock_updates/.test(error.message || '')) {
        return Response.json({ error: '请填写有效库存并带上加载时的库存。' }, { status: 400 })
      }
      return errorResponse(error, { tag: 'admin-stock-patch' })
    }
    const outcomes = Array.isArray(results) ? results : []
    if (outcomes.some(result => result?.ok)) {
      await recordAdminAction(admin, 'stock.update', { targetType: 'sku', detail: { saved: outcomes.filter(r => r.ok).length, requested: payload.length } })
      try { revalidateProductDetails() } catch {}
    }
    return Response.json({ results: outcomes })
  } catch (err) {
    return errorResponse(err, { tag: 'admin-stock-patch' })
  }
}
