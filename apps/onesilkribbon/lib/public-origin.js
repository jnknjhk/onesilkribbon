// VPS 上 request.url 可能指向 Next.js 的内部端口。只允许已配置的公开地址，
// 另外保留正式站的 www 别名，让浏览器在写入会话 Cookie 的同一域名继续访问。
export function publicOrigin(request) {
  const configured = process.env.NEXT_PUBLIC_SITE_URL
  if (!configured && process.env.NODE_ENV === 'development') return new URL(request.url).origin
  const origin = new URL(configured || 'https://onesilkribbon.com').origin
  if (origin === 'https://onesilkribbon.com' && request.headers.get('host')?.toLowerCase() === 'www.onesilkribbon.com') {
    return 'https://www.onesilkribbon.com'
  }
  return origin
}
