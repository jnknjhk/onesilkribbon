import { NextResponse } from 'next/server'
import { adminMiddleware } from './admin/middleware'

// Next 16 的 Proxy 入口；鉴权逻辑在 admin/middleware.js。
export function proxy(request) {
  const { pathname, searchParams } = request.nextUrl
  if (pathname === '/collections' && searchParams.get('q') === '{search_term_string}') {
    const destination = new URL(request.url)
    destination.searchParams.delete('q')
    return NextResponse.redirect(destination, 308)
  }
  return adminMiddleware(request)
}

// 必须覆盖所有可能进入 route handler 的路径，不能只写 /admin 与 /api/admin：Proxy 要
// 对每个动态请求清掉伪造的管理员身份头，否则任何不在这里的路由一旦调用 verifyAdmin()，
// 就能被一个请求头冒充。非后台路径上 Proxy 只删头、不发网络请求。只排除到不了任何
// route handler 的静态资源前缀：_next 构建产物、public/images 与 storage 公共文件、
// favicon/robots/sitemap。不要按文件扩展名排除：动态路由会把 /api/admin/xxx.png 匹配进来。
export const config = {
  matcher: ['/((?!_next/static|_next/image|images/|storage/|favicon.ico|robots.txt|sitemap.xml).*)'],
}
