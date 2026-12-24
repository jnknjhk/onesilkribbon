// 全站两个订阅入口（首页 Newsletter 区块 + 欢迎弹窗）共用同一套提交逻辑，
// 保证校验标准、请求格式一致，各自只负责自己的 UI 展示。
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function isValidEmail(email) {
  return EMAIL_RE.test((email || '').trim())
}

// source 标识订阅来自哪个入口，便于后台区分统计
export async function subscribeEmail(email, source, attribution = null) {
  const trimmed = (email || '').trim()
  if (!isValidEmail(trimmed)) {
    return { ok: false, error: 'Please enter a valid email address' }
  }
  try {
    const payload = attribution ? { email: trimmed, source, attribution } : { email: trimmed, source }
    const res = await fetch('/api/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    const data = await res.json()
    if (!res.ok) return { ok: false, error: data.error || 'Something went wrong' }
    // 服务端不暴露地址是否已验证，因此不存在 already 状态。
    return { ok: true }
  } catch {
    return { ok: false, error: 'Something went wrong, please try again' }
  }
}
