const BROWSER_KEY = 'osr-checkout-browser'
const REQUEST_KEY_TTL_MS = 24 * 60 * 60 * 1000
export const CHECKOUT_DRAFT_KEY = 'osr-checkout-return-details'

export async function checkoutRequestKey(material) {
  const getKey = async () => {
    let browserKey = localStorage.getItem(BROWSER_KEY)
    if (!browserKey) {
      browserKey = crypto.randomUUID()
      localStorage.setItem(BROWSER_KEY, browserKey)
    }
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(browserKey + material))
    const storageKey = 'osr-checkout-request-' + Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
    const raw = localStorage.getItem(storageKey)
    let requestKey = ''
    if (raw) {
      try {
        const parsed = JSON.parse(raw)
        if (parsed && typeof parsed === 'object' && typeof parsed.requestKey === 'string' && parsed.expiresAt > Date.now()) {
          requestKey = parsed.requestKey
        }
      } catch {
        // Legacy plain string format without TTL — rotate only if empty
        if (typeof raw === 'string' && raw.trim()) requestKey = raw
      }
    }
    if (!requestKey) {
      requestKey = crypto.randomUUID()
      localStorage.setItem(storageKey, JSON.stringify({ requestKey, expiresAt: Date.now() + REQUEST_KEY_TTL_MS }))
    }
    return { requestKey, storageKey }
  }
  return navigator.locks ? navigator.locks.request(BROWSER_KEY, getKey) : getKey()
}

export function clearCheckoutRequestKey(storageKey, expectedRequestKey) {
  if (!storageKey || !expectedRequestKey) return false
  try {
    const raw = localStorage.getItem(storageKey)
    if (!raw) return false
    if (raw === expectedRequestKey) {
      localStorage.removeItem(storageKey)
      return true
    }
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && parsed.requestKey === expectedRequestKey) {
      localStorage.removeItem(storageKey)
      return true
    }
  } catch {}
  return false
}

export function saveCheckoutDraft(form, userId = null) {
  sessionStorage.setItem(CHECKOUT_DRAFT_KEY, JSON.stringify({
    form,
    userId: userId || null,
    expiresAt: Date.now() + 2 * 60 * 60 * 1000,
  }))
}

export function clearCheckoutDraft() {
  try { sessionStorage.removeItem(CHECKOUT_DRAFT_KEY) } catch {}
}

export function readCheckoutDraft(userId = undefined) {
  const raw = sessionStorage.getItem(CHECKOUT_DRAFT_KEY)
  const draft = JSON.parse(raw || 'null')
  if (draft?.expiresAt > Date.now()) {
    if (userId !== undefined && draft.userId != null && draft.userId !== (userId || null)) {
      return null
    }
    return draft.form
  }
  if (raw) sessionStorage.removeItem(CHECKOUT_DRAFT_KEY)
  return null
}

export function takeCheckoutDraft(userId = undefined) {
  const raw = sessionStorage.getItem(CHECKOUT_DRAFT_KEY)
  const draft = JSON.parse(raw || 'null')
  if (draft?.expiresAt > Date.now() && userId !== undefined && draft.userId != null && draft.userId !== (userId || null)) {
    return null
  }
  sessionStorage.removeItem(CHECKOUT_DRAFT_KEY)
  return draft?.expiresAt > Date.now() ? draft.form : null
}
