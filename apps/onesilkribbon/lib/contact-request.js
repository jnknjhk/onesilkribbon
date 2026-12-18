export async function sendContactMessage(payload) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 15000)
  try {
    const response = await fetch('/api/contact', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    })
    let data = {}
    try {
      const contentType = response.headers?.get?.('content-type') || ''
      if (!contentType || contentType.includes('application/json')) {
        data = await response.json()
      }
    } catch {
      data = {}
    }
    return { ok: response.ok, data }
  } finally {
    clearTimeout(timeout)
  }
}
