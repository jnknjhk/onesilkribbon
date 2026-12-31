import { supabaseAdmin } from '@osr/core/lib/supabase'
import { sendAbandonedCheckoutEmail } from '@/lib/email'
import { normalizeEmail, prepareUnsubscribeLinks } from '@/lib/unsubscribe'

export const ABANDONED_MIN_AGE_HOURS = 2
export const ABANDONED_MAX_AGE_HOURS = 48
export const ABANDONED_COOLDOWN_HOURS = 72
const ERASED_EMAIL = 'deleted-customer@invalid'
const AUTO_EXPIRED_CANCEL_RE = /(?:过期|expired|abandoned|timeout|已取消未付款结账)/i

export function isEligibleAbandonedStatus(order) {
  if (!order) return false
  if (order.status === 'pending') return true
  if (order.status !== 'cancelled') return false
  // Only include unpaid-cancelled checkouts that expired naturally (e.g. Stripe
  // 45-min checkout expiry or PayPal hold expiry), never admin-cancelled orders.
  const reason = String(order.cancel_reason || '').trim()
  return !reason || AUTO_EXPIRED_CANCEL_RE.test(reason)
}

export function isEligibleEmail(email) {
  const normalized = normalizeEmail(email)
  return Boolean(normalized && normalized !== ERASED_EMAIL && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized))
}

export function filterEligibleAbandonedOrders({
  pendingOrders = [],
  paidOrders = [],
  recentRemindedOrders = [],
  suppressedEmails = new Set(),
  unsubscribedEmails = new Set(),
}) {
  const latestPaidByEmail = new Map()
  for (const row of paidOrders) {
    const email = normalizeEmail(row.customer_email)
    const ts = new Date(row.paid_at || row.created_at).getTime()
    if (!email || !Number.isFinite(ts)) continue
    if (!latestPaidByEmail.has(email) || ts > latestPaidByEmail.get(email)) {
      latestPaidByEmail.set(email, ts)
    }
  }

  const recentReminded = new Set(recentRemindedOrders.map(row => normalizeEmail(row.customer_email)).filter(Boolean))

  // Sort newest pending order per email first so each customer receives at most
  // one reminder for their latest abandoned basket.
  const sorted = [...pendingOrders].sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
  const seenEmail = new Set()
  const eligible = []

  for (const order of sorted) {
    const email = normalizeEmail(order.customer_email)
    if (!isEligibleEmail(email)) continue
    if (seenEmail.has(email)) continue
    if (suppressedEmails.has(email) || unsubscribedEmails.has(email)) continue
    if (recentReminded.has(email)) continue
    const orderTs = new Date(order.created_at).getTime()
    const paidTs = latestPaidByEmail.get(email)
    if (paidTs != null && Number.isFinite(orderTs) && paidTs >= orderTs) continue
    seenEmail.add(email)
    eligible.push(order)
  }

  return eligible
}

