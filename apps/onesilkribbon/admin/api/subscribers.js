// /api/admin/subscribers
//   GET ?search=&source=&page=   订阅者列表（30 条一页）
//   GET ...&all=1                全部符合条件的订阅者（导出 CSV 用）。分页取完，
//                                以前一次查询最多只能拿到 1000 条，导出会悄悄少人
// 旧 newsletter_subscribers 表也合并进来（按小写邮箱去重，subscribers 的状态优先）。
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { verifyAdmin } from '../auth'
import { errorResponse } from '@osr/core/lib/api-error'
import { escapeLike, fetchAll } from './_helpers'
import { auditEmail, recordAdminAction } from '../lib/audit'
import { normalizeEmail } from '@/lib/unsubscribe'

const PAGE_SIZE = 30
// Hard cap for the CSV export (all=1). Paginated admin views keep their
// existing size; exports over this limit must narrow with search/source.
const EXPORT_LIMIT = 10000
const EXPORT_PAGE_SIZE = 1000
const EXPORT_MAX_PAGES = Math.ceil(EXPORT_LIMIT / EXPORT_PAGE_SIZE) + 1
const exportTooLarge = () => Response.json({
  error: `导出行数超过 ${EXPORT_LIMIT} 条上限，请使用搜索或来源筛选后分批导出`,
}, { status: 413 })

export async function GET(req) {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const { searchParams } = new URL(req.url)
    const search = (searchParams.get('search') || '').trim().toLowerCase()
    const source = searchParams.get('source') || ''
    const status = searchParams.get('status') || ''
    const all = searchParams.get('all') === '1'
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1)

    const exportOptions = all ? { pageSize: EXPORT_PAGE_SIZE, maxPages: EXPORT_MAX_PAGES } : undefined
    const { data: current, error } = await fetchAll(() => {
      let q = supabaseAdmin.from('subscribers')
        .select('id, email, source, status, verified, subscribed_at, created_at')
        .order('created_at', { ascending: false }).order('id')
      if (search) q = q.ilike('email', `%${escapeLike(search)}%`)
      return q
    }, exportOptions)
    if (error) {
      if (all && /safety limit/i.test(error.message || '')) return exportTooLarge()
      return errorResponse(error, { tag: all ? 'admin-subscribers-all' : 'admin-subscribers-get' })
    }
    if (all && (current || []).length > EXPORT_LIMIT) return exportTooLarge()

    let legacy = []
    if (!source || source === 'newsletter_subscribers') {
      const { data, error: legacyError } = await fetchAll(() => {
        let q = supabaseAdmin.from('newsletter_subscribers')
          .select('email, subscribed_at')
          .order('subscribed_at', { ascending: false }).order('email')
        if (search) q = q.ilike('email', `%${escapeLike(search)}%`)
        return q
      }, exportOptions)
      if (legacyError) {
        if (all && /safety limit/i.test(legacyError.message || '')) return exportTooLarge()
        return errorResponse(legacyError, { tag: 'admin-subscribers-legacy' })
      }
      legacy = data || []
    }

    const suppressedByEmail = new Map()
    try {
      const { data: suppressedRows, error: suppressedError } = await fetchAll(() => {
        let q = supabaseAdmin.from('email_suppressions').select('email, reason').order('email')
        if (search) q = q.ilike('email', `%${escapeLike(search)}%`)
        return q
      }, exportOptions)
      if (!suppressedError && Array.isArray(suppressedRows)) {
        for (const row of suppressedRows) {
          const email = normalizeEmail(row?.email)
          if (email) suppressedByEmail.set(email, row.reason || 'suppressed')
        }
      }
    } catch { /* non-fatal when email_suppressions table is absent in legacy test mocks */ }

    const merged = (current || []).map(row => {
      const email = normalizeEmail(row.email)
      const suppressionReason = email ? (suppressedByEmail.get(email) || null) : null
      return suppressionReason
        ? { ...row, suppressed: true, suppression_reason: suppressionReason }
        : row
    })
    const seen = new Set(merged.map(row => normalizeEmail(row.email)).filter(Boolean))
    for (const row of legacy) {
      const email = normalizeEmail(row.email)
      if (!email || seen.has(email)) continue
      seen.add(email)
      const suppressionReason = suppressedByEmail.get(email) || null
      merged.push({
        id: null,
        email,
        source: 'newsletter_subscribers',
        status: 'active',
        verified: true,
        subscribed_at: row.subscribed_at,
        created_at: row.subscribed_at,
        legacy: true,
        ...(suppressionReason ? { suppressed: true, suppression_reason: suppressionReason } : {}),
      })
    }
    let visible = source ? merged.filter(row => row.source === source) : merged
    if (status === 'verified') visible = visible.filter(row => row.status !== 'unsubscribed' && Boolean(row.verified) && !row.suppressed)
    else if (status === 'pending') visible = visible.filter(row => row.status !== 'unsubscribed' && !row.verified && !row.suppressed)
    else if (status === 'unsubscribed') visible = visible.filter(row => row.status === 'unsubscribed' || row.suppressed)
    const stamp = row => Date.parse(row.created_at || row.subscribed_at || '') || 0
    const tie = row => String(row.id ?? row.email ?? '')
    visible.sort((a, b) => stamp(b) - stamp(a) || (tie(a) < tie(b) ? -1 : tie(a) > tie(b) ? 1 : 0))

    if (all) {
      if (visible.length > EXPORT_LIMIT) return exportTooLarge()
      return Response.json({ subscribers: visible, total: visible.length, totalPages: 1 })
    }
    const total = visible.length
    const start = (page - 1) * PAGE_SIZE
    return Response.json({
      subscribers: visible.slice(start, start + PAGE_SIZE),
      total,
      totalPages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
    })
  } catch (err) {
    return errorResponse(err, { tag: 'admin-subscribers-get' })
  }
}

