import { supabaseAdmin as supabase } from '@osr/core/lib/supabase'
import { errorResponse } from '@osr/core/lib/api-error'
import { FABRIC_COLLECTION, FABRIC_TYPE_ALIASES } from '@/lib/fabric'
import {
  fabricTypeIdentity,
  fabricTypeNameConflict,
  fabricTypeUsage,
  nextFabricTypePosition,
} from '@/lib/fabric-types'
import { verifyAdmin } from '../auth'
import { recordAdminAction } from '../lib/audit'
import { readAdminFabricTypes } from '../lib/fabric-types'
import { revalidateCatalog } from '../lib/revalidate'
import { fetchAll, isMissingRelation, isMissingRpc } from './_helpers'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const isId = value => typeof value === 'string' && uuid.test(value)
const badRequest = error => Response.json({ error }, { status: 400 })

function readNames(body) {
  const nameZh = typeof body?.nameZh === 'string' ? body.nameZh.trim() : ''
  const nameEn = typeof body?.nameEn === 'string' ? body.nameEn.trim() : ''
  if (!nameZh || [...nameZh].length > 60) return { error: '请输入 1–60 个字符的中文名称' }
  if (!nameEn || [...nameEn].length > 120) return { error: '请输入 1–120 个字符的英文名称' }
  return { nameZh, nameEn }
}

function readPosition(value, fallback) {
  if (value === undefined || value === null || value === '') return { value: fallback }
  const position = Number(value)
  if (!Number.isInteger(position) || position < 0 || position > 999999) {
    return { error: '排序须为 0–999999 之间的整数' }
  }
  return { value: position }
}

async function listTypesWithUsage() {
  const types = await readAdminFabricTypes(supabase)
  const { data, error } = await fetchAll(() => supabase
    .from('products')
    .select('id, specifications')
    .eq('collection', FABRIC_COLLECTION)
    .order('id', { ascending: true }))
  if (error) throw error
  const { counts, unknown } = fabricTypeUsage(data || [], types)
  return { types: types.map(type => ({ ...type, count: counts.get(type.slug) || 0 })), unknown }
}

export async function GET() {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    return Response.json(await listTypesWithUsage())
  } catch (error) {
    if (isMissingRelation(error)) {
      return Response.json({ error: '布种管理尚未启用，请先执行数据库迁移' }, { status: 503 })
    }
    return errorResponse(error, { tag: 'admin-fabric-types-read' })
  }
}

