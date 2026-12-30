// 自托管 Node 生产进程内的后台定时任务调度原语。
// 仅在常驻 Node 生产服务（next start）启用，next build、开发服务器、测试和 edge
// 运行时一律不启动；定时器自动 unref() 以免阻塞短命 CLI 进程退出。

const BLOCKED_PHASES = new Set([
  'phase-production-build',
  'phase-development-server',
  'phase-test',
  'phase-export',
  'phase-info',
])

export function shouldStartNodeScheduler(env, toggleVar) {
  if (!env) return false
  if (env.NEXT_RUNTIME !== 'nodejs') return false
  if (env.NODE_ENV !== 'production') return false
  if (BLOCKED_PHASES.has(env.NEXT_PHASE)) return false
  if (toggleVar && String(env[toggleVar] || '').trim().toLowerCase() === 'off') return false
  return true
}

export function createNodeScheduler({
  run,
  nextDelay,
  initialDelay,
  logError,
  now = Date.now,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  logger = console,
  onStop,
}) {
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
        logger?.error?.(logError, message)
        return { ok: false, error }
      }
    })()
    try {
      return await inFlight
    } finally {
      inFlight = null
    }
  }

  function schedule(delay) {
    if (stopped) return
    timer = setTimer(tick, delay)
    if (timer && typeof timer.unref === 'function') timer.unref()
  }

  async function tick() {
    if (stopped) return
    schedule(nextDelay())
    return execute()
  }

  const scheduler = {
    async runNow() { return execute() },
    stop() {
      stopped = true
      if (timer) clearTimer(timer)
      timer = null
      onStop?.(scheduler)
    },
    get running() { return Boolean(inFlight) },
    get lastRun() { return lastRun },
  }

  schedule(typeof initialDelay === 'function' ? initialDelay() : nextDelay())
  return scheduler
}
