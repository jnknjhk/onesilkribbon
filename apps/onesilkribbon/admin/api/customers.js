// /api/admin/customers
//   GET                        客户列表（按邮箱聚合，默认按首次录入时间倒序）
//   GET ?email=x               单个客户：来源轨迹、联系留言、全部订单、地址、资料、订阅、邮件记录
//   GET ?email=x&erase=preview 删除这位客户会动到哪些数据（确认框里展示）
//   DELETE { email }           删除客户（做法见 customer-erase.js）
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { verifyAdmin } from '../auth'
import { errorResponse } from '@osr/core/lib/api-error'
import { cleanSearch, escapeLike, pageRange } from './_helpers'
import { planErasure, eraseCustomer } from './customer-erase'
import { ERASED_EMAIL } from '../lib/erasure'
import { recordAdminAction, auditEmail } from '../lib/audit'

const normalizeEmailInput = email => (typeof email === 'string' ? email.trim().toLowerCase() : '')
const notErasable = email => {
  const normalized = normalizeEmailInput(email)
  return !normalized || normalized === ERASED_EMAIL || normalized === 'unknown'
}
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const ENTRY_PRIORITY = {
  welcome_popup: 1,
  home_newsletter: 2,
  newsletter_subscribers: 3,
  contact: 4,
  register: 5,
  checkout: 6,
}

function isMissingSchemaError(err) {
  if (!err) return false
  const code = String(err.code || '')
  if (code === '42703' || code === '42P01' || code === 'PGRST204' || code === 'PGRST205') return true
  return /does not exist|schema cache|not find/i.test(`${err.message || ''} ${err.details || ''}`)
}

export async function GET(req) {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const params = new URL(req.url).searchParams
    const email = params.get('email')
    if (email && params.get('erase') === 'preview') {
      if (notErasable(email)) return Response.json({ error: '这位客户不能删除' }, { status: 400 })
      const plan = await planErasure(email)
      return Response.json({ summary: plan.summary, blockers: plan.blockers })
    }
    return email ? await customerDetail(email) : await customerList(params)
  } catch (err) {
    return errorResponse(err, { tag: 'admin-customers-get' })
  }
}

export async function DELETE(req) {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const { email } = await req.json()
    if (notErasable(email)) return Response.json({ error: '这位客户不能删除' }, { status: 400 })
    const result = await eraseCustomer(email)
    if (!result.ok) return Response.json({ error: result.blockers.join(' '), blockers: result.blockers }, { status: 409 })
    await recordAdminAction(admin, 'customer.erase', {
      targetType: 'customer', targetId: auditEmail(email), detail: result.done,
    })
    return Response.json(result)
  } catch (err) {
    return errorResponse(err, { tag: 'admin-customers-delete', message: '删除没有全部完成，请再点一次删除（已经处理过的部分不会重复处理）' })
  }
}

function applySort(query, sort, legacy) {
  if (legacy) {
    if (sort === 'last_order') return query.order('last_order', { ascending: false, nullsFirst: false }).order('email')
    if (sort === 'orders') return query.order('orders', { ascending: false }).order('email')
    return query.order('spent', { ascending: false }).order('email')
  }
  if (sort === 'spent') return query.order('spent', { ascending: false }).order('first_seen_at', { ascending: false, nullsFirst: false }).order('email')
  if (sort === 'last_order') return query.order('last_order', { ascending: false, nullsFirst: false }).order('first_seen_at', { ascending: false, nullsFirst: false }).order('email')
  if (sort === 'orders') return query.order('paid_orders', { ascending: false }).order('orders', { ascending: false }).order('first_seen_at', { ascending: false, nullsFirst: false }).order('email')
  return query.order('first_seen_at', { ascending: false, nullsFirst: false }).order('email')
}

function mapCustomerRow(r) {
  return {
    email:          r.email,
    name:           r.name,
    phone:          r.phone || '',
    city:           r.city,
    country:        r.country,
    orders:         r.orders || 0,
    paidOrders:     r.paid_orders || 0,
    spent:          Number(r.spent || 0),
    lastOrder:      r.last_order || null,
    user_id:        r.user_id || null,
    hasAccount:     !!r.has_account,
    subscribed:     !!r.subscribed,
    enquiries:      r.enquiries || 0,
    lastEnquiry:    r.last_enquiry || null,
    firstSeenAt:    r.first_seen_at || r.last_order || null,
    entrySource:    r.entry_source || null,
    trafficChannel: r.traffic_channel || null,
    utmSource:      r.utm_source || null,
    utmMedium:      r.utm_medium || null,
    utmCampaign:    r.utm_campaign || null,
    referrerHost:   r.referrer_host || null,
    landingPath:    r.landing_path || null,
  }
}