export async function POST(req) {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) return badRequest('无效的布种操作')
  try {
    const types = await readAdminFabricTypes(supabase)
    switch (body.action) {
      case 'create': {
        const names = readNames(body)
        if (names.error) return badRequest(names.error)
        const position = readPosition(body.position, nextFabricTypePosition(types))
        if (position.error) return badRequest(position.error)
        const isActive = body.isActive === undefined ? true : body.isActive === true
        const conflict = fabricTypeNameConflict(types, names)
        if (conflict) return badRequest(conflict)
        const { value, slug } = fabricTypeIdentity(names.nameEn)
        const now = new Date().toISOString()
        const { data, error } = await supabase
          .from('fabric_types')
          .insert({
            value,
            slug,
            name_zh: names.nameZh,
            name_en: names.nameEn,
            position: position.value,
            is_active: isActive,
            updated_at: now,
          })
          .select('id')
          .single()
        if (error?.code === '23505') return Response.json({ error: '已有同名或相同网址标识的布种' }, { status: 409 })
        if (error) return errorResponse(error, { tag: 'admin-fabric-type-create' })
        await recordAdminAction(admin, 'fabric-type.create', {
          targetType: 'fabric-type',
          targetId: data?.id || null,
          detail: { nameZh: names.nameZh, nameEn: names.nameEn, position: position.value, isActive },
        })
        revalidateCatalog()
        return Response.json({ id: data?.id || null })
      }
      case 'update': {
        const id = body.id
        if (!isId(id)) return badRequest('无效的布种')
        const current = types.find(type => type.id === id)
        if (!current) return Response.json({ error: '布种不存在，可能已被删除' }, { status: 404 })
        const names = readNames(body)
        if (names.error) return badRequest(names.error)
        const position = readPosition(body.position, current.position)
        if (position.error) return badRequest(position.error)
        const isActive = body.isActive === undefined ? current.isActive !== false : body.isActive === true
        const conflict = fabricTypeNameConflict(types, { id, ...names })
        if (conflict) return badRequest(conflict)
        const { error } = await supabase
          .from('fabric_types')
          .update({
            name_zh: names.nameZh,
            name_en: names.nameEn,
            position: position.value,
            is_active: isActive,
            updated_at: new Date().toISOString(),
          })
          .eq('id', id)
        if (error?.code === '23505') return Response.json({ error: '已有同名或相同网址标识的布种' }, { status: 409 })
        if (error) return errorResponse(error, { tag: 'admin-fabric-type-update' })
        await recordAdminAction(admin, 'fabric-type.update', {
          targetType: 'fabric-type',
          targetId: id,
          detail: { nameZh: names.nameZh, nameEn: names.nameEn, position: position.value, isActive },
        })
        revalidateCatalog()
        return Response.json({ ok: true })
      }
      case 'reorder': {
        const ids = body.ids
        if (!Array.isArray(ids) || !ids.length || ids.length !== types.length ||
            !ids.every(isId) || new Set(ids).size !== ids.length) {
          return badRequest('布种排序列表无效，请刷新后重试')
        }
        const known = new Set(types.map(type => type.id))
        if (ids.some(id => !known.has(id))) return badRequest('布种排序列表无效，请刷新后重试')
        const { data, error } = await supabase.rpc('admin_reorder_fabric_types', { p_ids: ids })
        if (isMissingRpc(error)) {
          return Response.json({ error: '布种排序功能尚未启用，请先执行数据库迁移' }, { status: 503 })
        }
        if (error?.code === '22023') return badRequest('布种排序列表无效，请刷新后重试')
        if (error?.code === 'P0002') {
          return Response.json({ error: '布种列表已变化，请刷新后重试' }, { status: 409 })
        }
        if (error) return errorResponse(error, { tag: 'admin-fabric-type-reorder' })
        await recordAdminAction(admin, 'fabric-type.reorder', {
          targetType: 'fabric-type',
          targetId: null,
          detail: { ids },
        })
        revalidateCatalog()
        return Response.json({ ok: true, result: data })
      }
      case 'delete': {
        const { id, replacementId } = body
        if (!isId(id) || !isId(replacementId) || id === replacementId) {
          return badRequest('删除布种前请选择另一个布种作为替换')
        }
        const source = types.find(type => type.id === id)
        if (!source) return Response.json({ error: '布种不存在，可能已被删除' }, { status: 404 })
        const replacement = types.find(type => type.id === replacementId)
        if (!replacement) return Response.json({ error: '替换布种不存在，请刷新后重试' }, { status: 404 })
        const sourceValues = [
          ...new Set([
            source.value,
            ...(FABRIC_TYPE_ALIASES[source.value] || []),
          ]),
        ]
        const { data, error } = await supabase.rpc('admin_delete_fabric_type', {
          p_id: id,
          p_replacement_id: replacementId,
          p_source_values: sourceValues,
        })
        if (isMissingRpc(error)) {
          return Response.json({ error: '布种删除功能尚未启用，请先执行数据库迁移' }, { status: 503 })
        }
        if (error?.code === 'P0002') {
          return Response.json({ error: '布种已变化，请刷新后重试' }, { status: 409 })
        }
        if (error?.code === '22023') return badRequest('删除布种前请选择另一个布种作为替换')
        if (error) return errorResponse(error, { tag: 'admin-fabric-type-delete' })
        await recordAdminAction(admin, 'fabric-type.delete', {
          targetType: 'fabric-type',
          targetId: id,
          detail: {
            nameZh: source.nameZh,
            nameEn: source.nameEn,
            replacementId,
            replacementNameZh: replacement.nameZh,
            migratedProducts: data?.migratedProducts ?? 0,
          },
        })
        revalidateCatalog()
        return Response.json({ result: data })
      }
      default:
        return badRequest('无效的布种操作')
    }
  } catch (error) {
    if (isMissingRelation(error)) {
      return Response.json({ error: '布种管理尚未启用，请先执行数据库迁移' }, { status: 503 })
    }
    return errorResponse(error, { tag: 'admin-fabric-type-write' })
  }
}
