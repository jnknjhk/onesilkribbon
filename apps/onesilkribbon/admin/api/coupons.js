// /api/admin/coupons —— 优惠码
//   GET                                      优惠码列表（服务端分页）+ 汇总
//   POST { action:'create'|'update', payload, id? }
//   PATCH { id, active }                     启用 / 停用
//   DELETE { id }
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { verifyAdmin } from '../auth'
import { recordAdminAction } from '../lib/audit'
import { errorResponse } from '@osr/core/lib/api-error'
import { fetchAll, isMissingRpc, pageRange } from './_helpers'

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i
const amount = /^\d{1,8}(?:\.\d{1,2})?$/
const isoDate = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/
const COUPON_FIELDS = new Set(['code', 'description', 'discount_type', 'discount_value', 'min_order_gbp', 'max_uses', 'expires_at', 'active'])

// Only accept the known editable fields with explicit bounds; never spread an
// arbitrary request body into the coupons table (uses_count etc. are server-owned).
function parseCouponPayload(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: '优惠码参数无效' }
  if (Object.keys(input).some(key => !COUPON_FIELDS.has(key))) return { error: '优惠码包含不允许修改的字段' }
  const code = typeof input.code === 'string' ? input.code.trim().toUpperCase() : ''
  if (!code || code.length > 100 || /^(OSR-?[A-HJKMNP-Z2-9]{8}|WELCOME-?[A-F0-9]{32})$/.test(code))
    return { error: '请输入有效的营销码，避开系统专用的欢迎码格式' }
  if (input.description != null && typeof input.description !== 'string') return { error: '优惠码参数无效' }
  const description = input.description == null || !input.description.trim() ? null : input.description.trim()
  if (description && description.length > 500) return { error: '说明不能超过 500 个字符' }
  if (!['percentage', 'fixed'].includes(input.discount_type)) return { error: '折扣方式无效' }
  const valueText = typeof input.discount_value === 'number' ? String(input.discount_value)
    : typeof input.discount_value === 'string' ? input.discount_value.trim() : ''
  if (!amount.test(valueText)) return { error: '折扣金额格式无效' }
  const discountValue = Number(valueText)
  if (!(discountValue > 0)) return { error: '折扣要大于 0' }
  if (input.discount_type === 'percentage' && discountValue > 100) return { error: '百分比折扣不能超过 100%' }
  const minText = input.min_order_gbp == null || input.min_order_gbp === '' ? '0'
    : typeof input.min_order_gbp === 'number' ? String(input.min_order_gbp)
    : typeof input.min_order_gbp === 'string' ? input.min_order_gbp.trim() : ''
  if (!amount.test(minText)) return { error: '最低消费格式无效' }
  let maxUses = null
  if (input.max_uses != null && input.max_uses !== '') {
    const maxText = typeof input.max_uses === 'number' ? String(input.max_uses)
      : typeof input.max_uses === 'string' ? input.max_uses.trim() : ''
    if (!/^[1-9]\d{0,8}$/.test(maxText)) return { error: '最多使用次数应为正整数' }
    maxUses = Number(maxText)
  }
  let expiresAt = null
  if (input.expires_at != null && input.expires_at !== '') {
    if (typeof input.expires_at !== 'string' || !isoDate.test(input.expires_at) || !Number.isFinite(Date.parse(input.expires_at)))
      return { error: '有效期格式无效' }
    expiresAt = input.expires_at
  }
  if (input.active !== undefined && typeof input.active !== 'boolean') return { error: '启用状态无效' }
  return { payload: {
    code, description, discount_type: input.discount_type, discount_value: discountValue,
    min_order_gbp: Number(minText), max_uses: maxUses, expires_at: expiresAt,
    active: input.active === undefined ? true : input.active,
  } }
}

// 以前优惠码重复时，前端想靠错误文字里的 "unique" 判断，但错误文字早就被统一隐藏了，
// 结果只会显示"出错了"。改成按数据库错误码判断
function dbError(error, tag) {
  if (error.code === '23505') return Response.json({ error: '这个优惠码已经存在' }, { status: 409 })
  return errorResponse(error, { tag })
}

function knownWelcome(c) {
  return /^WELCOME-[A-F0-9]{32}$/.test(c.code || '') ||
    /^Welcome discount for /i.test(c.description || '') || /^Welcome discount（客户已删除）$/i.test(c.description || '')
}

