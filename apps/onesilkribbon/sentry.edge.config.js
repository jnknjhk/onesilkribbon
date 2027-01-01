import * as Sentry from '@sentry/nextjs'
import { telemetryPrivacyHooks } from './lib/telemetry-privacy'
import { resolveSentryDsn } from './lib/sentry-dsn'

Sentry.init({
  dsn: resolveSentryDsn(process.env.NEXT_PUBLIC_SENTRY_DSN),
  environment: process.env.NODE_ENV,
  enabled: process.env.NODE_ENV === 'production',
  sendDefaultPii: false,
  // Sentry v11 replaced sendDefaultPii with dataCollection (all enabled by default).
  dataCollection: {
    userInfo: false,
    cookies: false,
    httpHeaders: false,
    httpBodies: [],
    urlQueryParams: false,
    databaseQueryData: false,
  },
  ...telemetryPrivacyHooks,
  integrations: [Sentry.requestDataIntegration({
    include: { data: false, cookies: false, query_string: false, user: false, ip: false, headers: false },
  })],

  // Next 16 的 Proxy 默认跑在 Node.js runtime，会加载 sentry.server.config.js；
  // 这份 edge 配置只用于显式指定 edge runtime 的路由。Proxy 对每个请求都会运行
  // （为了清掉伪造的管理员身份头，见 proxy.js 和 admin/middleware.js），Sentry 又会
  // 自动给它包一层追踪，所以这里保持 0 采样，避免每个页面/图片/预取都多一条追踪。
  // 关掉追踪不影响错误上报：中间件里抛出的异常照样会发到 Sentry。
  tracesSampleRate: 0,
})
