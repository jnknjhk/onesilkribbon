const { test } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { spawn, spawnSync } = require('node:child_process')

const root = path.resolve(__dirname, '..')
const sha256 = buffer => crypto.createHash('sha256').update(buffer).digest('hex')
const EMPTY = Buffer.from('[]')

function legacyManifest(overrides = {}) {
  return {
    formatVersion: 1,
    createdAt: '2026-12-01T00:00:00Z',
    tables: [{ name: 'orders', rows: 0, sha256: sha256(EMPTY) }],
    ...overrides,
  }
}

function writeBackup(t, manifest, files = { 'orders.json': EMPTY }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'osr-review2-g5-restore-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest))
  for (const [name, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name), content)
  }
  return dir
}

function runRestore(dir, target, args = []) {
  return spawnSync(process.execPath, [
    path.join(root, 'scripts', 'restore-import.mjs'), '--dir', dir, ...args,
  ], {
    cwd: root,
    env: {
      ...process.env,
      NEXT_PUBLIC_SUPABASE_URL: target,
      SUPABASE_SERVICE_KEY: 'test-only-key',
    },
    encoding: 'utf8',
    timeout: 15000,
  })
}

function runRestoreAsync(dir, target, args = []) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [
      path.join(root, 'scripts', 'restore-import.mjs'), '--dir', dir, ...args,
    ], {
      cwd: root,
      env: {
        ...process.env,
        NEXT_PUBLIC_SUPABASE_URL: target,
        SUPABASE_SERVICE_KEY: 'test-only-key',
      },
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', chunk => { stdout += chunk })
    child.stderr.on('data', chunk => { stderr += chunk })
    child.on('close', status => resolve({ status, stdout, stderr }))
  })
}

function startEmptySupabase() {
  return new Promise(resolve => {
    const requests = []
    const server = http.createServer((req, res) => {
      requests.push({ method: req.method, url: req.url })
      if (req.url.startsWith('/rest/v1/')) {
        res.writeHead(200, { 'content-type': 'application/json', 'content-range': '*/0' })
        res.end(req.method === 'HEAD' ? undefined : '[]')
        return
      }
      res.writeHead(404, { 'content-type': 'application/json' })
      res.end('{}')
    })
    server.listen(0, '127.0.0.1', () => resolve({ server, requests }))
  })
}

test('unknown or unparseable source origin requires target confirmation for non-local targets only', async () => {
  const {
    restoreEnvironment, restoreEnvironmentError, requiresTargetOriginConfirmation,
  } = await import('../scripts/restore-import.mjs')

  for (const manifest of [
    {},
    { supabaseUrl: '' },
    { supabaseUrl: '   ' },
    { supabaseUrl: 'not a url' },
    { supabaseUrl: '://broken' },
    { supabaseUrl: 123 },
  ]) {
    const toProduction = restoreEnvironment(manifest, 'https://onesilkribbon.com')
    assert.equal(toProduction.sourceOrigin, null)
    assert.equal(toProduction.sameProject, false)
    assert.equal(toProduction.crossEnvironment, false)
    // No --cross-environment flag error: unknown origin is handled by typed target confirmation.
    assert.equal(restoreEnvironmentError(toProduction, {}), null)
    for (const target of [
      'https://onesilkribbon.com',
      'https://www.onesilkribbon.com',
      'https://prod.supabase.co',
      'https://hosted.supabase.co',
      'http://10.0.0.5:54321',
    ]) {
      const environment = restoreEnvironment(manifest, target)
      assert.equal(requiresTargetOriginConfirmation(environment), true, `${JSON.stringify(manifest)} -> ${target}`)
    }
    for (const target of [
      'http://localhost:54321',
      'http://127.0.0.1:54321',
      'http://[::1]:54321',
    ]) {
      const environment = restoreEnvironment(manifest, target)
      assert.equal(requiresTargetOriginConfirmation(environment), false, `${JSON.stringify(manifest)} -> ${target}`)
    }
  }

  // Unparseable target fails safe by requiring confirmation.
  assert.equal(
    requiresTargetOriginConfirmation(restoreEnvironment({}, 'not a target url')),
    true
  )

  // A valid source with an unparseable target still fails safe.
  assert.equal(
    requiresTargetOriginConfirmation(restoreEnvironment({ supabaseUrl: 'https://staging.supabase.co' }, 'not a target url')),
    true
  )
  // Trailing-dot production FQDNs must not bypass production detection.
  assert.equal(
    requiresTargetOriginConfirmation(restoreEnvironment({ supabaseUrl: 'https://onesilkribbon.com.' }, 'http://127.0.0.1:54321')),
    true
  )
  assert.equal(
    requiresTargetOriginConfirmation(restoreEnvironment({ supabaseUrl: 'https://staging.supabase.co' }, 'https://onesilkribbon.com.')),
    true
  )

  // Existing same-environment and cross-environment classifications stay unchanged.
  const same = restoreEnvironment({ supabaseUrl: 'https://same.supabase.co' }, 'https://same.supabase.co')
  assert.equal(requiresTargetOriginConfirmation(same), false)
  const localCross = restoreEnvironment({ supabaseUrl: 'http://localhost:54321' }, 'http://127.0.0.1:54322')
  assert.equal(localCross.crossEnvironment, true)
  assert.equal(requiresTargetOriginConfirmation(localCross), false)
  const hostedCross = restoreEnvironment({ supabaseUrl: 'https://staging.supabase.co' }, 'https://prod.supabase.co')
  assert.equal(hostedCross.crossEnvironment, true)
  assert.equal(requiresTargetOriginConfirmation(hostedCross), true)
  const productionSource = restoreEnvironment({ supabaseUrl: 'https://onesilkribbon.com' }, 'http://127.0.0.1:54321')
  assert.equal(productionSource.crossEnvironment, true)
  assert.equal(requiresTargetOriginConfirmation(productionSource), true)
})

