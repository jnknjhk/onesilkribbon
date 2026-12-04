import { supabaseAdmin as supabase } from '@osr/core/lib/supabase'
import { errorResponse } from '@osr/core/lib/api-error'
import { FABRIC_TYPE_OPTIONS } from '@/lib/fabric'
import { verifyAdmin } from '../auth'
import { recordAdminAction } from '../lib/audit'
import { FABRIC_MOVE_LIMIT, UNCLASSIFIED_CATEGORY } from '../lib/fabric-categories'
import { isMissingRpc } from './_helpers'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const isId = value => typeof value === 'string' && uuid.test(value)
const fabricTypes = new Set(FABRIC_TYPE_OPTIONS.map(option => option.value))
const badRequest = error => Response.json({ error }, { status: 400 })

export async function POST(req) {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await req.json().catch(() => null)
  let rpc
  let params
  let audit
  switch (body?.action) {
    case 'save': {
      const { id = null, position = null, types } = body
      const name = typeof body.name === 'string' ? body.name.trim() : ''
      if (!name || [...name].length > 40 || ['全部分类', '待分类'].includes(name)) {
        return badRequest('请输入 1–40 个字符的类目名称，避开系统名称')
      }
      if (id !== null && !isId(id)) return badRequest('无效的类目')
      if (position !== null && (!Number.isInteger(position) || position < 0 || position > 999999)) {
        return badRequest('排序须为 0–999999 之间的整数')
      }
      if (!Array.isArray(types) || types.length > fabricTypes.size || types.some(type => !fabricTypes.has(type))) {
        return badRequest('请选择有效的布种')
      }
      rpc = 'admin_save_fabric_category'
      params = { p_id: id, p_name: name, p_position: position, p_types: [...new Set(types)] }
      audit = { targetId: id, detail: { name, position, types } }
      break
    }
    case 'remove': {
      const { id, destination } = body
      if (!isId(id) || (destination !== UNCLASSIFIED_CATEGORY && !isId(destination)) || id === destination) {
        return badRequest('请选择其他类目或待分类作为去向')
      }
      rpc = 'admin_remove_fabric_category'
      params = { p_id: id, p_destination: destination === UNCLASSIFIED_CATEGORY ? null : destination }
      audit = { targetId: id, detail: { destination } }
      break
    }
    case 'assign': {
      const { productIds, destination } = body
      if (!Array.isArray(productIds) || !productIds.length || productIds.length > FABRIC_MOVE_LIMIT || !productIds.every(isId)) {
        return badRequest(`请选择 1–${FABRIC_MOVE_LIMIT} 款真丝面料商品`)
      }
      const automatic = destination === 'automatic'
      if (!automatic && destination !== UNCLASSIFIED_CATEGORY && !isId(destination)) return badRequest('请选择归类方式')
      const ids = [...new Set(productIds.map(id => id.toLowerCase()))]
      rpc = 'admin_assign_fabric_category'
      params = { p_product_ids: ids, p_destination: isId(destination) ? destination : null, p_automatic: automatic }
      audit = { detail: { productIds: ids, destination } }
      break
    }
    default:
      return badRequest('无效的类目操作')
  }

  try {
    const { data, error } = await supabase.rpc(rpc, params)
    if (isMissingRpc(error)) return Response.json({ error: '面料类目尚未启用' }, { status: 503 })
    if (error?.code === '23505') return Response.json({ error: '已有同名面料类目' }, { status: 409 })
    if (error?.code === 'P0002') return Response.json({ error: '商品或类目已变化，请刷新后重试' }, { status: 409 })
    if (error?.code === '22023') return badRequest('类目操作参数无效')
    if (error) return errorResponse(error, { tag: 'admin-fabric-category-write' })
    await recordAdminAction(admin, `fabric-category.${body.action}`, {
      ...audit,
      targetType: 'fabric-category',
      targetId: body.action === 'save' ? data : audit.targetId,
    })
    return Response.json({ result: data })
  } catch (error) {
    return errorResponse(error, { tag: 'admin-fabric-category-write' })
  }
}