export async function findEligibleAbandonedCheckouts({
  now = new Date(),
  minAgeHours = ABANDONED_MIN_AGE_HOURS,
  maxAgeHours = ABANDONED_MAX_AGE_HOURS,
  limit = 25,
} = {}) {
  const nowMs = now instanceof Date ? now.getTime() : Date.now()
  const maxCreatedAt = new Date(nowMs - minAgeHours * 3600000).toISOString()
  const minCreatedAt = new Date(nowMs - maxAgeHours * 3600000).toISOString()
  const cooldownSince = new Date(nowMs - ABANDONED_COOLDOWN_HOURS * 3600000).toISOString()

  // Stripe Checkout sessions expire after 45 min and transition to 'cancelled'
  // (with paid_at IS NULL). Include both still-pending and naturally expired
  // unpaid-cancelled checkouts, while excluding manually cancelled orders and
  // pending Stripe async payments (SEPA/bank/Konbini).
  const candidateLimit = Math.max(1, Math.min(200, limit * 4))
  const selectCols = 'id, order_number, customer_email, shipping_name, total_gbp, settlement_currency, settlement_total, fx_rate_snapshot, payment_method, status, cancel_reason, created_at'
  let { data: pending, error: pendingError } = await supabaseAdmin
    .from('orders')
    .select(selectCols)
    .in('status', ['pending', 'cancelled'])
    .is('paid_at', null)
    .is('abandoned_reminder_sent_at', null)
    .is('async_payment_submitted_at', null)
    .gte('created_at', minCreatedAt)
    .lte('created_at', maxCreatedAt)
    .order('created_at', { ascending: false })
    .limit(candidateLimit)
  if (pendingError && (pendingError.code === '42703' || pendingError.code === 'PGRST204')) {
    // Graceful fallback before the async_payment_submitted_at migration runs.
    ;({ data: pending, error: pendingError } = await supabaseAdmin
      .from('orders')
      .select(selectCols)
      .in('status', ['pending', 'cancelled'])
      .is('paid_at', null)
      .is('abandoned_reminder_sent_at', null)
      .gte('created_at', minCreatedAt)
      .lte('created_at', maxCreatedAt)
      .order('created_at', { ascending: false })
      .limit(candidateLimit))
  }
  if (pendingError) throw pendingError

  const rows = (pending || []).filter(row => isEligibleEmail(row.customer_email) && isEligibleAbandonedStatus(row))
  if (rows.length === 0) return []

  const emails = [...new Set(rows.map(row => normalizeEmail(row.customer_email)))]
  const rawEmails = [...new Set([...emails, ...rows.map(row => String(row.customer_email || '').trim()).filter(Boolean)])]

  const readOrderExclusions = async () => {
    if (typeof supabaseAdmin?.rpc === 'function') {
      const rpcRes = await supabaseAdmin.rpc('abandoned_checkout_exclusions', {
        p_emails: emails,
        p_paid_since: minCreatedAt,
        p_cooldown_since: cooldownSince,
      })
      if (!rpcRes.error && rpcRes.data && typeof rpcRes.data === 'object') {
        return {
          paidOrders: Array.isArray(rpcRes.data.paidOrders) ? rpcRes.data.paidOrders : [],
          recentRemindedOrders: Array.isArray(rpcRes.data.recentRemindedOrders) ? rpcRes.data.recentRemindedOrders : [],
        }
      }
      if (rpcRes.error && rpcRes.error.code !== 'PGRST202' && rpcRes.error.code !== '42883') {
        throw rpcRes.error
      }
    }
    const [paidRes, remindedRes] = await Promise.all([
      supabaseAdmin
        .from('orders')
        .select('customer_email, created_at, paid_at')
        .in('customer_email', rawEmails)
        .not('paid_at', 'is', null)
        .gte('paid_at', minCreatedAt),
      supabaseAdmin
        .from('orders')
        .select('customer_email')
        .in('customer_email', rawEmails)
        .gte('abandoned_reminder_sent_at', cooldownSince),
    ])
    if (paidRes.error) throw paidRes.error
    if (remindedRes.error) throw remindedRes.error
    return {
      paidOrders: paidRes.data || [],
      recentRemindedOrders: remindedRes.data || [],
    }
  }

  const [orderExclusions, suppressedRes, unsubRes] = await Promise.all([
    readOrderExclusions(),
    supabaseAdmin
      .from('email_suppressions')
      .select('email')
      .in('email', emails),
    supabaseAdmin
      .from('subscribers')
      .select('email')
      .eq('status', 'unsubscribed')
      .in('email', emails),
  ])

  // Fail closed on exclusion query errors so a transient DB failure can never
  // send marketing reminders to unsubscribed, suppressed, paid, or cooled-down customers.
  if (unsubRes.error) throw unsubRes.error
  if (suppressedRes.error && suppressedRes.error.code !== 'PGRST205' && suppressedRes.error.code !== '42P01') {
    throw suppressedRes.error
  }

  const suppressedEmails = new Set((suppressedRes.error ? [] : (suppressedRes.data || [])).map(r => normalizeEmail(r.email)))
  const unsubscribedEmails = new Set((unsubRes.data || []).map(r => normalizeEmail(r.email)))

  const eligible = filterEligibleAbandonedOrders({
    pendingOrders: rows,
    paidOrders: orderExclusions.paidOrders,
    recentRemindedOrders: orderExclusions.recentRemindedOrders,
    suppressedEmails,
    unsubscribedEmails,
  })

  return eligible.slice(0, limit)
}

