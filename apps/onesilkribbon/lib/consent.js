// Cookie 同意状态的单一事实来源。CookieBanner（写入）和 Analytics（读取）
// 必须对 key 和事件名达成一致，所以放在这里共享，避免两边各写一份字符串写错。

export const CONSENT_KEY = 'osr_cookie_consent'

// 同一标签页内 localStorage 的变化不会触发原生 storage 事件
//（那个只在"其他"标签页触发），所以自己派发一个事件通知本页。
export const CONSENT_EVENT = 'osr-consent-change'

// 同意记录的版本。Cookie/分析政策有实质变化时递增它，让旧记录被视为过期，
// 从而重新征询访客（横幅应使用 needsConsentPrompt() 决定是否出现）。
export const CONSENT_VERSION = 1

const VALID_VALUES = new Set(['accepted', 'declined'])

// 读取完整同意记录。兼容旧版本直接存的字符串 'accepted' / 'declined'，
// 将其归一化为没有时间戳和版本的记录，便于版本升级时识别为过期。
// localStorage 不可用或数据损坏时返回 null（fail closed）。
export function readConsent() {
  try {
    const raw = localStorage.getItem(CONSENT_KEY)
    if (!raw) return null
    let parsed = raw
    try { parsed = JSON.parse(raw) } catch {
      // Legacy plain string values such as 'accepted' are handled below.
    }
    if (typeof parsed === 'string') {
      return VALID_VALUES.has(parsed) ? { value: parsed, ts: null, version: null } : null
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    if (!VALID_VALUES.has(parsed.value)) return null
    return {
      value: parsed.value,
      ts: typeof parsed.ts === 'number' && Number.isFinite(parsed.ts) ? parsed.ts : null,
      version: typeof parsed.version === 'number' || typeof parsed.version === 'string' ? parsed.version : null,
    }
  } catch {
    return null
  }
}

// 读取同意状态。不传 expectedVersion 时保持旧有行为（任何 accepted 记录都算同意），
// 传入版本时只有同一版本的 accepted 记录才算有效，供需要版本失效语义的调用方使用。
export function hasConsented(expectedVersion) {
  const record = readConsent()
  if (!record || record.value !== 'accepted') return false
  if (expectedVersion !== undefined && expectedVersion !== null && record.version !== expectedVersion) return false
  return true
}

// 是否已有当前版本的有效选择（接受或拒绝均可）。用于横幅判断是否需要重新询问。
export function hasConsentChoice(expectedVersion = CONSENT_VERSION) {
  const record = readConsent()
  if (!record) return false
  if (expectedVersion !== undefined && expectedVersion !== null && record.version !== expectedVersion) return false
  return true
}

export function needsConsentPrompt(expectedVersion = CONSENT_VERSION) {
  return !hasConsentChoice(expectedVersion)
}

// 记录选择（带时间戳和版本）并立即通知本页监听者
export function setConsent(value, options = {}) {
  if (!VALID_VALUES.has(value)) return
  const version = options.version ?? CONSENT_VERSION
  const ts = Number.isFinite(options.ts) ? options.ts : Date.now()
  try {
    localStorage.setItem(CONSENT_KEY, JSON.stringify({ value, ts, version }))
  } catch {
    // 存不下就算了，横幅照常关闭，只是下次访问会再问一遍
  }
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(CONSENT_EVENT))
}
