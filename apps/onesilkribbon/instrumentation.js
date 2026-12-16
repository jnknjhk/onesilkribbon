// Initialize each runtime separately; never include the Node SDK in edge bundles.
import { captureRequestError } from '@sentry/nextjs'
export const onRequestError = captureRequestError
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    await import('./sentry.server.config')
    // 自托管 Node 生产服务的每日隐私保留期清理。next build、测试、开发和 edge 不启动；
    // 清理辅助函数内部还会再次校验运行环境，并捕获错误，避免影响服务启动。
    if (
      process.env.NODE_ENV === 'production' &&
      process.env.NEXT_PHASE !== 'phase-production-build' &&
      String(process.env.OSR_RETENTION_SCHEDULER || '').trim().toLowerCase() !== 'off'
    ) {
      try {
        const { startRetentionScheduler } = await import('./lib/retention-cleanup')
        startRetentionScheduler()
      } catch (err) {
        console.error('[instrumentation] retention scheduler unavailable:', err?.message || err)
      }
    }
  }
  if (process.env.NEXT_RUNTIME === 'edge') {
    await import('./sentry.edge.config')
  }
}