test('legacy manifest without supabaseUrl refuses non-TTY apply to production or hosted targets before network', async t => {
  const manifest = legacyManifest()
  const cases = [
    ['https://onesilkribbon.com', ['--apply', '--yes', '--force']],
    ['https://www.onesilkribbon.com', ['--apply', '--yes', '--force']],
    ['https://prod.supabase.co', ['--apply', '--yes', '--force']],
    ['https://prod.supabase.co', ['--apply', '--yes', '--force', '--cross-environment']],
  ]
  for (const [target, args] of cases) {
    const dir = writeBackup(t, manifest)
    const result = runRestore(dir, target, args)
    assert.equal(result.error, undefined, `should fail fast without network: ${result.error}`)
    assert.notEqual(result.status, 0, `${target} ${args.join(' ')}`)
    assert.match(result.stderr, /备份来源环境未知/)
    assert.match(result.stderr, /非本地或生产环境/)
    assert.match(result.stderr, /交互终端/)
    assert.match(result.stderr, /目标项目地址/)
    assert.doesNotMatch(result.stderr, /fetch failed|ENOTFOUND|ECONNREFUSED|EAI_AGAIN/)
    assert.doesNotMatch(result.stdout, /恢复完成/)
  }

  // Unparseable supabaseUrl is treated the same as missing.
  const invalidDir = writeBackup(t, legacyManifest({ supabaseUrl: 'not a url' }))
  const invalid = runRestore(invalidDir, 'https://hosted.supabase.co', ['--apply', '--yes', '--force'])
  assert.equal(invalid.error, undefined)
  assert.notEqual(invalid.status, 0)
  assert.match(invalid.stderr, /备份来源环境未知/)
  assert.match(invalid.stderr, /交互终端/)
})

test('legacy manifest dry-run and local-target apply stay safe without confirmation', async t => {
  const manifest = legacyManifest()

  // Dry-run against production only validates files and does not require confirmation.
  const dryRunDir = writeBackup(t, manifest)
  const dryRun = runRestore(dryRunDir, 'https://onesilkribbon.com')
  assert.equal(dryRun.status, 0, dryRun.stderr)
  assert.match(dryRun.stdout, /备份来源: 未知/)
  assert.match(dryRun.stdout, /dry-run 完成/)

  // Local target applies without typed confirmation and reaches the local Supabase API.
  const { server, requests } = await startEmptySupabase()
  t.after(() => server.close())
  const localTarget = `http://127.0.0.1:${server.address().port}`
  const localDir = writeBackup(t, manifest)
  const applied = await runRestoreAsync(localDir, localTarget, ['--apply', '--yes'])
  assert.equal(applied.status, 0, applied.stderr)
  assert.match(applied.stdout, /恢复完成/)
  assert.ok(requests.some(request => request.url.startsWith('/rest/v1/')), 'local apply should query the local Supabase API')
})
