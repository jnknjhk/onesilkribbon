import { supabaseAdmin } from '@osr/core/lib/supabase'
import { AUTH_ATTR_COOKIE, deriveTrafficChannel, sanitizeAttribution } from '@/lib/attribution'

const VALID_ENTRIES = new Set([
  'welcome_popup',
  'home_newsletter',
  'newsletter_subscribers',
  'register',
  'checkout',
  'contact',
])

export function parseAuthAttributionCookie(request) {
  try {
    const cookieHeader = request?.headers?.get?.('cookie') || ''
    if (!cookieHeader) return null
    const match = cookieHeader
      .split(';')
      .map(part => part.trim())
      .find(part => part.startsWith(`${AUTH_ATTR_COOKIE}=`))
    if (!match) return null
    const raw = decodeURIComponent(match.slice(AUTH_ATTR_COOKIE.length + 1))
    if (!raw || raw.length > 2048) return null
    return sanitizeAttribution(JSON.parse(raw))
  } catch {
    return null
  }
}

// Best-effort, fail-safe acquisition recorder. Never throws and never blocks
// subscribe, contact, auth or checkout flows if the database RPC is unavailable.
export async function recordCustomerAcquisition({ email, entrySource, attribution, capturedAt } = {}) {
  try {
    const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : ''
    if (!normalizedEmail || normalizedEmail.length < 3 || normalizedEmail.length > 254 || !normalizedEmail.includes('@')) {
      return false
    }
    if (typeof supabaseAdmin?.rpc !== 'function') return false

    const entry = VALID_ENTRIES.has(entrySource) ? entrySource : 'checkout'
    const attr = sanitizeAttribution(attribution)
    const channel = deriveTrafficChannel(attr)
    const { error } = await supabaseAdmin.rpc('record_customer_acquisition', {
      p_email: normalizedEmail,
      p_entry_source: entry,
      p_channel: channel,
      p_utm_source: attr?.utm_source || null,
      p_utm_medium: attr?.utm_medium || null,
      p_utm_campaign: attr?.utm_campaign || null,
      p_utm_content: attr?.utm_content || null,
      p_utm_term: attr?.utm_term || null,
      p_referrer_host: attr?.referrer_host || null,
      p_landing_path: attr?.landing_path || null,
      p_captured_at: capturedAt || new Date().toISOString(),
    })
    if (error) {
      if (error.code !== 'PGRST202' && error.code !== '42883') {
        console.error('[acquisition] failed to record customer acquisition:', error.code || 'unknown')
      }
      return false
    }
    return true
  } catch {
    return false
  }
}
