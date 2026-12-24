const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { spawn, spawnSync } = require('node:child_process')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')

function startMockSupabase(filesByDir) {
  return new Promise(resolve => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1')
      if (url.pathname.startsWith('/rest/v1/')) {
        res.writeHead(200, { 'content-type': 'application/json', 'content-range': '*/0' })
        res.end('[]')
        return
      }
      if (url.pathname.startsWith('/storage/v1/object/list/')) {
        let body = ''
        req.on('data', chunk => { body += chunk })
        req.on('end', () => {
          const bucket = decodeURIComponent(url.pathname.slice('/storage/v1/object/list/'.length))
          let payload = {}
          try { payload = JSON.parse(body || '{}') } catch { /* empty body */ }
          const prefix = payload.prefix || ''
          const all = [...(filesByDir.get(`${bucket}:${prefix}`) || [])].sort()
          const offset = payload.offset || 0
          const limit = payload.limit || 1000
          const items = all.slice(offset, offset + limit)
            .map(name => ({ name, id: 'file-id', metadata: { size: 1 } }))
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify(items))
        })
        return
      }
      res.writeHead(404, { 'content-type': 'application/json' })
      res.end('{}')
    })
    server.listen(0, '127.0.0.1', () => resolve(server))
  })
}

function spawnVerify(url) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [
      path.join(root, 'scripts', 'backfill-display-images.mjs'), '--verify',
    ], {
      cwd: root,
      env: {
        ...process.env,
        NEXT_PUBLIC_SUPABASE_URL: url,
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

test('backfill --verify exits 1 when variants are missing and 0 when all variants exist', async t => {
  const manifest = JSON.parse(read('lib/display-image-manifest.json'))
  const { storageObject } = await import('../scripts/display-image-sources.mjs')
  const { DISPLAY_IMAGE_WIDTHS, displayVariant } = await import('../lib/display-image-settings.mjs')
  const filesByDir = new Map()
  for (const base of Object.values(manifest)) {
    if (typeof base !== 'string' || base.startsWith('/')) continue
    const object = storageObject(base)
    assert.ok(object, `manifest value should be a storage URL: ${base}`)
    for (const width of DISPLAY_IMAGE_WIDTHS) {
      const variant = displayVariant(object.path, width)
      const slash = variant.lastIndexOf('/')
      const dir = slash === -1 ? '' : variant.slice(0, slash)
      const name = slash === -1 ? variant : variant.slice(slash + 1)
      const key = `${object.bucket}:${dir}`
      if (!filesByDir.has(key)) filesByDir.set(key, new Set())
      filesByDir.get(key).add(name)
    }
  }

  const completeServer = await startMockSupabase(filesByDir)
  t.after(() => completeServer.close())
  const complete = await spawnVerify(`http://127.0.0.1:${completeServer.address().port}`)
  assert.equal(complete.status, 0, complete.stderr)
  assert.match(complete.stdout, /"missing":0/)

  const emptyServer = await startMockSupabase(new Map())
  t.after(() => emptyServer.close())
  const missing = await spawnVerify(`http://127.0.0.1:${emptyServer.address().port}`)
  assert.equal(missing.status, 1, missing.stderr)
  assert.match(missing.stdout, /"missing":\d+/)
  assert.doesNotMatch(missing.stdout, /"missing":0/)
})

function resolveSupabaseUrlFixture(tmpDir, envOverrides = {}) {
  const configPath = path.join(root, 'playwright.config.js')
  const env = { ...process.env, E2E_BASE_URL: '', E2E_ALLOW_PRODUCTION: '1' }
  delete env.NEXT_PUBLIC_SUPABASE_URL
  Object.assign(env, envOverrides)
  const script = `
    const config = require(${JSON.stringify(configPath)});
    const { configuredSupabaseUrl, isLocalSupabaseUrl } = config.__testEnvGuard;
    const url = configuredSupabaseUrl(process.env, process.argv[1]);
    console.log(JSON.stringify({ url, local: !url || isLocalSupabaseUrl(url) }));
  `
  const result = spawnSync(process.execPath, ['-e', script, tmpDir], {
    cwd: root, env, encoding: 'utf8',
  })
  assert.equal(result.status, 0, result.stderr)
  return JSON.parse(result.stdout.trim())
}

test('Playwright env guard follows next dev env precedence including .env.development files', t => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'osr-pw-env-'))
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }))
  const write = (file, contents) => fs.writeFileSync(path.join(tmpDir, file), contents)
  const remove = file => fs.rmSync(path.join(tmpDir, file), { force: true })

  write('.env', 'NEXT_PUBLIC_SUPABASE_URL=http://localhost:5432\n')
  write('.env.development', '# dev\nexport NEXT_PUBLIC_SUPABASE_URL="https://dev.supabase.co"\n')
  write('.env.local', "NEXT_PUBLIC_SUPABASE_URL='https://local.supabase.co' # local\n")
  write('.env.development.local', 'NEXT_PUBLIC_SUPABASE_URL=https://devlocal.supabase.co\n')

  assert.deepEqual(resolveSupabaseUrlFixture(tmpDir), { url: 'https://devlocal.supabase.co', local: false })
  remove('.env.development.local')
  assert.deepEqual(resolveSupabaseUrlFixture(tmpDir), { url: 'https://local.supabase.co', local: false })
  remove('.env.local')
  assert.deepEqual(resolveSupabaseUrlFixture(tmpDir), { url: 'https://dev.supabase.co', local: false })
  remove('.env.development')
  assert.deepEqual(resolveSupabaseUrlFixture(tmpDir), { url: 'http://localhost:5432', local: true })
  remove('.env')
  assert.deepEqual(resolveSupabaseUrlFixture(tmpDir), { url: '', local: true })
  // Explicit process env always wins over env files.
  write('.env.development', 'NEXT_PUBLIC_SUPABASE_URL=https://dev.supabase.co\n')
  assert.deepEqual(
    resolveSupabaseUrlFixture(tmpDir, { NEXT_PUBLIC_SUPABASE_URL: 'https://env.supabase.co' }),
    { url: 'https://env.supabase.co', local: false }
  )
  // Unquoted trailing comments are stripped.
  write('.env.development', 'NEXT_PUBLIC_SUPABASE_URL=https://commented.supabase.co # comment\n')
  remove('.env.development.local')
  assert.deepEqual(
    resolveSupabaseUrlFixture(tmpDir), { url: 'https://commented.supabase.co', local: false }
  )
  assert.deepEqual(resolveSupabaseUrlFixture(tmpDir, { NEXT_PUBLIC_SUPABASE_URL: '' }), { url: '', local: true })
})

