import * as Sentry from '@sentry/nextjs'
import { telemetryPrivacyHooks } from './lib/telemetry-privacy'
import { resolveSentryDsn } from './lib/sentry-dsn'

const MIDDLEWARE_TRACE_NAME = /^(?:middleware|proxy)(?:\s|$)/i

function isMiddlewareTrace(samplingContext) {
  const transactionContext = samplingContext?.transactionContext
  const names = [
    transactionContext?.name,
    samplingContext?.name,
    samplingContext?.attributes?.['next.span_name'],
  ]
  if (names.some(name => typeof name === 'string' && MIDDLEWARE_TRACE_NAME.test(name.trim()))) {
    return true
  }
  if (samplingContext?.attributes?.['next.span_type'] === 'Middleware.execute') return true
  const op = transactionContext?.op ?? samplingContext?.op ?? samplingContext?.attributes?.['sentry.op']
  return op === 'middleware'
}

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

  // 注意：tracesSampleRate/tracesSampler 管的是"性能追踪"的采样，不是错误。
  // 错误事件（captureException / captureMessage）始终全量上报，不受它们影响。
  // Next 16 的 Proxy 默认跑在 Node.js runtime，会加载这份配置并自动被 Sentry 包一层
  // 追踪（事务名形如 middleware <METHOD> 或 proxy <METHOD>）。Proxy 每个请求都会运行
  // （清掉伪造的管理员身份头），所以对它返回 0，避免为每个动态请求都发追踪；页面和
  // API 仍按 10% 采样。tracesSampleRate 也保留为默认值和采样器异常时的兜底。
  tracesSampleRate: 0.1,
  tracesSampler: samplingContext => {
    if (isMiddlewareTrace(samplingContext)) return 0
    const inherit = samplingContext?.inheritOrSampleWith
    return typeof inherit === 'function' ? inherit(0.1) : 0.1
  },
})