async function customerList(params) {
  const q = cleanSearch(params.get('q'))
  const type = params.get('type') || 'all'
  const entry = (params.get('entry') || '').trim()
  const channel = (params.get('channel') || '').trim()
  const fromDate = DATE_RE.test(params.get('from') || '') ? params.get('from') : ''
  const toDate = DATE_RE.test(params.get('to') || '') ? params.get('to') : ''
  const sort = params.get('sort') || 'newest'

  const queryFor = (typeFilter, select = '*', options = {}, { legacy = false } = {}) => {
    let query = supabaseAdmin.from('customer_directory').select(select, options).neq('email', ERASED_EMAIL)
    if (q) {
      query = legacy
        ? query.or(`email.ilike.%${q}%,name.ilike.%${q}%`)
        : query.or([
            `email.ilike.%${q}%`,
            `name.ilike.%${q}%`,
            `phone.ilike.%${q}%`,
            `city.ilike.%${q}%`,
            `country.ilike.%${q}%`,
            `order_numbers.ilike.%${q}%`,
            `utm_source.ilike.%${q}%`,
            `utm_campaign.ilike.%${q}%`,
            `referrer_host.ilike.%${q}%`,
          ].join(','))
    }
    if (!legacy) {
      if (entry) query = query.eq('entry_source', entry)
      if (channel === 'unknown') query = query.is('traffic_channel', null)
      else if (channel) query = query.eq('traffic_channel', channel)
      if (fromDate && typeof query.gte === 'function') query = query.gte('first_seen_at', `${fromDate}T00:00:00.000Z`)
      if (toDate && typeof query.lte === 'function') query = query.lte('first_seen_at', `${toDate}T23:59:59.999Z`)
    }
    if (typeFilter === 'registered') query = query.not('user_id', 'is', null)
    else if (typeFilter === 'guest') query = query.is('user_id', null)
    else if (typeFilter === 'paid' && typeof query.gt === 'function') query = query.gt('paid_orders', 0)
    else if (typeFilter === 'ordered' && typeof query.gt === 'function') query = query.gt('orders', 0)
    else if (typeFilter === 'lead') query = query.eq('orders', 0)
    return query
  }

  // 发邮件页的收件人候选：按输入搜索邮箱和姓名
  if (params.get('all') === '1') {
    const { data, error } = await queryFor('all', 'email, name', {}, { legacy: true }).order('email').limit(q ? 30 : 500)
    if (error) return errorResponse(error, { tag: 'admin-customers-all' })
    return Response.json({ customers: data || [] })
  }

  const { page, pageSize, from, to } = pageRange(params)

  const runList = async (legacy) => {
    const baseQuery = applySort(queryFor(type, '*', { count: 'exact' }, { legacy }), sort, legacy).range(from, to)
    const countTasks = [
      baseQuery,
      queryFor('all', 'email', { count: 'exact', head: true }, { legacy }),
      queryFor('registered', 'email', { count: 'exact', head: true }, { legacy }),
    ]
    const supportsExtraCounts = typeof supabaseAdmin.from('customer_directory').select('email', { count: 'exact', head: true }).gt === 'function'
    if (supportsExtraCounts) {
      countTasks.push(
        queryFor('paid', 'email', { count: 'exact', head: true }, { legacy }),
        queryFor('lead', 'email', { count: 'exact', head: true }, { legacy }),
      )
    }
    return Promise.all(countTasks)
  }

  let results = await runList(false)
  if (results[0].error && isMissingSchemaError(results[0].error)) {
    results = await runList(true)
  }

  const [listRes, allCountRes, registeredCountRes, paidCountRes, leadCountRes] = results
  if (listRes.error) return errorResponse(listRes.error, { tag: 'admin-customers-list' })
  if (allCountRes.error) return errorResponse(allCountRes.error, { tag: 'admin-customers-count' })
  if (registeredCountRes.error) return errorResponse(registeredCountRes.error, { tag: 'admin-customers-count' })

  const total = listRes.count || 0
  const all = allCountRes.count || 0
  const registered = registeredCountRes.count || 0
  const paid = paidCountRes && !paidCountRes.error ? (paidCountRes.count || 0) : null
  const lead = leadCountRes && !leadCountRes.error ? (leadCountRes.count || 0) : null
  return Response.json({
    customers: (listRes.data || []).map(mapCustomerRow),
    total, page, pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
    counts: {
      all,
      registered,
      guest: Math.max(0, all - registered),
      ...(paid !== null ? { paid } : {}),
      ...(lead !== null ? { lead } : {}),
    },
  })
}