export async function processAbandonedCheckouts({
  now = new Date(),
  limit = 25,
  dryRun = false,
  orderId = null,
} = {}) {
  let candidates = await findEligibleAbandonedCheckouts({ now, limit })
  if (orderId) {
    candidates = candidates.filter(order => order.id === orderId)
  }
  if (dryRun || candidates.length === 0) {
    return { eligible: candidates.length, sent: 0, skipped: 0, failed: 0, orders: candidates }
  }

  let sent = 0
  let skipped = 0
  let failed = 0
  const results = []

  for (const order of candidates) {
    // Atomically claim the order before emailing so concurrent triggers never
    // send duplicate abandoned-checkout emails.
    const claimedAt = new Date().toISOString()
    let { data: claimed, error: claimError } = await supabaseAdmin
      .from('orders')
      .update({ abandoned_reminder_sent_at: claimedAt })
      .eq('id', order.id)
      .in('status', ['pending', 'cancelled'])
      .is('paid_at', null)
      .is('abandoned_reminder_sent_at', null)
      .is('async_payment_submitted_at', null)
      .select('id')
      .maybeSingle()
    if (claimError && (claimError.code === '42703' || claimError.code === 'PGRST204')) {
      ;({ data: claimed, error: claimError } = await supabaseAdmin
        .from('orders')
        .update({ abandoned_reminder_sent_at: claimedAt })
        .eq('id', order.id)
        .in('status', ['pending', 'cancelled'])
        .is('paid_at', null)
        .is('abandoned_reminder_sent_at', null)
        .select('id')
        .maybeSingle())
    }

    if (claimError || !claimed) {
      skipped += 1
      continue
    }

    try {
      const [{ data: items }, unsub] = await Promise.all([
        supabaseAdmin
          .from('order_items')
          .select('product_id, product_name, sku_description, unit_price_gbp, quantity')
          .eq('order_id', order.id),
        prepareUnsubscribeLinks(order.customer_email),
      ])

      let resumeHref = '/collections'
      const firstProductId = (items || []).find(item => item.product_id)?.product_id
      if (firstProductId) {
        const { data: prod } = await supabaseAdmin
          .from('products')
          .select('collection, slug')
          .eq('id', firstProductId)
          .eq('is_active', true)
          .maybeSingle()
        if (prod?.collection && prod?.slug) {
          resumeHref = `/collections/${prod.collection}/${prod.slug}`
        }
      }

      await sendAbandonedCheckoutEmail({
        order,
        items: items || [],
        unsubscribeUrl: unsub.pageUrl,
        headers: unsub.headers,
        resumeHref,
      })
      sent += 1
      results.push({ order_number: order.order_number, status: 'sent' })
    } catch (err) {
      // Roll back the claim stamp so a transient mail outage does not permanently
      // suppress the reminder for this abandoned checkout.
      try {
        await supabaseAdmin
          .from('orders')
          .update({ abandoned_reminder_sent_at: null })
          .eq('id', order.id)
          .eq('abandoned_reminder_sent_at', claimedAt)
      } catch {}
      failed += 1
      results.push({ order_number: order.order_number, status: 'failed', error: err?.message || 'send failed' })
    }
  }

  return { eligible: candidates.length, sent, skipped, failed, results }
}
