const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const schedulerSource = read('lib/node-scheduler.js')
const helperSource = read('lib/retention-cleanup.js')

function loadRetentionHelper() {
  const shared = new Function(
    schedulerSource.replace(/^export (?=const |function |async function)/gm, '')
      + ';return { shouldStartNodeScheduler, createNodeScheduler }'
  )()
  const source = helperSource
    .replace(/^import .*$/gm, '')
    .replace(/^export (?=const |function |async function)/gm, '')
  return new Function('shouldStartNodeScheduler', 'createNodeScheduler', source + `;return {
    RETENTION_RPC, RETENTION_POLICY, RETENTION_RUN_UTC,
    shouldStartRetentionScheduler, nextRetentionRunDelay, pruneOperationalData,
    startRetentionScheduler, stopRetentionScheduler
  }`)(shared.shouldStartNodeScheduler, shared.createNodeScheduler)
}

const PROD_NODE = { NEXT_RUNTIME: 'nodejs', NODE_ENV: 'production' }

test('scheduler guard only enables a long-running production Node server', () => {
  const h = loadRetentionHelper()
  assert.equal(h.shouldStartRetentionScheduler(PROD_NODE), true)
  assert.equal(h.shouldStartRetentionScheduler({ ...PROD_NODE, NEXT_PHASE: 'phase-production-server' }), true)

  for (const env of [
    { NEXT_RUNTIME: 'edge', NODE_ENV: 'production' },
    { NEXT_RUNTIME: 'nodejs', NODE_ENV: 'development' },
    { NEXT_RUNTIME: 'nodejs', NODE_ENV: 'test' },
    { NEXT_RUNTIME: 'nodejs' },
    { NODE_ENV: 'production' },
    { NEXT_RUNTIME: 'nodejs', NODE_ENV: 'production', NEXT_PHASE: 'phase-production-build' },
    { NEXT_RUNTIME: 'nodejs', NODE_ENV: 'production', NEXT_PHASE: 'phase-test' },
    { NEXT_RUNTIME: 'nodejs', NODE_ENV: 'production', NEXT_PHASE: 'phase-development-server' },
    { NEXT_RUNTIME: 'nodejs', NODE_ENV: 'production', OSR_RETENTION_SCHEDULER: 'off' },
  ]) {
    assert.equal(h.shouldStartRetentionScheduler(env), false, JSON.stringify(env))
  }
  assert.equal(h.shouldStartRetentionScheduler(null), false)
})

test('daily run delay targets 03:30 UTC and is always positive', () => {
  const h = loadRetentionHelper()
  const hour = 60 * 60 * 1000
  assert.equal(h.nextRetentionRunDelay(Date.UTC(2026, 11, 18, 1, 27, 0)), (2 * 60 + 3) * 60 * 1000)
  assert.equal(h.nextRetentionRunDelay(Date.UTC(2026, 11, 18, 4, 0, 0)), 23.5 * hour)
  assert.equal(h.nextRetentionRunDelay(new Date(Date.UTC(2026, 11, 18, 3, 0, 0))), 0.5 * hour)
  // Exactly at the target waits for the next day instead of zero-delay loops.
  assert.equal(h.nextRetentionRunDelay(Date.UTC(2026, 11, 18, 3, 30, 0)), 24 * hour)
})

test('pruneOperationalData calls the cleanup RPC with optional p_now and propagates errors', async () => {
  const h = loadRetentionHelper()
  const calls = []
  const supabase = {
    rpc: async (...args) => {
      calls.push(args)
      return { data: { attemptsDeleted: 2, requestsDeleted: 3, emailSubjectsCleared: 4, emailRecipientsRedacted: 1 }, error: null }
    },
  }
  assert.deepEqual(await h.pruneOperationalData({ supabase }), {
    attemptsDeleted: 2,
    requestsDeleted: 3,
    emailSubjectsCleared: 4,
    emailRecipientsRedacted: 1,
  })
  assert.deepEqual(calls, [['admin_prune_operational_data']])
  await h.pruneOperationalData({ supabase, now: '2026-12-18T12:00:00.000Z' })
  assert.deepEqual(calls[1], ['admin_prune_operational_data', { p_now: '2026-12-18T12:00:00.000Z' }])
  assert.deepEqual(await h.pruneOperationalData({ supabase: { rpc: async () => ({ data: null, error: null }) } }), {})
  await assert.rejects(
    h.pruneOperationalData({ supabase: { rpc: async () => ({ data: null, error: new Error('db down') }) } }),
    /db down/
  )
})

