import { hasConsented } from '@/lib/consent'

export const SESSION_ATTR_KEY = 'osr_acquisition_v1'
export const PERSISTED_ATTR_KEY = 'osr_acquisition_first_v1'
export const AUTH_ATTR_COOKIE = 'osr_auth_attr'
const PERSISTED_TTL_MS = 30 * 24 * 60 * 60 * 1000

const PRIVATE_PREFIXES = [
  '/admin', '/admin-login', '/account', '/auth', '/login',
  '/checkout', '/order-confirmed', '/track-order', '/unsubscribe', '/api',
]

const IGNORED_REFERRER_HOSTS = new Set([
  'onesilkribbon.com',
  'localhost',
  '127.0.0.1',
  'checkout.stripe.com',
  'js.stripe.com',
  'paypal.com',
  'sandbox.paypal.com',
  'accounts.google.com',
])

const HOST_ALIASES = [
  { match: /(^|\.)google\.[a-z.]+$/i, channel: 'google' },
  { match: /(^|\.)g\.co$/i, channel: 'google' },
  { match: /(^|\.)instagram\.com$/i, channel: 'instagram' },
  { match: /(^|\.)pinterest\.[a-z.]+$/i, channel: 'pinterest' },
  { match: /(^|\.)pin\.it$/i, channel: 'pinterest' },
  { match: /(^|\.)tiktok\.com$/i, channel: 'tiktok' },
  { match: /(^|\.)facebook\.com$/i, channel: 'facebook' },
  { match: /(^|\.)fb\.com$/i, channel: 'facebook' },
  { match: /(^|\.)bing\.com$/i, channel: 'bing' },
  { match: /(^|\.)duckduckgo\.com$/i, channel: 'search' },
  { match: /(^|\.)yahoo\.com$/i, channel: 'search' },
  { match: /(^|\.)ecosia\.org$/i, channel: 'search' },
  { match: /(^|\.)youtube\.com$/i, channel: 'youtube' },
  { match: /(^|\.)youtu\.be$/i, channel: 'youtube' },
  { match: /(^|\.)reddit\.com$/i, channel: 'reddit' },
  { match: /(^|\.)etsy\.com$/i, channel: 'etsy' },
]

export const ENTRY_SOURCES = [
  { value: 'welcome_popup', label: '欢迎弹窗', tone: 'brand' },
  { value: 'home_newsletter', label: '首页订阅', tone: 'info' },
  { value: 'register', label: '注册账号', tone: 'brand' },
  { value: 'checkout', label: '直接下单', tone: 'success' },
  { value: 'contact', label: '联系留言', tone: 'warning' },
  { value: 'newsletter_subscribers', label: '早期订阅', tone: 'neutral' },
  { value: 'unsubscribe', label: '退订记录', tone: 'neutral' },
]

export const TRAFFIC_CHANNELS = [
  { value: 'google', label: 'Google 搜索' },
  { value: 'google_ads', label: 'Google 广告' },
  { value: 'instagram', label: 'Instagram' },
  { value: 'pinterest', label: 'Pinterest' },
  { value: 'tiktok', label: 'TikTok' },
  { value: 'facebook', label: 'Facebook' },
  { value: 'youtube', label: 'YouTube' },
  { value: 'bing', label: 'Bing' },
  { value: 'search', label: '其他搜索' },
  { value: 'email', label: '邮件链接' },
  { value: 'paid', label: '付费广告' },
  { value: 'etsy', label: 'Etsy' },
  { value: 'reddit', label: 'Reddit' },
  { value: 'referral', label: '外部引荐' },
  { value: 'direct', label: '直接访问' },
]

const ENTRY_LABEL_MAP = Object.fromEntries(ENTRY_SOURCES.map(x => [x.value, x]))
const CHANNEL_LABEL_MAP = Object.fromEntries(TRAFFIC_CHANNELS.map(x => [x.value, x.label]))

export function entrySourceMeta(value) {
  return ENTRY_LABEL_MAP[value] || { value: value || '', label: value || '未知', tone: 'neutral' }
}

export function trafficChannelLabel(value) {
  if (!value) return '历史未记录'
  return CHANNEL_LABEL_MAP[value] || value
}

function cleanText(value, max = 100) {
  if (typeof value !== 'string') return null
  const cleaned = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max)
  return cleaned || null
}

