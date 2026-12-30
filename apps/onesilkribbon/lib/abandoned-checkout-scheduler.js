// 自托管 Node 生产进程内的弃单召回调度器（每 30 分钟检查一次）。
//
// 与 lib/retention-cleanup.js 保持一致：仅在常驻 Node 生产服务启用，
// next build、开发服务器、测试和 edge 运行时一律不启动。
// processAbandonedCheckouts() 内部使用原子数据库抢占，即使与外部 Cron（如 Vercel Cron）
// 同时存在，也不会向同一笔弃单重复发信。

export const ABANDONED_SCHEDULER_INTERVAL_MS = 30 * 60 * 1000
export const ABANDONED_SCHEDULER_INITIAL_DELAY_MS = 5 * 60 * 1000

const BLOCKED_PHASES = new Set([
  'phase-production-build',
  'phase-development-server',
  'phase-test',
  'phase-export',
  'phase-info',
])

export function shouldStartAbandonedCheckoutScheduler(env = process.env) {
  if (!env) return false
  if (env.NEXT_RUNTIME !== 'nodejs') return false
  if (env.NODE_ENV !== 'production') return false
  if (BLOCKED_PHASES.has(env.NEXT_PHASE)) return false
  if (String(env.OSR_ABANDONED_SCHEDULER || '').trim().toLowerCase() === 'off') return false
  return true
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

  let timer = null
  let stopped = false
  let inFlight = null
  let lastRun = null

  const execute = async () => {
    if (stopped) return { skipped: true, reason: 'stopped' }
    if (inFlight) return { skipped: true, reason: 'in-flight' }
    inFlight = (async () => {
      try {
        const result = await run()
        lastRun = { at: new Date(now()).toISOString(), ok: true, result }
        return { ok: true, result }
      } catch (error) {
        const message = error?.message || String(error)
        lastRun = { at: new Date(now()).toISOString(), ok: false, error: message }
        logger?.error?.('[abandoned-checkout] scheduled sweep failed:', message)
        return { ok: false, error }
      }
    })()
    try {
      return await inFlight
    } finally {
      inFlight = null
    }
  }

  async function tick() {
    if (stopped) return
    schedule(intervalMs)
    return execute()
  }

  function schedule(delay) {
    if (stopped) return
    timer = setTimer(tick, Math.max(1000, Number(delay) || ABANDONED_SCHEDULER_INTERVAL_MS))
    if (timer && typeof timer.unref === 'function') timer.unref()
  }

  const scheduler = {
    async runNow() { return execute() },
    stop() {
      stopped = true
      if (timer) clearTimer(timer)
      timer = null
      if (activeScheduler === scheduler) activeScheduler = null
    },
    get running() { return Boolean(inFlight) },
    get lastRun() { return lastRun },
  }

  activeScheduler = scheduler
  schedule(initialDelayMs)
  return scheduler
}

export function stopAbandonedCheckoutScheduler() {
  if (activeScheduler) activeScheduler.stop()
}
