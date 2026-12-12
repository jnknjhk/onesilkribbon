const { test, expect } = require('@playwright/test')

// 不带授权码或退订凭证，检查第一跳，避免跟随错误地址。
for (const [path, status, target] of [
  ['/api/auth/callback', 307, '/login?error=no_code'],
  ['/api/unsubscribe', 302, '/unsubscribe?email=&token='],
]) {
  test(path + ' redirects on the public site', async ({ request, baseURL }) => {
    const response = await request.get(path, { maxRedirects: 0 })
    expect(response.status()).toBe(status)
    expect(response.headers().location).toBe(new URL(target, baseURL).href)
  })
}
