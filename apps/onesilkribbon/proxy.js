import { NextResponse } from 'next/server'
import { adminMiddleware } from './admin/middleware'
import { localeFromPathname } from './lib/request-locale'
import { createCspNonce, buildCspRequestHeaders, cspHeaderName, buildBaselineContentSecurityPolicy, shouldEmitNonceCspReportOnly } from './lib/csp'
import { publicOrigin } from './lib/public-origin'

const LANG_HEADER = 'x-osr-lang'
const NONCE_HEADER = 'x-nonce'
const CSP_REQUEST_HEADER = 'content-security-policy-report-only'
const CSP_PLAIN_HEADER = 'content-security-policy'
const CSP_RESPONSE_HEADER = 'Content-Security-Policy-Report-Only'
const CSP_ENFORCED_HEADER = 'Content-Security-Policy'
const OVERRIDE_HEADERS = 'x-middleware-override-headers'
const OVERRIDE_PREFIX = 'x-middleware-request-'

function isPassThrough(response) {
  return Boolean(response?.headers && typeof response.headers.get === 'function' &&
    response.headers.get('x-middleware-next') === '1')
}

function pathLocale(pathname) {
  if (typeof localeFromPathname === 'function') return localeFromPathname(pathname)
  const segment = String(pathname || '').split('/')[1] || ''
  return ['zh', 'de', 'fr', 'es', 'it', 'ja'].includes(segment) ? segment : ''
}

function requestHeaderNames(request) {
  const source = request?.headers
  const headers = new Headers()
  if (!source) return headers
  if (typeof source.forEach === 'function') {
    source.forEach((value, name) => headers.set(String(name).toLowerCase(), value))
  } else if (typeof source === 'object') {
    for (const [name, value] of Object.entries(source)) {
      if (value != null) headers.set(name.toLowerCase(), String(value))
    }
  }
  return headers
}

function isPageRequest(request) {
  const pathname = String(request?.nextUrl?.pathname || '')
  return pathname !== '/api' && !pathname.startsWith('/api/')
}

function cspRequestPolicy(nonce) {
  if (!nonce || typeof buildCspRequestHeaders !== 'function') return ''
  try {
    const dev = process.env.NODE_ENV === 'development'
    return buildCspRequestHeaders(nonce, { dev })?.value || ''
  } catch {
    return ''
  }
}

function cspBaselinePolicy() {
  if (typeof buildBaselineContentSecurityPolicy !== 'function') return ''
  try {
    const dev = process.env.NODE_ENV === 'development'
    return buildBaselineContentSecurityPolicy({ dev }) || ''
  } catch {
    return ''
  }
}

// Forward server-derived security headers to Server Components via Next's
// request override mechanism: the localized route locale, an enforced baseline
// CSP on every page, and a per-request CSP nonce/Report-Only policy only on
// dynamic (non-ISR) routes where the rendered HTML carries the matching nonce.
// Any client-supplied copies are always stripped.
function withRequestLanguage(request, response) {
  if (!isPassThrough(response)) return response
  const headers = response.headers
  if (typeof headers.set !== 'function' || typeof headers.delete !== 'function') return response

  const pathname = String(request?.nextUrl?.pathname || '')
  const lang = pathLocale(pathname)
  const page = isPageRequest(request)
  const baseline = page ? cspBaselinePolicy() : ''
  const emitNonce = page && (typeof shouldEmitNonceCspReportOnly === 'function' ? shouldEmitNonceCspReportOnly(pathname) : true)
  const nonce = emitNonce && typeof createCspNonce === 'function' ? createCspNonce() : ''
  const policy = emitNonce ? cspRequestPolicy(nonce) : ''

  const dynamic = new Map()
  if (lang) dynamic.set(LANG_HEADER, lang)
  if (nonce && policy) {
    dynamic.set(NONCE_HEADER, nonce)
    dynamic.set(CSP_REQUEST_HEADER, policy)
  }
  // Next reads Content-Security-Policy before Report-Only when extracting the
  // script nonce, so strip both client-supplied policy headers and only forward
  // the server-generated Report-Only policy below.
  const excluded = new Set([LANG_HEADER, NONCE_HEADER, CSP_REQUEST_HEADER, CSP_PLAIN_HEADER])
  const overrideValue = headers.get(OVERRIDE_HEADERS)
  if (overrideValue != null) {
    const names = overrideValue.split(',').map(name => name.trim().toLowerCase()).filter(Boolean)
    const kept = [...new Set(names)].filter(name => !excluded.has(name))
    for (const name of excluded) headers.delete(OVERRIDE_PREFIX + name)
    for (const [name, value] of dynamic) {
      kept.push(name)
      headers.set(OVERRIDE_PREFIX + name, value)
    }
    headers.set(OVERRIDE_HEADERS, kept.join(','))
  } else {
    // Next removes every request header that is not listed in the override
    // headers once one is present, so copy all incoming headers except the
    // untrusted security headers before adding server-derived values.
    const names = []
    const source = requestHeaderNames(request)
    source.forEach((value, name) => {
      if (excluded.has(name)) return
      names.push(name)
      headers.set(OVERRIDE_PREFIX + name, value)
    })
    for (const [name, value] of dynamic) {
      names.push(name)
      headers.set(OVERRIDE_PREFIX + name, value)
    }
    headers.set(OVERRIDE_HEADERS, names.join(','))
  }
  if (baseline) {
    headers.set(CSP_ENFORCED_HEADER, baseline)
  }
  if (policy) {
    headers.set(typeof cspHeaderName === 'function' ? cspHeaderName() : CSP_RESPONSE_HEADER, policy)
  }
  return response
}

// Next 16 的 Proxy 入口；鉴权逻辑在 admin/middleware.js。
export function proxy(request) {
  // This application does not use React Server Actions ('use server'). Reject
  // unsolicited Next-Action probe requests cleanly before Next.js logs noisy
  // invalid Server Reference ID errors.
  if (request?.headers?.get?.('next-action')) {
    return NextResponse.json(
      { error: 'Invalid request' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    )
  }
  const { pathname, searchParams } = request.nextUrl
  if (pathname === '/collections' && searchParams.get('q') === '{search_term_string}') {
    const base = typeof publicOrigin === 'function' ? publicOrigin(request) : request.url
    const destination = new URL(pathname + request.nextUrl.search, base)
    destination.searchParams.delete('q')
    return NextResponse.redirect(destination, 308)
  }
  const response = adminMiddleware(request)
  if (response && typeof response.then === 'function') {
    return response.then(result => withRequestLanguage(request, result))
  }
  return withRequestLanguage(request, response)
}

// 必须覆盖所有可能进入 route handler 的路径，不能只写 /admin 与 /api/admin：Proxy 要
// 对每个动态请求清掉伪造的管理员身份头，否则任何不在这里的路由一旦调用 verifyAdmin()，
// 就能被一个请求头冒充。非后台路径上 Proxy 只删头、不发网络请求。只排除到不了任何
// route handler 的静态资源前缀：_next 构建产物、public/images 与 storage 公共文件、
// favicon/robots/sitemap。不要按文件扩展名排除：动态路由会把 /api/admin/xxx.png 匹配进来。
export const config = {
  matcher: ['/((?!_next/static|_next/image|images/|storage/|favicon.ico|robots.txt|sitemap.xml).*)'],
}
