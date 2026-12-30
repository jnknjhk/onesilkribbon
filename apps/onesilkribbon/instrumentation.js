// Initialize each runtime separately; never include the Node SDK in edge bundles.
import { captureRequestError } from '@sentry/nextjs'
export const onRequestError = captureRequestError
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    await import('./sentry.server.config')
    // 自托管 Node 生产服务的定时后台任务（隐私保留期清理 + 每 30 分钟弃单召回）。
    // next build、测试、开发和 edge 不启动；辅助函数内部还会再次校验运行环境并捕获错误。
    if (
      process.env.NODE_ENV === 'production' &&
      process.env.NEXT_PHASE !== 'phase-production-build'
    ) {
      if (String(process.env.OSR_RETENTION_SCHEDULER || '').trim().toLowerCase() !== 'off') {
        try {
          const { startRetentionScheduler } = await import('./lib/retention-cleanup')
          startRetentionScheduler()
        } catch (err) {
          console.error('[instrumentation] retention scheduler unavailable:', err?.message || err)
        }
      }
      if (String(process.env.OSR_ABANDONED_SCHEDULER || '').trim().toLowerCase() !== 'off') {
        try {
          const { startAbandonedCheckoutScheduler } = await import('./lib/abandoned-checkout-scheduler')
          startAbandonedCheckoutScheduler()
        } catch (err) {
          console.error('[instrumentation] abandoned-checkout scheduler unavailable:', err?.message || err)
        }
      }
    }
  }
  if (process.env.NEXT_RUNTIME === 'edge') {
    await import('./sentry.edge.config')
  }
}
