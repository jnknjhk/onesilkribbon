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

export function saveCheckoutDraft(form) {
  sessionStorage.setItem(CHECKOUT_DRAFT_KEY, JSON.stringify({ form, expiresAt: Date.now() + 2 * 60 * 60 * 1000 }))
}

export function readCheckoutDraft() {
  const raw = sessionStorage.getItem(CHECKOUT_DRAFT_KEY)
  const draft = JSON.parse(raw || 'null')
  if (draft?.expiresAt > Date.now()) return draft.form
  if (raw) sessionStorage.removeItem(CHECKOUT_DRAFT_KEY)
  return null
}

export function takeCheckoutDraft() {
  const raw = sessionStorage.getItem(CHECKOUT_DRAFT_KEY)
  sessionStorage.removeItem(CHECKOUT_DRAFT_KEY)
  const draft = JSON.parse(raw || 'null')
  return draft?.expiresAt > Date.now() ? draft.form : null
}
