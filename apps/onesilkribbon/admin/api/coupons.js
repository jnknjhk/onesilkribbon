// /api/admin/coupons —— 优惠码
//   GET                                      优惠码列表（服务端分页）+ 汇总
//   POST { action:'create'|'update', payload, id? }
//   PATCH { id, active }                     启用 / 停用
//   DELETE { id }
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { verifyAdmin } from '../auth'
import { errorResponse } from '@osr/core/lib/api-error'
import { fetchAll, pageRange } from './_helpers'

// 以前优惠码重复时，前端想靠错误文字里的 "unique" 判断，但错误文字早就被统一隐藏了，
// 结果只会显示"出错了"。改成按数据库错误码判断
function dbError(error, tag) {
  if (error.code === '23505') return Response.json({ error: '这个优惠码已经存在' }, { status: 409 })
  return errorResponse(error, { tag })
}

function isWelcome(c, claims) {
  return claims.has(c.code) || /^WELCOME-[A-F0-9]{32}$/.test(c.code) || /^Welcome discount for /i.test(c.description || '')
}

// Use the erasable description, never recover a deleted customer's address from claim history.
function recipient(c) {
  return /^Welcome discount for (\S+@\S+)$/i.exec(c.description || '')?.[1] || ''
}

function listCoupons(rows, claims, filter, query, now = Date.now()) {
  const q = query.trim().toLowerCase()
  const summary = { total: rows.length, valid: 0, uses: 0, archived: 0 }
  const coupons = []
  for (const c of rows) {
    const automatic = isWelcome(c, claims)
    const expired = c.expires_at && Date.parse(c.expires_at) < now
    const exhausted = c.max_uses && c.uses_count >= c.max_uses
    const archived = Boolean(automatic && exhausted)
    if (c.active && !expired && !exhausted) summary.valid++
    if (archived) summary.archived++
    summary.uses += Number(c.uses_count || 0)
    const email = recipient(c)
    if (q && !c.code.toLowerCase().includes(q) && !email.toLowerCase().includes(q)
      && !c.code.replaceAll('-', '').toLowerCase().includes(q)) continue
    const match = { all: true, marketing: !automatic, auto: automatic, used: c.uses_count > 0,
      expired, archived, current: !archived || !!q }
    if (!Object.hasOwn(match, filter) || !match[filter]) continue
    coupons.push({ ...c, automatic, archived, description: automatic ? null : c.description,
      maskedEmail: email ? email[0] + '***@' + email.split('@').pop() : '' })
  }
  return { coupons, summary }
}

function orderStats(orders) {
  const paid = orders.filter(o => ['paid','shipped','delivered'].includes(o.status))
  const sum = field => paid.reduce((n,o) => n + Math.round(Number(o[field] || 0) * 100), 0) / 100
  return { paid: paid.length, sales: sum('total_gbp'), discounts: sum('discount_gbp') }
}

async function details(id, from, to) {
  const { data: c, error } = await supabaseAdmin.from('coupons').select('code,description,created_at').eq('id',id).single()
  if (error) throw error
  const holds = await fetchAll(() => supabaseAdmin.from('checkout_reservations').select('order_number')
    .eq('coupon_code', c.code).gte('created_at', c.created_at).order('order_number'))
  if (holds.error) throw holds.error
  const orders = []
  for (let i = 0; i < holds.data.length; i += 80) {
    const numbers = holds.data.slice(i, i + 80).map(h => h.order_number)
    const result = await fetchAll(() => supabaseAdmin.from('orders')
      .select('order_number,status,discount_gbp,total_gbp,created_at').in('order_number',numbers).order('order_number'))
    if (result.error) throw result.error
    orders.push(...result.data)
  }
  orders.sort((a,b) => Date.parse(b.created_at) - Date.parse(a.created_at))
  return Response.json({ email: recipient(c), orders: orders.slice(from,to+1), total: orders.length, stats: orderStats(orders) })
}