async function safeOptionalQuery(promise, fallback) {
  try {
    const res = await promise
    if (!res || res.error) {
      if (res?.error && !isMissingSchemaError(res.error)) {
        console.error('[admin-customer-detail] optional query error:', res.error.code || 'unknown')
      }
      return fallback
    }
    return res.data ?? fallback
  } catch {
    return fallback
  }
}

function pickFirstEntry(candidates) {
  const valid = candidates.filter(c => c.at && c.source)
  valid.sort((a, b) => {
    const diff = Date.parse(a.at) - Date.parse(b.at)
    if (diff !== 0) return diff
    return (ENTRY_PRIORITY[a.source] || 99) - (ENTRY_PRIORITY[b.source] || 99)
  })
  return valid[0] || null
}

function buildTimeline({ orders, profile, subscriber, enquiries, emails, acquisition }) {
  const events = []

  if (acquisition?.captured_at) {
    events.push({
      id: `acq-${acquisition.captured_at}`,
      at: acquisition.captured_at,
      type: 'acquisition',
      entrySource: acquisition.entry_source,
      channel: acquisition.channel,
      referrerHost: acquisition.referrer_host,
      landingPath: acquisition.landing_path,
      utmSource: acquisition.utm_source,
      utmMedium: acquisition.utm_medium,
      utmCampaign: acquisition.utm_campaign,
    })
  }

  if (profile?.created_at) {
    events.push({
      id: `register-${profile.id}`,
      at: profile.created_at,
      type: 'register',
    })
  }

  if (subscriber) {
    const subAt = subscriber.created_at || subscriber.subscribed_at
    if (subAt) {
      events.push({
        id: `sub-${subAt}`,
        at: subAt,
        type: 'subscribe',
        source: subscriber.source,
        status: subscriber.status,
        verified: !!subscriber.verified,
      })
    }
  }

  for (const enq of enquiries) {
    events.push({
      id: `enquiry-${enq.id}`,
      at: enq.created_at,
      type: 'contact',
      subject: enq.subject || '',
      message: enq.message || '',
    })
  }

  for (const o of orders) {
    events.push({
      id: `order-${o.order_number}`,
      at: o.created_at,
      type: 'order',
      orderNumber: o.order_number,
      status: o.status,
      total: Number(o.total_gbp || 0),
    })
  }

  for (const m of emails) {
    events.push({
      id: `email-${m.id}`,
      at: m.created_at,
      type: 'email',
      kind: m.kind,
      subject: m.subject || '',
      status: m.status,
      orderNumber: m.order_number || null,
    })
  }

  events.sort((a, b) => Date.parse(b.at || 0) - Date.parse(a.at || 0))
  return events
}