function isWelcome(c, claims) {
  return claims.has(c.code) || knownWelcome(c)
}

// Claims only matter for coupons that cannot already be identified by their
// code/description, so avoid reading the whole claims table as it grows.
async function claimedCodes(coupons) {
  const codes = [...new Set(coupons.filter(c => !knownWelcome(c)).map(c => c.code))]
  const found = new Set()
  for (let i = 0; i < codes.length; i += 200) {
    const { data, error } = await supabaseAdmin.from('welcome_coupon_claims')
      .select('coupon_code').in('coupon_code', codes.slice(i, i + 200))
    if (error) throw error
    for (const row of data || []) found.add(row.coupon_code)
  }
  return found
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
    const { code_search: _codeSearch, ...coupon } = c
    coupons.push({ ...coupon, automatic, archived, description: automatic ? null : c.description,
      maskedEmail: email ? email[0] + '***@' + email.split('@').pop() : '' })
  }
  return { coupons, summary }
}

function orderStats(orders) {
  const paid = orders.filter(o => ['paid','shipped','delivered'].includes(o.status))
  const sum = field => paid.reduce((n,o) => n + Math.round(Number(o[field] || 0) * 100), 0) / 100
  return { paid: paid.length, sales: sum('total_gbp'), discounts: sum('discount_gbp') }
}

