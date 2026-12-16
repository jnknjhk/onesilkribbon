// 运营日志保留期清理与自托管 Node 生产进程内的每日调度。
//
// 数据库函数 admin_prune_operational_data 只允许 service_role 调用；后台维护按钮
// 和这里的定时器调用同一个 RPC。定时器只在长时间运行的 Node 生产服务里启用，
// next build、测试、开发和 edge 运行时都不会启动。运行结果不包含任何邮箱/token。

export const RETENTION_RPC = 'admin_prune_operational_data'

export const RETENTION_POLICY = Object.freeze({
  attemptsHours: 48,
  requestsDays: 30,
  emailSubjectMonths: 12,
  emailRecipientMonths: 24,
})

export const RETENTION_RUN_UTC = Object.freeze({ hour: 3, minute: 30 })

const DAY_MS = 24 * 60 * 60 * 1000
const BLOCKED_PHASES = new Set([
  'phase-production-build',
  'phase-development-server',
  'phase-test',
  'phase-export',
  'phase-info',
])

// 只有生产环境的 Node 运行时（next start 的常驻服务）才应该持有定时器。
// 构建（包括静态生成）、开发服务器、测试和 edge 运行时一律不启用。
export function shouldStartRetentionScheduler(env = process.env) {
  if (!env) return false
  if (env.NEXT_RUNTIME !== 'nodejs') return false
  if (env.NODE_ENV !== 'production') return false
  if (BLOCKED_PHASES.has(env.NEXT_PHASE)) return false
  if (String(env.OSR_RETENTION_SCHEDULER || '').trim().toLowerCase() === 'off') return false
  return true
}

// 下一次每日清理的等待毫秒数：固定 UTC 03:30（站点低峰），始终 > 0。
export function nextRetentionRunDelay(now = Date.now(), {
  hour = RETENTION_RUN_UTC.hour,
  minute = RETENTION_RUN_UTC.minute,
} = {}) {
  const current = now instanceof Date ? now.getTime() : Number(now)
  const date = new Date(current)
  const sameDay = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), hour, minute, 0, 0)
  const target = sameDay > current ? sameDay : sameDay + DAY_MS
  return target - current
}

async function resolveSupabase(supabase) {
  if (supabase) return supabase
  // 延迟加载，避免仅导入调度辅助函数时就要求 Supabase 环境变量（构建/测试安全）。
  const mod = await import('@osr/core/lib/supabase')
  return mod.supabaseAdmin
}

// 调用数据库清理 RPC。生产环境省略 p_now 使用数据库 now()；测试可传入固定时间。
export async function pruneOperationalData({ supabase, now } = {}) {
  const client = await resolveSupabase(supabase)
  const { data, error } = now
    ? await client.rpc(RETENTION_RPC, { p_now: now })
    : await client.rpc(RETENTION_RPC)
  if (error) throw error
  return data && typeof data === 'object' && !Array.isArray(data) ? data : {}
}

let activeScheduler = null

export function startRetentionScheduler({
  env = process.env,
  run = pruneOperationalData,
  now = Date.now,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  logger = console,
  hour = RETENTION_RUN_UTC.hour,
  minute = RETENTION_RUN_UTC.minute,
} = {}) {
  if (!shouldStartRetentionScheduler(env)) return null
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
        logger?.error?.('[retention-cleanup] operational log cleanup failed:', message)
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
    schedule()
    return execute()
  }

  function schedule() {
    if (stopped) return
    const delay = nextRetentionRunDelay(now(), { hour, minute })
    timer = setTimer(tick, delay)
    // 不让定时器阻止短命进程/CLI 退出；常驻 HTTP 服务本身会保持进程存活。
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
  schedule()
  return scheduler
}

export function stopRetentionScheduler() {
  if (activeScheduler) activeScheduler.stop()
}
