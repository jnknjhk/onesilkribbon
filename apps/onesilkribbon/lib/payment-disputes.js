import { supabaseAdmin } from '@osr/core/lib/supabase'
import { escapeHtml } from '@osr/core/lib/escape-html'
import { OWNER_EMAIL, sendEmail } from '@/lib/email'
import { isResolvedDispute } from '@/lib/dispute-shapes'

export { mapPayPalDispute, mapStripeDispute } from '@/lib/dispute-shapes'

export async function recordPaymentDispute(input) {
  if (!input?.disputeId) throw new Error('Dispute id is required')
  if (!['stripe', 'paypal'].includes(input.provider)) throw new Error('Unknown dispute provider')

  const { data: existing, error } = await supabaseAdmin.from('payment_disputes')
    .select('id,status,order_number,payment_id,reason,amount_pence,currency,evidence_due_by,resolved_at')
    .eq('provider', input.provider).eq('dispute_id', input.disputeId)
    .maybeSingle()
  if (error) throw error

  // 支付平台不保证 webhook 顺序：已结案的争议不能被迟到/重放的“进行中”事件改回去。
  if (existing?.resolved_at && !isResolvedDispute(input.status)) {
    return { dispute: existing, created: false, previousStatus: existing.status, ignored: true }
  }

  const row = {
    provider: input.provider,
    dispute_id: input.disputeId,
    order_number: input.orderNumber || existing?.order_number || null,
    // 迟到的事件可能少字段；已有的金额/支付单号/原因不要被 null 覆盖。
    payment_id: input.paymentId || existing?.payment_id || null,
    status: input.status,
    reason: input.reason || existing?.reason || null,
    amount_pence: input.amountPence ?? existing?.amount_pence ?? null,
    currency: input.currency || existing?.currency || null,
    evidence_due_by: input.evidenceDueBy || existing?.evidence_due_by || null,
    updated_at: new Date().toISOString(),
    // 结案时间只写一次；重复的结案事件不会刷新它。
    resolved_at: isResolvedDispute(input.status)
      ? (existing?.resolved_at || new Date().toISOString())
      : null,
  }

  const { data, error: upsertError } = await supabaseAdmin.from('payment_disputes')
    .upsert(row, { onConflict: 'provider,dispute_id' })
    .select().single()
  if (upsertError) throw upsertError

  return { dispute: data, created: !existing, previousStatus: existing?.status || null }
}

function alertPayload(dispute) {
  return {
    provider: dispute.provider,
    disputeId: dispute.disputeId || dispute.dispute_id,
    orderNumber: dispute.orderNumber ?? dispute.order_number ?? null,
    status: dispute.status,
    reason: dispute.reason,
    amountPence: dispute.amountPence ?? dispute.amount_pence ?? null,
    currency: dispute.currency,
    evidenceDueBy: dispute.evidenceDueBy ?? dispute.evidence_due_by ?? null,
  }
}

export async function sendDisputeAlert(input) {
  const dispute = alertPayload(input)
  const curr = String(dispute.currency || 'GBP').toUpperCase()
  // Stripe sends TWD/HUF in 1/100 minor units (only JPY/KRW are zero-decimal);
  // PayPal treats JPY/TWD/HUF as zero-decimal.
  const zeroDecimal = dispute.provider === 'paypal'
    ? (curr === 'JPY' || curr === 'TWD' || curr === 'HUF')
    : (curr === 'JPY' || curr === 'KRW')
  const amount = dispute.amountPence != null
    ? (curr === 'GBP'
      ? `£${(dispute.amountPence / 100).toFixed(2)}`
      : `${curr} ${zeroDecimal ? Math.round(dispute.amountPence) : (dispute.amountPence / 100).toFixed(2)}`)
    : 'Amount not provided'
  const due = dispute.evidenceDueBy
    ? new Date(dispute.evidenceDueBy).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
    : 'Not provided'

  const html = `<!DOCTYPE html><html><body style="font-family:Georgia,serif;background:#F7F3EE;padding:24px;">
  <div style="max-width:560px;margin:0 auto;background:#fff;padding:32px;">
    <h1 style="font-size:18px;letter-spacing:.15em;text-transform:uppercase;color:#1C1714;">Payment dispute</h1>
    <p style="font-size:14px;color:#4a4039;line-height:1.8;">
      ${escapeHtml(dispute.provider === 'stripe' ? 'Stripe' : 'PayPal')} reported a dispute on
      ${dispute.orderNumber ? `order <strong>${escapeHtml(dispute.orderNumber)}</strong>` : 'an order'}.
    </p>
    <table style="font-size:13px;color:#4a4039;line-height:1.9;">
      <tr><td style="padding-right:16px;color:#9A8878;">Status</td><td>${escapeHtml(dispute.status)}</td></tr>
      <tr><td style="padding-right:16px;color:#9A8878;">Amount</td><td>${escapeHtml(amount)}</td></tr>
      <tr><td style="padding-right:16px;color:#9A8878;">Reason</td><td>${escapeHtml(dispute.reason || 'Not provided')}</td></tr>
      <tr><td style="padding-right:16px;color:#9A8878;">Evidence due</td><td>${escapeHtml(due)}</td></tr>
      <tr><td style="padding-right:16px;color:#9A8878;">Dispute ID</td><td>${escapeHtml(dispute.disputeId)}</td></tr>
    </table>
    <p style="font-size:13px;color:#4a4039;line-height:1.8;margin-top:24px;">
      Respond in the ${escapeHtml(dispute.provider === 'stripe' ? 'Stripe' : 'PayPal')} dashboard.
      <a href="https://onesilkribbon.com/admin/settings?tab=payment-recovery" style="color:#B89B6A;">Open payment recovery</a>
    </p>
  </div>
</body></html>`

  await sendEmail({
    to: OWNER_EMAIL,
    subject: `Payment dispute (${dispute.status})${dispute.orderNumber ? ' — ' + dispute.orderNumber : ''}`,
    html,
    kind: 'dispute_alert',
    orderNumber: dispute.orderNumber || null,
    deliveryKey: `dispute/${dispute.provider}/${dispute.disputeId}/${dispute.status}`,
  })
}