export async function GET(req) {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const params = new URL(req.url).searchParams
    const { page, pageSize, from, to } = pageRange(params)
    if (params.get('id')) return await details(params.get('id'), from, to)
    const [rows, claims] = await Promise.all([
      fetchAll(() => supabaseAdmin.from('coupons').select('*')
        .order('created_at', { ascending: false }).order('id', { ascending: false })),
      fetchAll(() => supabaseAdmin.from('welcome_coupon_claims').select('coupon_code').order('coupon_code')),
    ])
    if (rows.error || claims.error) throw rows.error || claims.error
    const { coupons, summary } = listCoupons(rows.data, new Set(claims.data.map(c => c.coupon_code)),
      params.get('filter') || 'current', params.get('q') || '')
    const total = coupons.length
    return Response.json({ coupons: coupons.slice(from,to+1), total, page, pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)), summary })
  } catch (err) {
    return errorResponse(err, { tag: 'admin-coupons-get' })
  }
}

async function editable(id, nextCode) {
  const { data: c, error } = await supabaseAdmin.from('coupons').select('code,description,uses_count').eq('id',id).single()
  if (error) throw error
  const claims = await supabaseAdmin.from('welcome_coupon_claims').select('coupon_code').eq('coupon_code',c.code)
  if (claims.error) throw claims.error
  if (isWelcome(c, new Set(claims.data.map(row => row.coupon_code)))) return false
  if (nextCode === c.code) return true
  if (c.uses_count) return false
  const holds = await supabaseAdmin.from('checkout_reservations').select('order_number').eq('coupon_code',c.code).limit(1)
  if (holds.error) throw holds.error
  return !holds.data.length
}

const locked = () => Response.json({ error: '请保留已发放或关联订单的优惠码，可改用停用。' }, { status: 409 })

export async function POST(req) {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const { action, payload, id } = await req.json()
    const code = payload?.code?.trim().toUpperCase()
    if (!code || code.length > 100 || /^(OSR-?[A-HJKMNP-Z2-9]{8}|WELCOME-?[A-F0-9]{32})$/.test(code))
      return Response.json({ error: '请输入有效的营销码，避开系统专用的欢迎码格式' }, { status: 400 })
    payload.code = code
    if (action === 'create') {
      const { error } = await supabaseAdmin.from('coupons').insert(payload)
      if (error) return dbError(error, 'admin-coupons-create')
      return Response.json({ success: true })
    }
    if (action === 'update') {
      if (!id) return Response.json({ error: 'Missing id' }, { status: 400 })
      if (!await editable(id, code)) return locked()
      const { error } = await supabaseAdmin.from('coupons').update(payload).eq('id', id)
      if (error) return dbError(error, 'admin-coupons-update')
      return Response.json({ success: true })
    }
    return Response.json({ error: 'Unknown action' }, { status: 400 })
  } catch (err) {
    return errorResponse(err, { tag: 'admin-coupons-post' })
  }
}

export async function PATCH(req) {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const { id, active } = await req.json()
    if (!id) return Response.json({ error: 'Missing id' }, { status: 400 })
    const { error } = await supabaseAdmin.from('coupons').update({ active }).eq('id', id)
    if (error) return errorResponse(error, { tag: 'admin-coupons-patch' })
    return Response.json({ success: true })
  } catch (err) {
    return errorResponse(err, { tag: 'admin-coupons-patch' })
  }
}

export async function DELETE(req) {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const { id } = await req.json()
    if (!id) return Response.json({ error: 'Missing id' }, { status: 400 })
    if (!await editable(id)) return locked()
    const { error } = await supabaseAdmin.from('coupons').delete().eq('id', id)
    if (error) return errorResponse(error, { tag: 'admin-coupons-delete' })
    return Response.json({ success: true })
  } catch (err) {
    return errorResponse(err, { tag: 'admin-coupons-delete' })
  }
}