// Keep PostgREST filter syntax safe while retaining literal substring matching.
// Underscores are escaped for SQL LIKE (not replaced with spaces) so searches
// such as john_doe@example.com still match welcome-coupon recipient emails.
function sanitizeCouponSearch(value) {
  return String(value || '')
    .replace(/[\r\n\t]/g, ' ')
    .replace(/[,()"\\*]/g, ' ')
    .trim()
    .slice(0, 100)
}

function escapeCouponLike(value) {
  return String(value || '').replace(/\\/g, '\\\\').replace(/([%_*])/g, '\\$1')
}

function isMissingCouponSearchColumn(error) {
  if (!error) return false
  const code = String(error.code || '')
  if (code === '42703' || code === 'PGRST204' || code === 'PGRST205') return true
  const text = `${error.message || ''} ${error.details || ''} ${error.hint || ''}`
  return /code_search/i.test(text) && /(?:does not exist|not find|schema cache|unknown column)/i.test(text)
}

// code_search stores lower(replace(code, '-', '')) via migration trigger, so
// hyphenless queries (e.g. "osrk8xm") match "OSR-K8XM7PR4" like listCoupons.
function couponSearchFilter(rawSearch, includeCodeSearch) {
  const raw = sanitizeCouponSearch(rawSearch)
  const term = escapeCouponLike(raw)
  if (!term) return ''
  const parts = [
    `code.ilike.%${term}%`,
    `description.ilike.Welcome discount for %${term}%`,
  ]
  if (includeCodeSearch && !raw.includes('-')) {
    parts.push(`code_search.ilike.%${escapeCouponLike(raw)}%`)
  }
  return parts.join(',')
}

// Summary stats still need cross-column state (valid/archived/uses). Fetch only
// the light columns instead of the full coupon rows; a future RPC can aggregate
// this in the database once a migration is available.
async function loadSummary(now) {
  const rows = []
  let from = 0
  for (let page = 0; page < 500; page++) {
    const { data, error } = await supabaseAdmin.from('coupons')
      .select('code,description,active,max_uses,uses_count,expires_at')
      .order('id').range(from, from + 999)
    if (error) throw error
    const batch = Array.isArray(data) ? data : []
    rows.push(...batch)
    if (batch.length < 1000) break
    from += batch.length
  }
  const summary = { total: rows.length, valid: 0, uses: 0, archived: 0 }
  for (const c of rows) {
    const automatic = knownWelcome(c)
    const expired = c.expires_at && Date.parse(c.expires_at) < now
    const exhausted = c.max_uses && c.uses_count >= c.max_uses
    if (c.active && !expired && !exhausted) summary.valid++
    if (automatic && exhausted) summary.archived++
    summary.uses += Number(c.uses_count || 0)
  }
  return summary
}

// New DB-side list/filter/summary RPC (migration 2026-12-18-coupon-admin-page.sql).
// Return null when the client has no rpc (unit-test fakes) or the migration has
// not run yet, so GET keeps its previous paginated/in-memory fallback.
async function couponPageRpc({ filter, q, pageSize, from, now }) {
  if (typeof supabaseAdmin?.rpc !== 'function') return null
  const { data, error } = await supabaseAdmin.rpc('admin_coupon_page', {
    p_filter: filter, p_q: q, p_limit: pageSize, p_offset: from,
    p_now: new Date(now).toISOString(),
  })
  if (error) {
    if (isMissingRpc(error)) return null
    throw error
  }
  return data && typeof data === 'object' && Array.isArray(data.coupons) ? data : null
}

async function details(id, from, to) {
  if (typeof supabaseAdmin?.rpc === 'function') {
    const { data, error } = await supabaseAdmin.rpc('admin_coupon_detail', {
      p_id: id, p_limit: to - from + 1, p_offset: from,
    })
    if (!error && data && typeof data === 'object' && Array.isArray(data.orders)) return Response.json(data)
    if (error && !isMissingRpc(error)) throw error
  }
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
    const filter = params.get('filter') || 'current'
    const q = sanitizeCouponSearch(params.get('q') || '')
    const term = escapeCouponLike(q)
    const now = Date.now()

    const rpcPage = await couponPageRpc({ filter, q, pageSize, from, now })
    if (rpcPage) {
      const total = Number.isInteger(rpcPage.total) ? rpcPage.total : rpcPage.coupons.length
      return Response.json({
        coupons: rpcPage.coupons, total, page, pageSize,
        totalPages: Math.max(1, Math.ceil(total / pageSize)), summary: rpcPage.summary,
      })
    }

    // Filters expressible in PostgREST (all / used / expired, and current with a
    // search term because searches include archived rows) paginate in the DB.
    // Derived filters (current archive exclusion, marketing/auto/archived) need
    // cross-column plus claim classification, which needs an RPC/migration.
    const canPageInDb = filter === 'all' || filter === 'used' || filter === 'expired' ||
      (filter === 'current' && Boolean(term))
    const scanInMemory = async () => {
      const rows = await fetchAll(() => supabaseAdmin.from('coupons').select('*')
        .order('created_at', { ascending: false }).order('id', { ascending: false }))
      if (rows.error) throw rows.error
      const claims = await claimedCodes(rows.data)
      const { coupons, summary } = listCoupons(rows.data, claims, filter, q, now)
      const total = coupons.length
      return Response.json({ coupons: coupons.slice(from,to+1), total, page, pageSize,
        totalPages: Math.max(1, Math.ceil(total / pageSize)), summary })
    }
    if (canPageInDb) {
      const runPage = async includeCodeSearch => {
        let query = supabaseAdmin.from('coupons').select('*', { count: 'exact' })
          .order('created_at', { ascending: false }).order('id', { ascending: false })
        if (filter === 'used') query = query.gt('uses_count', 0)
        if (filter === 'expired') query = query.lt('expires_at', new Date(now).toISOString())
        if (term) query = query.or(couponSearchFilter(q, includeCodeSearch))
        return query.range(from, to)
      }
      let pageResult = await runPage(true)
      if (pageResult.error && isMissingCouponSearchColumn(pageResult.error)) {
        // Without the code_search column the SQL filter cannot match a
        // hyphenless code like "osrk8xm" against "OSR-K8XM7PR4", and the
        // fallback SQL page would look empty. Scan in memory through
        // listCoupons for every hyphenless query (codes and emails alike) so
        // underscore emails and hyphenless codes still match.
        if (!q.includes('-')) return await scanInMemory()
        pageResult = await runPage(false)
      }
      if (pageResult.error) throw pageResult.error
      const summary = await loadSummary(now)
      const pageRows = pageResult.data || []
      const claims = await claimedCodes(pageRows)
      const { coupons } = listCoupons(pageRows, claims, 'all', '', now)
      const total = Number.isInteger(pageResult.count) ? pageResult.count : coupons.length
      return Response.json({ coupons, total, page, pageSize,
        totalPages: Math.max(1, Math.ceil(total / pageSize)), summary })
    }

    return await scanInMemory()
  } catch (err) {
    return errorResponse(err, { tag: 'admin-coupons-get' })
  }
}

async function editable(id, nextCode) {
  const { data: c, error } = await supabaseAdmin.from('coupons').select('code,description,uses_count').eq('id',id).single()
  if (error) throw error
  const previousCode = c.code
  const claims = await supabaseAdmin.from('welcome_coupon_claims').select('coupon_code').eq('coupon_code',c.code)
  if (claims.error) throw claims.error
  if (isWelcome(c, new Set(claims.data.map(row => row.coupon_code)))) return { allowed: false, previousCode }
  if (nextCode === c.code) return { allowed: true, previousCode }
  if (c.uses_count) return { allowed: false, previousCode }
  const holds = await supabaseAdmin.from('checkout_reservations').select('order_number').eq('coupon_code',c.code).limit(1)
  if (holds.error) throw holds.error
  return { allowed: !holds.data.length, previousCode }
}

const locked = () => Response.json({ error: '请保留已发放或关联订单的优惠码，可改用停用。' }, { status: 409 })

// New/renamed marketing codes must be long enough not to be trivially guessed.
// Existing legacy codes may keep their current code when editing other fields.
function weakMarketingCodeError(code) {
  if (typeof code !== 'string' || code.length < 8) {
    return '营销码至少需要 8 个字符，建议使用随机字母和数字组合'
  }
  return ''
}

export async function POST(req) {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const { action, payload: rawPayload, id } = await req.json()
    if (!['create', 'update'].includes(action)) return Response.json({ error: '不支持的操作' }, { status: 400 })
    const parsed = parseCouponPayload(rawPayload)
    if (parsed.error) return Response.json({ error: parsed.error }, { status: 400 })
    const { payload } = parsed
    if (action === 'create') {
      const weakError = weakMarketingCodeError(payload.code)
      if (weakError) return Response.json({ error: weakError }, { status: 400 })
      const { error } = await supabaseAdmin.from('coupons').insert(payload)
      if (error) return dbError(error, 'admin-coupons-create')
      await recordAdminAction(admin, 'coupon.create', {
        targetType: 'coupon', targetId: payload.code,
        detail: { code: payload.code, discount_type: payload.discount_type, discount_value: payload.discount_value },
      })
      return Response.json({ success: true })
    }
    if (typeof id !== 'string' || !uuid.test(id)) return Response.json({ error: '缺少优惠码 ID' }, { status: 400 })
    const edit = await editable(id, payload.code)
    if (!edit.allowed) return locked()
    if (payload.code !== String(edit.previousCode || '').toUpperCase()) {
      const weakError = weakMarketingCodeError(payload.code)
      if (weakError) return Response.json({ error: weakError }, { status: 400 })
    }
    const { error } = await supabaseAdmin.from('coupons').update(payload).eq('id', id)
    if (error) return dbError(error, 'admin-coupons-update')
    await recordAdminAction(admin, 'coupon.update', {
      targetType: 'coupon', targetId: id,
      detail: { code: payload.code, fields: Object.keys(payload).filter(key => key !== 'code') },
    })
    return Response.json({ success: true })
  } catch (err) {
    return errorResponse(err, { tag: 'admin-coupons-post' })
  }
}

export async function PATCH(req) {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const { id, active } = await req.json()
    if (typeof id !== 'string' || !uuid.test(id)) return Response.json({ error: '缺少优惠码 ID' }, { status: 400 })
    if (typeof active !== 'boolean') return Response.json({ error: '启用状态无效' }, { status: 400 })
    const { error } = await supabaseAdmin.from('coupons').update({ active }).eq('id', id)
    if (error) return errorResponse(error, { tag: 'admin-coupons-patch' })
    await recordAdminAction(admin, 'coupon.toggle', { targetType: 'coupon', targetId: id, detail: { active } })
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
    if (typeof id !== 'string' || !uuid.test(id)) return Response.json({ error: '缺少优惠码 ID' }, { status: 400 })
    if (!(await editable(id)).allowed) return locked()
    const { error } = await supabaseAdmin.from('coupons').delete().eq('id', id)
    if (error) return errorResponse(error, { tag: 'admin-coupons-delete' })
    await recordAdminAction(admin, 'coupon.delete', { targetType: 'coupon', targetId: id })
    return Response.json({ success: true })
  } catch (err) {
    return errorResponse(err, { tag: 'admin-coupons-delete' })
  }
}