test('scheduler guards, starts once, unrefs, serializes runs and catches failures', async () => {
  const h = loadRetentionHelper()
  let timers = []
  const cleared = []
  const errors = []
  const scheduled = []
  const setTimer = (fn, delay) => {
    const timer = { fn, delay, unrefed: false, unref() { this.unrefed = true } }
    timers.push(timer)
    scheduled.push(delay)
    return timer
  }
  const clearTimer = timer => { cleared.push(timer) }
  const logger = { error: (...args) => errors.push(args.join(' ')) }
  let now = Date.UTC(2026, 11, 18, 1, 0, 0)
  const runCalls = []
  let release = null
  let shouldFail = false
  const run = async () => {
    runCalls.push(now)
    if (runCalls.length === 1) await new Promise(resolve => { release = resolve })
    if (shouldFail) throw new Error('database offline')
    return { attemptsDeleted: 1 }
  }

  // Blocked environments never create a timer.
  for (const env of [
    { NEXT_RUNTIME: 'edge', NODE_ENV: 'production' },
    { NEXT_RUNTIME: 'nodejs', NODE_ENV: 'test' },
    { NEXT_RUNTIME: 'nodejs', NODE_ENV: 'production', NEXT_PHASE: 'phase-production-build' },
  ]) {
    assert.equal(h.startRetentionScheduler({ env, run, now: () => now, setTimer, clearTimer, logger }), null)
  }
  assert.equal(timers.length, 0)

  const scheduler = h.startRetentionScheduler({
    env: PROD_NODE, run, now: () => now, setTimer, clearTimer, logger,
  })
  assert.ok(scheduler)
  assert.equal(timers.length, 1)
  assert.equal(timers[0].delay, 2.5 * 60 * 60 * 1000)
  assert.equal(timers[0].unrefed, true)

  // Calling start again reuses the active timer instead of creating duplicates.
  assert.equal(h.startRetentionScheduler({ env: PROD_NODE, run, now: () => now, setTimer, clearTimer, logger }), scheduler)
  assert.equal(timers.length, 1)

  // First daily tick starts one run and schedules the next day even while in flight.
  now = Date.UTC(2026, 11, 18, 3, 30, 0)
  const tickPromise = timers[0].fn()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(scheduler.running, true)
  assert.equal(runCalls.length, 1)
  assert.equal(timers.length, 2)
  assert.equal(timers[1].delay, 24 * 60 * 60 * 1000)
  assert.equal(timers[1].unrefed, true)

  // Overlapping runNow is skipped rather than invoking the RPC twice.
  assert.deepEqual(await scheduler.runNow(), { skipped: true, reason: 'in-flight' })
  assert.equal(runCalls.length, 1)

  release()
  const tickResult = await tickPromise
  assert.equal(tickResult.ok, true)
  assert.equal(scheduler.running, false)
  assert.equal(scheduler.lastRun.ok, true)
  assert.deepEqual(scheduler.lastRun.result, { attemptsDeleted: 1 })

  // Failures are logged and caught; a later manual run still succeeds.
  shouldFail = true
  const failed = await scheduler.runNow()
  assert.equal(failed.ok, false)
  assert.match(errors.join(' '), /database offline/)
  assert.equal(scheduler.lastRun.ok, false)
  shouldFail = false
  const succeeded = await scheduler.runNow()
  assert.equal(succeeded.ok, true)
  assert.deepEqual(succeeded.result, { attemptsDeleted: 1 })

  // Stop clears the pending timer and allows a fresh scheduler to start later.
  const lastBeforeStop = scheduler.lastRun
  scheduler.stop()
  assert.ok(cleared.includes(timers[1]))
  assert.equal(lastBeforeStop.ok, true)
  const next = h.startRetentionScheduler({ env: PROD_NODE, run, now: () => now, setTimer, clearTimer, logger })
  assert.ok(next)
  assert.notEqual(next, scheduler)
  assert.equal(timers.length, 3)
  next.stop()
  assert.ok(cleared.includes(timers[2]))
})