// PATCH { id | email, unsubscribed: boolean }
// 后台手动标记退订/恢复订阅；退订同时清掉验证 token，之后重新订阅会重新走双重确认。
// 旧 newsletter_subscribers 里的联系人按 email 操作时，会在 subscribers 建一条记录；
// 退订还会删掉旧表行，避免客户目录仍把他们当成已订阅。
export async function PATCH(req) {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const body = await req.json().catch(() => null)
    const id = typeof body?.id === 'string' ? body.id : null
    const email = normalizeEmail(body?.email)
    const unsubscribed = body?.unsubscribed === true || body?.status === 'unsubscribed'
    if (!id && !email) return Response.json({ error: '缺少订阅者' }, { status: 400 })

    const patch = unsubscribed
      ? { status: 'unsubscribed', verified: false, verify_token: null, token_expires_at: null }
      : { status: 'active', verified: true }
    let query = supabaseAdmin.from('subscribers').update(patch).select('id, email, status')
    query = id ? query.eq('id', id) : query.eq('email', email)
    let { data, error } = await query.limit(1)
    if (error) return errorResponse(error, { tag: 'admin-subscribers-patch' })

    if (!data?.length) {
      if (id) return Response.json({ error: '找不到这位订阅者' }, { status: 404 })
      const inserted = await supabaseAdmin.from('subscribers')
        .insert({ email, ...patch, source: 'newsletter_subscribers' })
        .select('id, email, status').limit(1)
      if (inserted.error && inserted.error.code !== '23505') {
        return errorResponse(inserted.error, { tag: 'admin-subscribers-patch' })
      }
      data = inserted.data
      if (!data?.length && inserted.error?.code === '23505') {
        const retry = await supabaseAdmin.from('subscribers').update(patch)
          .eq('email', email).select('id, email, status').limit(1)
        if (retry.error) return errorResponse(retry.error, { tag: 'admin-subscribers-patch' })
        data = retry.data
      }
    }
    if (!data?.length) return Response.json({ error: '找不到这位订阅者' }, { status: 404 })

    if (unsubscribed) {
      const { error: legacyError } = await supabaseAdmin.from('newsletter_subscribers')
        .delete().ilike('email', escapeLike(normalizeEmail(data[0].email)))
      if (legacyError) console.error('Legacy subscriber cleanup failed')
    }

    await recordAdminAction(admin, unsubscribed ? 'subscriber.unsubscribe' : 'subscriber.resubscribe', {
      targetType: 'subscriber',
      targetId: data[0].id,
      detail: { email: auditEmail(data[0].email) },
    })
    return Response.json({ subscriber: data[0] })
  } catch (err) {
    return errorResponse(err, { tag: 'admin-subscribers-patch' })
  }
}