export function normalizeReferrerHost(raw) {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  let host = trimmed
  if (/^https?:\/\//i.test(trimmed)) {
    try { host = new URL(trimmed).hostname } catch { return null }
  }
  host = host.toLowerCase().replace(/^www\./, '').replace(/\.$/, '')
  if (!host || host.length > 120 || !/^[a-z0-9.-]+$/.test(host) || !host.includes('.')) {
    return null
  }
  if (IGNORED_REFERRER_HOSTS.has(host) || host.endsWith('.onesilkribbon.com')) {
    return null
  }
  return host
}

export function normalizeLandingPath(raw) {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  let pathname = trimmed
  if (/^https?:\/\//i.test(trimmed)) {
    try { pathname = new URL(trimmed).pathname } catch { return null }
  }
  pathname = pathname.split(/[?#]/)[0].trim()
  if (!pathname.startsWith('/')) return null
  return pathname.replace(/[\u0000-\u001f\u007f]+/g, '').slice(0, 200) || '/'
}

export function sanitizeAttribution(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const out = {
    utm_source: cleanText(raw.utm_source, 100),
    utm_medium: cleanText(raw.utm_medium, 100),
    utm_campaign: cleanText(raw.utm_campaign, 120),
    utm_content: cleanText(raw.utm_content, 120),
    utm_term: cleanText(raw.utm_term, 120),
    referrer_host: normalizeReferrerHost(raw.referrer_host || raw.referrer),
    landing_path: normalizeLandingPath(raw.landing_path),
  }
  const hasAny = Object.values(out).some(Boolean)
  return hasAny ? out : null
}

const PAID_MEDIUM_RE = /^(cpc|ppc|paid|paid_social|paid-social|paidsocial|display|ad|ads|shopping|pmax)$/i

export function deriveTrafficChannel(raw) {
  const attr = sanitizeAttribution(raw)
  if (!attr) return 'direct'
  const src = (attr.utm_source || '').toLowerCase()
  const med = (attr.utm_medium || '').toLowerCase()
  const host = (attr.referrer_host || '').toLowerCase()
  const isPaid = PAID_MEDIUM_RE.test(med)

  if (med === 'email' || /^(email|newsletter|resend|klaviyo|mailchimp)$/.test(src)) return 'email'
  if (/google|adwords|gads/.test(src)) return isPaid ? 'google_ads' : 'google'
  if (/^(ig|insta|instagram)$/.test(src) || src.includes('instagram')) return 'instagram'
  if (/^(pin|pinterest)$/.test(src) || src.includes('pinterest')) return 'pinterest'
  if (/^(tt|tiktok)$/.test(src) || src.includes('tiktok')) return 'tiktok'
  if (/^(fb|facebook|meta)$/.test(src) || src.includes('facebook')) return 'facebook'
  if (/^(yt|youtube)$/.test(src) || src.includes('youtube')) return 'youtube'
  if (/^bing$/.test(src)) return isPaid ? 'paid' : 'bing'
  if (/^etsy$/.test(src)) return 'etsy'
  if (/^reddit$/.test(src)) return 'reddit'

  if (host) {
    for (const rule of HOST_ALIASES) {
      if (rule.match.test(host)) {
        if (rule.channel === 'google' && isPaid) return 'google_ads'
        return rule.channel
      }
    }
  }

  if (isPaid) return 'paid'
  if (src || host) return 'referral'
  return 'direct'
}

export function hasExternalAttribution(attr) {
  if (!attr) return false
  return Boolean(attr.utm_source || attr.utm_medium || attr.utm_campaign || attr.referrer_host)
}

function isPrivatePath(pathname) {
  return PRIVATE_PREFIXES.some(prefix => pathname === prefix || pathname.startsWith(prefix + '/'))
}

let memoryAttribution = null

function parseStored(raw, { checkExpiry = false } = {}) {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return null
    if (checkExpiry && typeof parsed.ts === 'number' && Date.now() - parsed.ts > PERSISTED_TTL_MS) {
      return null
    }
    return sanitizeAttribution(parsed)
  } catch {
    return null
  }
}

function readFromPage() {
  if (typeof window === 'undefined') return null
  const pathname = window.location?.pathname || '/'
  if (isPrivatePath(pathname)) return null
  const params = new URLSearchParams(window.location?.search || '')
  let utm_source = cleanText(params.get('utm_source'), 100)
  let utm_medium = cleanText(params.get('utm_medium'), 100)
  const utm_campaign = cleanText(params.get('utm_campaign'), 120)
  const utm_content = cleanText(params.get('utm_content'), 120)
  const utm_term = cleanText(params.get('utm_term'), 120)

  // Map click-IDs to source/medium without storing any raw tracking ID.
  if (!utm_source) {
    if (params.has('gclid') || params.has('gbraid') || params.has('wbraid')) {
      utm_source = 'google'
      utm_medium = utm_medium || 'cpc'
    } else if (params.has('fbclid')) {
      utm_source = 'facebook'
      utm_medium = utm_medium || 'paid_social'
    } else if (params.has('ttclid')) {
      utm_source = 'tiktok'
      utm_medium = utm_medium || 'paid_social'
    } else if (params.has('epik')) {
      utm_source = 'pinterest'
      utm_medium = utm_medium || 'paid_social'
    } else if (params.has('msclkid')) {
      utm_source = 'bing'
      utm_medium = utm_medium || 'cpc'
    }
  }

  const referrer_host = normalizeReferrerHost(typeof document !== 'undefined' ? document.referrer : '')
  const landing_path = normalizeLandingPath(pathname) || '/'
  return sanitizeAttribution({
    utm_source, utm_medium, utm_campaign, utm_content, utm_term, referrer_host, landing_path,
  })
}

function mergeAttribution(existing, incoming) {
  if (!existing) return incoming
  if (!incoming) return existing
  // Keep original first-touch external attribution; only upgrade a bare direct
  // visit if a later link in the same session brings real external attribution.
  if (hasExternalAttribution(existing)) return existing
  if (hasExternalAttribution(incoming)) return incoming
  return existing
}

export function syncAttributionConsent() {
  if (typeof window === 'undefined') return
  try {
    if (!hasConsented()) {
      localStorage.removeItem(PERSISTED_ATTR_KEY)
    } else {
      const current = readAttribution()
      if (current) {
        const existingPersisted = parseStored(localStorage.getItem(PERSISTED_ATTR_KEY), { checkExpiry: true })
        const merged = mergeAttribution(existingPersisted, current)
        if (merged) {
          localStorage.setItem(PERSISTED_ATTR_KEY, JSON.stringify({ ...merged, ts: Date.now() }))
        }
      }
    }
  } catch { /* storage unavailable */ }
}

export function captureAttribution() {
  if (typeof window === 'undefined') return null
  const incoming = readFromPage()
  let sessionExisting = null
  try {
    sessionExisting = parseStored(sessionStorage.getItem(SESSION_ATTR_KEY))
  } catch {}
  let persistedExisting = null
  try {
    if (hasConsented()) {
      persistedExisting = parseStored(localStorage.getItem(PERSISTED_ATTR_KEY), { checkExpiry: true })
    }
  } catch {}

  const bestExisting = mergeAttribution(persistedExisting, mergeAttribution(sessionExisting, memoryAttribution))
  const merged = mergeAttribution(bestExisting, incoming)
  if (!merged) return null

  memoryAttribution = merged
  try {
    sessionStorage.setItem(SESSION_ATTR_KEY, JSON.stringify(merged))
  } catch {}
  try {
    if (hasConsented()) {
      const nextPersisted = mergeAttribution(persistedExisting, merged)
      localStorage.setItem(PERSISTED_ATTR_KEY, JSON.stringify({ ...nextPersisted, ts: Date.now() }))
    }
  } catch {}
  return merged
}

export function readAttribution() {
  if (typeof window === 'undefined') return null
  try {
    if (hasConsented()) {
      const persisted = parseStored(localStorage.getItem(PERSISTED_ATTR_KEY), { checkExpiry: true })
      if (persisted && hasExternalAttribution(persisted)) return persisted
    }
  } catch {}
  try {
    const session = parseStored(sessionStorage.getItem(SESSION_ATTR_KEY))
    if (session) return session
  } catch {}
  if (memoryAttribution) return memoryAttribution
  return captureAttribution()
}

export function stashAuthAttributionCookie() {
  if (typeof document === 'undefined' || typeof window === 'undefined') return
  const attr = readAttribution()
  if (!attr) return
  try {
    const value = encodeURIComponent(JSON.stringify(attr))
    const secure = window.location.protocol === 'https:' ? '; Secure' : ''
    document.cookie = `${AUTH_ATTR_COOKIE}=${value}; Max-Age=600; Path=/api/auth/callback; SameSite=Lax${secure}`
  } catch {}
}