const ALERT_RETRY_MS = 10 * 60 * 1000

// Derive the notification state from the dispute's current status. A row that
// still says "sent" for an older status has no alert for the new one; a send
// claim that outlived its lease is retryable rather than "still sending".
export function disputeAlertState(row, now = Date.now()) {
  if (!row || row.alert_for_status == null || row.alert_for_status !== row.status) return 'pending'
  if (row.alert_status === 'sending') {
    const attempted = row.alert_attempted_at ? Date.parse(row.alert_attempted_at) : NaN
    return Number.isFinite(attempted) && attempted >= now - ALERT_RETRY_MS ? 'sending' : 'timed_out'
  }
  return ['pending', 'sent', 'failed'].includes(row.alert_status) ? row.alert_status : 'pending'
}

const missingAlertFunction = error =>
  ['PGRST202', '42883'].includes(error?.code) || /could not find the function/i.test(error?.message || '')

// Atomically claim one alert attempt for this dispute status. The claim id
// fences late results from an older attempt out of the current row.
async function claimDisputeAlert(provider, disputeId, status) {
  const { data, error } = await supabaseAdmin.rpc('claim_dispute_alert_v2', {
    p_provider: provider, p_dispute_id: disputeId, p_status: status,
  })
  if (!error) {
    if (data?.claimed !== true) return { claimed: false }
    return { claimed: true, claimId: data.claim_id || null }
  }
  if (!missingAlertFunction(error)) throw error

  // Older environments have the boolean claim function only.
  const legacy = await supabaseAdmin.rpc('claim_dispute_alert', {
    p_provider: provider, p_dispute_id: disputeId, p_status: status,
  })
  if (legacy.error) {
    if (missingAlertFunction(legacy.error)) return { claimed: true, claimId: null, legacy: true }
    throw legacy.error
  }
  return legacy.data === true ? { claimed: true, claimId: null } : { claimed: false }
}

async function markDisputeAlert(provider, disputeId, status, patch, claimId) {
  let query = supabaseAdmin.from('payment_disputes')
    .update({ ...patch, alert_for_status: status })
    .eq('provider', provider).eq('dispute_id', disputeId)
    .eq('alert_for_status', status).eq('alert_status', 'sending')
  if (claimId) query = query.eq('alert_claim_id', claimId)
  const { error } = await query
  if (error) throw error
}

async function deliverDisputeAlert(input) {
  const payload = alertPayload(input)
  const claim = await claimDisputeAlert(payload.provider, payload.disputeId, payload.status)
  if (!claim.claimed) return { sent: false, already: true }
  try {
    await sendDisputeAlert(payload)
    if (!claim.legacy) {
      await markDisputeAlert(payload.provider, payload.disputeId, payload.status, {
        alert_status: 'sent', alert_sent_at: new Date().toISOString(), alert_error: null,
      }, claim.claimId)
    }
    return { sent: true }
  } catch (err) {
    if (!claim.legacy) {
      try {
        await markDisputeAlert(payload.provider, payload.disputeId, payload.status, {
          alert_status: 'failed', alert_error: String(err?.message || err).slice(0, 500),
        }, claim.claimId)
      } catch (markError) {
        console.error('[payment-dispute] could not record alert failure', markError?.message)
      }
    }
    return { sent: false, error: err?.message || 'Alert failed' }
  }
}

// 记录争议并在新建/状态变化时提醒店主。提醒失败不能影响 webhook 的 2xx：
// 争议已经落库，后台能看到失败状态并重试；让支付平台无限重试反而会放大问题。
export async function recordAndNotifyDispute(input) {
  const result = await recordPaymentDispute(input)
  const changed = !result.ignored && (result.created || (result.previousStatus && result.previousStatus !== input.status))
  if (changed) {
    const payload = {
      ...input,
      provider: input.provider,
      disputeId: input.disputeId,
      orderNumber: input.orderNumber || result.dispute?.order_number || null,
    }
    const delivery = await deliverDisputeAlert(payload)
    if (delivery.error) console.error('[payment-dispute] owner alert failed', delivery.error)
  }
  return result
}

// Back-office retry for a pending/failed alert (or a new status whose delivery
// failed). Duplicate clicks/webhooks cannot send the same status twice.
export async function retryDisputeAlert(dispute) {
  if (!dispute?.provider || !dispute?.dispute_id || !dispute?.status) {
    throw new Error('Dispute alert identity is incomplete')
  }
  return deliverDisputeAlert(dispute)
}