test('CI e2e-local runs authenticated admin smoke tests with local ephemeral credentials', () => {
  const ci = read('../../.github/workflows/ci.yml')
  const adminSmoke = read('e2e/admin-smoke.spec.js')
  assert.match(ci, /E2E_BASE_URL: http:\/\/127\.0\.0\.1:3000/)
  assert.match(ci, /E2E_LOCAL_WRITE: '1'/)
  assert.match(ci, /E2E_REQUIRE_AUTH: '1'/)
  assert.match(ci, /NEXT_PUBLIC_SUPABASE_URL=http:\/\/127\.0\.0\.1:15421/)
  // CI creates this admin account; admin-smoke's gated local fallback must match it.
  assert.match(ci, /"email":"e2e-admin@example\.test"/)
  assert.match(ci, /"password":"E2E-local-only-password-2026"/)
  assert.match(ci, /npx playwright test e2e\/storefront\.spec\.js e2e\/admin-smoke\.spec\.js e2e\/admin-write\.spec\.js e2e\/public-redirects\.spec\.js/)
  assert.doesNotMatch(ci, /E2E_ADMIN_(EMAIL|PASSWORD)/)
  assert.match(adminSmoke, /const localEphemeral = process\.env\.E2E_LOCAL_WRITE === '1' && localBase && localSupabase/)
  assert.match(adminSmoke, /'e2e-admin@example\.test'/)
  assert.match(adminSmoke, /'E2E-local-only-password-2026'/)
  assert.match(adminSmoke, /process\.env\.E2E_REQUIRE_AUTH === '1'/)
  assert.match(adminSmoke, /test\.skip\(production, 'Authenticated smoke tests must not run against production'\)/)
})
