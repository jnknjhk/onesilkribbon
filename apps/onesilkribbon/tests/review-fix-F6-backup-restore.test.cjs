const { test } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const root = path.resolve(__dirname, '..')
const sha256 = buffer => crypto.createHash('sha256').update(buffer).digest('hex')

function runRestore(dir, env, args = []) {
  return spawnSync(process.execPath, [
    path.join(root, 'scripts', 'restore-import.mjs'), '--dir', dir, ...args,
  ], {
    cwd: root,
    env: {
      ...process.env,
      NEXT_PUBLIC_SUPABASE_URL: env.target,
      SUPABASE_SERVICE_KEY: 'test-only-key',
    },
    encoding: 'utf8',
  })
}

function writeBackup(t, manifest, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'osr-review-restore-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest))
  for (const [name, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name), content)
  }
  return dir
}

test('older v2 backups without newly added tables still validate on restore', async t => {
  const {
    TABLES, OPTIONAL_BACKUP_TABLES, NOT_BACKED_UP,
  } = await import('../scripts/backup-tables.mjs')
  const empty = Buffer.from('[]')
  const entries = TABLES
    .filter(table => !OPTIONAL_BACKUP_TABLES.has(table.name))
    .map(table => ({ name: table.name, rows: 0, bytes: empty.length, sha256: sha256(empty) }))
  // Sanity: the backup omits email_suppressions and fabric_types, as a pre-migration backup would.
  assert.ok(!entries.some(entry => entry.name === 'email_suppressions'))
  assert.ok(!entries.some(entry => entry.name === 'fabric_types'))
  assert.ok(!NOT_BACKED_UP.has('email_suppressions'))

  const files = Object.fromEntries(entries.map(entry => [`${entry.name}.json`, empty]))
  const manifest = {
    formatVersion: 2,
    complete: true,
    createdAt: '2026-12-01T00:00:00Z',
    supabaseUrl: 'https://same.supabase.co',
    tables: entries,
    errors: [],
  }
  const dir = writeBackup(t, manifest, files)
  const dryRun = runRestore(dir, { target: 'https://same.supabase.co' })
  assert.equal(dryRun.status, 0, dryRun.stderr)
  assert.match(dryRun.stdout, /dry-run 完成/)
  assert.match(dryRun.stdout, /email_suppressions\s+旧备份没有这张表，跳过/)
  assert.match(dryRun.stdout, /fabric_types\s+旧备份没有这张表，跳过/)

  // A genuinely missing original table is still rejected as incomplete.
  const incompleteDir = writeBackup(t, {
    ...manifest,
    tables: entries.filter(entry => entry.name !== 'orders'),
  }, files)
  const incomplete = runRestore(incompleteDir, { target: 'https://same.supabase.co' })
  assert.notEqual(incomplete.status, 0)
  assert.match(incomplete.stderr, /缺少 orders/)
})

test('restore apply refuses hosted cross-environment targets without a TTY confirmation and blocks same-project URL variants', async t => {
  const empty = Buffer.from('[]')
  const baseManifest = {
    formatVersion: 1,
    createdAt: '2026-12-01T00:00:00Z',
    tables: [{ name: 'orders', rows: 0, sha256: sha256(empty) }],
  }
  const files = { 'orders.json': empty }

  const forkDir = writeBackup(t, { ...baseManifest, supabaseUrl: 'https://staging.supabase.co' }, files)
  const hostedTarget = runRestore(forkDir, { target: 'https://prod.supabase.co' }, [
    '--apply', '--yes', '--cross-environment',
  ])
  assert.notEqual(hostedTarget.status, 0)
  assert.match(hostedTarget.stderr, /非本地或生产环境|交互终端/)

  const sameDir = writeBackup(t, { ...baseManifest, supabaseUrl: 'https://SAME.supabase.co/' }, files)
  const sameVariant = runRestore(sameDir, { target: 'https://same.supabase.co:443' }, [
    '--apply', '--yes',
  ])
  assert.notEqual(sameVariant.status, 0)
  assert.match(sameVariant.stderr, /同一个项目/)
})
