// 自托管 Node 生产进程内的弃单召回调度器（每 30 分钟检查一次）。
//
// 与 lib/retention-cleanup.js 保持一致：仅在常驻 Node 生产服务启用，
// next build、开发服务器、测试和 edge 运行时一律不启动。
// processAbandonedCheckouts() 内部使用原子数据库抢占，即使与外部 Cron（如 Vercel Cron）
// 同时存在，也不会向同一笔弃单重复发信。
import { createNodeScheduler, shouldStartNodeScheduler } from './node-scheduler.js'

export const ABANDONED_SCHEDULER_INTERVAL_MS = 30 * 60 * 1000
export const ABANDONED_SCHEDULER_INITIAL_DELAY_MS = 5 * 60 * 1000

export function shouldStartAbandonedCheckoutScheduler(env = process.env) {
  return shouldStartNodeScheduler(env, 'OSR_ABANDONED_SCHEDULER')
}

export async function runAbandonedCheckoutSweep({ limit = 25 } = {}) {
  const { processAbandonedCheckouts } = await import('./abandoned-checkout')
  return processAbandonedCheckouts({ limit })
}

let activeScheduler = null

export function startAbandonedCheckoutScheduler({
  env = process.env,
  run = runAbandonedCheckoutSweep,
  now = Date.now,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  logger = console,
  initialDelayMs = ABANDONED_SCHEDULER_INITIAL_DELAY_MS,
  intervalMs = ABANDONED_SCHEDULER_INTERVAL_MS,
} = {}) {
  if (!shouldStartAbandonedCheckoutScheduler(env)) return null
  if (activeScheduler) return activeScheduler

  const clampDelay = delay => Math.max(1000, Number(delay) || ABANDONED_SCHEDULER_INTERVAL_MS)
  activeScheduler = createNodeScheduler({
    run,
    initialDelay: () => clampDelay(initialDelayMs),
    nextDelay: () => clampDelay(intervalMs),
    logError: '[abandoned-checkout] scheduled sweep failed:',
    now,
    setTimer,
    clearTimer,
    logger,
    onStop: scheduler => { if (activeScheduler === scheduler) activeScheduler = null },
  })
  return activeScheduler
}

export function stopAbandonedCheckoutScheduler() {
  if (activeScheduler) activeScheduler.stop()
}
