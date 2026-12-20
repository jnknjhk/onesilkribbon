// Only same-site account endpoints may receive an authentication token.
export async function accountRequest(path, user, { method = 'GET', body, signal, refreshSession } = {}) {
  if (!/^\/api\/user\/[a-z-]+$/.test(path)) throw new Error('Invalid account endpoint')
  const run = async (token) => {
    const headers = {}
    if (token) headers.Authorization = `Bearer ${token}`
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    return fetch(path, {
      method, headers, signal, credentials: 'same-origin', cache: 'no-store',
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    })
  }
  let response = await run(user?.accessToken)
  if (response.status === 401 && typeof refreshSession === 'function' && !signal?.aborted) {
    const refreshed = await refreshSession().catch(() => null)
    if (refreshed?.accessToken && refreshed.accessToken !== user?.accessToken && !signal?.aborted) {
      response = await run(refreshed.accessToken)
    }
  }
  if (!response.ok) {
    let message = response.status === 401
      ? 'Your session has expired. Please sign in again.'
      : 'We could not complete this request. Please try again.'
    if (response.status === 400 || response.status === 422) {
      try {
        const data = await response.json()
        if (typeof data?.error === 'string' && data.error.trim() && data.error.trim().length <= 160) {
          message = data.error.trim()
        }
      } catch {}
    }
    throw Object.assign(new Error(message), { status: response.status })
  }
  const data = await response.json()
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid account response')
  return data
}