test('instrumentation starts the retention scheduler only for production Node, never edge/build/test', async () => {
  // Dynamic imports are replaced by bindings so the register function can be exercised directly.
  const source = read('instrumentation.js')
    .replace(/^import .*$/gm, '')
    .replace(/^export /gm, '')
    .replace("await import('./sentry.server.config')", 'await sentryRegister()')
    .replace("await import('./sentry.edge.config')", 'await edgeRegister()')
    .replace("await import('./lib/retention-cleanup')", 'await retentionModule')
    .replace("await import('./lib/abandoned-checkout-scheduler')", 'await abandonedModule')
  const run = async (env, { retentionImportFails = false, abandonedImportFails = false } = {}) => {
    const calls = { sentry: 0, edge: 0, retention: 0, abandoned: 0, errors: [] }
    const console = { error: (...args) => calls.errors.push(args.join(' ')) }
    const sentryRegister = async () => { calls.sentry++ }
    const edgeRegister = async () => { calls.edge++ }
    const retentionModule = retentionImportFails
      ? Promise.reject(new Error('missing retention chunk'))
      : { startRetentionScheduler: () => { calls.retention++ } }
    const abandonedModule = abandonedImportFails
      ? Promise.reject(new Error('missing abandoned chunk'))
      : { startAbandonedCheckoutScheduler: () => { calls.abandoned++ } }
    const module = new Function('process', 'captureRequestError', 'sentryRegister', 'edgeRegister', 'retentionModule', 'abandonedModule', 'console',
      source + '; return { register, onRequestError }')(
      { env }, () => {}, sentryRegister, edgeRegister, retentionModule, abandonedModule, console
    )
    await module.register()
    return calls
  }
  assert.deepEqual(await run({ NEXT_RUNTIME: 'nodejs', NODE_ENV: 'production' }), { sentry: 1, edge: 0, retention: 1, abandoned: 1, errors: [] })
  assert.deepEqual(await run({ NEXT_RUNTIME: 'nodejs', NODE_ENV: 'development' }), { sentry: 1, edge: 0, retention: 0, abandoned: 0, errors: [] })
  assert.deepEqual(await run({ NEXT_RUNTIME: 'nodejs', NODE_ENV: 'test' }), { sentry: 1, edge: 0, retention: 0, abandoned: 0, errors: [] })
  assert.deepEqual(await run({ NEXT_RUNTIME: 'nodejs', NODE_ENV: 'production', NEXT_PHASE: 'phase-production-build' }), { sentry: 1, edge: 0, retention: 0, abandoned: 0, errors: [] })
  assert.deepEqual(await run({ NEXT_RUNTIME: 'nodejs', NODE_ENV: 'production', OSR_RETENTION_SCHEDULER: 'off' }), { sentry: 1, edge: 0, retention: 0, abandoned: 1, errors: [] })
  assert.deepEqual(await run({ NEXT_RUNTIME: 'nodejs', NODE_ENV: 'production', OSR_ABANDONED_SCHEDULER: 'off' }), { sentry: 1, edge: 0, retention: 1, abandoned: 0, errors: [] })
  assert.deepEqual(await run({ NEXT_RUNTIME: 'edge', NODE_ENV: 'production' }), { sentry: 0, edge: 1, retention: 0, abandoned: 0, errors: [] })
  const failed = await run({ NEXT_RUNTIME: 'nodejs', NODE_ENV: 'production' }, { retentionImportFails: true })
  assert.equal(failed.sentry, 1)
  assert.equal(failed.retention, 0)
  assert.equal(failed.abandoned, 1)
  assert.match(failed.errors.join(' '), /retention scheduler unavailable/)
})