async function customerDetail(email) {
  const normalized = normalizeEmailInput(email)
  if (!normalized || normalized === ERASED_EMAIL) return Response.json({ error: '这位客户已经删除，个人信息已抹去' }, { status: 404 })
  const { data: orders, error } = await supabaseAdmin.from('orders')
    .select('id, order_number, status, total_gbp, settlement_currency, settlement_total, created_at, paid_at, shipping_name, shipping_line1, shipping_line2, shipping_city, shipping_state, shipping_postcode, shipping_country, phone, user_id')
    .ilike('customer_email', escapeLike(normalized))
    .order('created_at', { ascending: false })
  if (error) return errorResponse(error, { tag: 'admin-customer-orders' })

  let userId = (orders || []).find(o => o.user_id)?.user_id || null
  let profile = null
  if (userId) {
    const res = await supabaseAdmin.from('user_profiles').select('*').eq('id', userId).maybeSingle()
    if (res.error) return errorResponse(res.error, { tag: 'admin-customer-profile' })
    profile = res.data
  }
  // 零订单账号：客户列表里能看到，点进来也要能读到资料。
  if (!profile) {
    const res = await supabaseAdmin.from('user_profiles').select('*')
      .ilike('email', escapeLike(normalized)).limit(1).maybeSingle()
    if (res.error) return errorResponse(res.error, { tag: 'admin-customer-profile' })
    profile = res.data
    if (profile) userId = profile.id
  }

  const [addressesRes, subscriberRes, legacySubscriberRes, enquiries, acquisition, emails] = await Promise.all([
    userId ? supabaseAdmin.from('user_addresses').select('*').eq('user_id', userId).order('is_default', { ascending: false }) : { data: [] },
    // 订阅时邮箱统一存成小写（见 /api/subscribe）
    supabaseAdmin.from('subscribers').select('email, status, verified, source, subscribed_at, created_at').eq('email', normalized).maybeSingle(),
    // 旧订阅表只有邮箱；客户目录把这类人也列出来了，详情页必须能打开并删除。
    supabaseAdmin.from('newsletter_subscribers').select('email, subscribed_at')
      .ilike('email', escapeLike(normalized)).maybeSingle(),
    safeOptionalQuery(
      supabaseAdmin.from('contact_enquiries').select('id, name, subject, message, created_at')
        .eq('email', normalized).order('created_at', { ascending: false }).limit(50),
      []
    ),
    safeOptionalQuery(
      supabaseAdmin.from('customer_acquisitions')
        .select('entry_source, channel, utm_source, utm_medium, utm_campaign, utm_content, utm_term, referrer_host, landing_path, captured_at')
        .eq('email', normalized).maybeSingle(),
      null
    ),
    safeOptionalQuery(
      supabaseAdmin.from('email_log')
        .select('id, kind, subject, order_number, status, created_at')
        .ilike('to_email', escapeLike(normalized))
        .order('created_at', { ascending: false }).limit(30),
      []
    ),
  ])

  let subscriber = subscriberRes.error ? null : (subscriberRes.data || null)
  if (!subscriber && legacySubscriberRes.data) {
    subscriber = {
      email: normalized,
      status: 'active',
      verified: true,
      source: 'newsletter_subscribers',
      subscribed_at: legacySubscriberRes.data.subscribed_at,
      legacy: true,
    }
  }
  if (!orders?.length && !profile && !subscriber && !enquiries.length && !acquisition) {
    return Response.json({ error: '找不到这位客户' }, { status: 404 })
  }

  const latest = (orders || [])[0]
  const earliestOrder = (orders || []).at(-1)
  const paidOrdersList = (orders || []).filter(o => ['paid', 'shipped', 'delivered'].includes(o.status))
  const spent = paidOrdersList.reduce((n, o) => n + (parseFloat(o.total_gbp) || 0), 0)
  const firstEntry = pickFirstEntry([
    { at: earliestOrder?.created_at, source: 'checkout' },
    { at: profile?.created_at, source: 'register' },
    { at: subscriber?.created_at || subscriber?.subscribed_at, source: subscriber?.source || 'welcome_popup' },
    { at: enquiries.at(-1)?.created_at, source: 'contact' },
    { at: acquisition?.captured_at, source: acquisition?.entry_source },
  ])

  const timeline = buildTimeline({
    orders: orders || [],
    profile,
    subscriber,
    enquiries,
    emails,
    acquisition,
  })

  return Response.json({
    customer: {
      email: normalized,
      name: latest?.shipping_name || [profile?.first_name, profile?.last_name].filter(Boolean).join(' ') || enquiries[0]?.name || '',
      phone: profile?.phone || latest?.phone || '',
      user_id: userId,
      orders: (orders || []).length,
      paidOrders: paidOrdersList.length,
      spent: Math.round(spent * 100) / 100,
      firstOrder: earliestOrder?.created_at || null,
      lastOrder: latest?.created_at || null,
      firstSeenAt: firstEntry?.at || null,
      entrySource: firstEntry?.source || acquisition?.entry_source || null,
      enquiries: enquiries.length,
      hasAccount: !!userId,
      subscribed: !!subscriber && subscriber.status !== 'unsubscribed' && (subscriber.verified === true || subscriber.status === 'active'),
      acquisition: acquisition || null,
    },
    orders: orders || [],
    profile,
    addresses: addressesRes.data || [],
    // 订单上的收货地址也列出来（访客没有账户地址，只能从订单里看）
    shippingAddresses: dedupeAddresses(orders || []),
    subscriber,
    enquiries,
    emails,
    timeline,
  })
}

function dedupeAddresses(orders) {
  const seen = new Set()
  const out = []
  for (const o of orders) {
    const line = [o.shipping_line1, o.shipping_line2, o.shipping_city, o.shipping_state, o.shipping_postcode, o.shipping_country].filter(Boolean).join(', ')
    if (!line || seen.has(line)) continue
    seen.add(line)
    out.push({ name: o.shipping_name, line, last_used: o.created_at })
  }
  return out
}
