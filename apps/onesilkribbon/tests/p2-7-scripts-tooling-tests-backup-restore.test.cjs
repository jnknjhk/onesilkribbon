const { test } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const root = path.resolve(__dirname, '..')
const sha256 = buffer => crypto.createHash('sha256').update(buffer).digest('hex')
const table = { name: 'orders', order: ['id'] }

test('backup destinations inside the git repository are limited to backups/', async () => {
  const { repoBoundaryError } = await import('../scripts/backup-export.mjs')
  const appDir = root
  const repoRoot = path.resolve(root, '..', '..')
  assert.equal(repoBoundaryError(path.join(appDir, 'backups', 'run-1'), appDir, repoRoot), null)
  assert.equal(repoBoundaryError(path.join(appDir, 'backups'), appDir, repoRoot), null)
  assert.match(repoBoundaryError(repoRoot, appDir, repoRoot), /仓库内/)
  assert.match(repoBoundaryError(path.join(repoRoot, 'exports', 'pii'), appDir, repoRoot), /仓库内/)
  assert.equal(repoBoundaryError(path.join(path.dirname(repoRoot), 'offline-backup'), appDir, repoRoot), null)
  assert.equal(repoBoundaryError(path.join(appDir, 'backups', 'run-1'), appDir, null), null)
  if (process.platform === 'win32') {
    assert.equal(repoBoundaryError(path.join(appDir.toUpperCase(), 'BACKUPS', 'run-1'), appDir, repoRoot), null)
    assert.match(repoBoundaryError(path.join(appDir.toLowerCase(), 'public', 'x'), appDir, repoRoot), /仓库内/)
    assert.match(repoBoundaryError(repoRoot.toUpperCase(), appDir, repoRoot), /仓库内/)
  }
})

test('restore refuses a backup from a different environment unless --cross-environment is explicit', async () => {
  const { restoreEnvironment, restoreEnvironmentError } = await import('../scripts/restore-import.mjs')
  const same = restoreEnvironment({ supabaseUrl: 'https://same.supabase.co/' }, 'https://same.supabase.co')
  assert.deepEqual(same, {
    sourceUrl: 'https://same.supabase.co/',
    sourceOrigin: 'https://same.supabase.co',
    targetOrigin: 'https://same.supabase.co',
    sameProject: true,
    crossEnvironment: false,
  })
  assert.equal(restoreEnvironmentError(same, {}), null)
  // URL case and default-port variants share the same origin; they must be
  // classified as the same project rather than bypassing both guards.
  for (const [source, target] of [
    ['https://SAME.supabase.co/', 'https://same.supabase.co'],
    ['https://same.supabase.co:443', 'https://same.supabase.co'],
    ['https://same.supabase.co', 'https://SAME.supabase.co:443/'],
  ]) {
    const variant = restoreEnvironment({ supabaseUrl: source }, target)
    assert.equal(variant.sameProject, true, `${source} vs ${target}`)
    assert.equal(variant.crossEnvironment, false, `${source} vs ${target}`)
    assert.equal(restoreEnvironmentError(variant, {}), null)
  }
  const portCross = restoreEnvironment({ supabaseUrl: 'https://same.supabase.co:8443' }, 'https://same.supabase.co')
  assert.equal(portCross.sameProject, false)
  assert.equal(portCross.crossEnvironment, true)

  const cross = restoreEnvironment({ supabaseUrl: 'https://staging.supabase.co' }, 'https://prod.supabase.co')
  assert.equal(cross.sameProject, false)
  assert.equal(cross.crossEnvironment, true)
  assert.match(restoreEnvironmentError(cross, {}), /--cross-environment/)
  assert.equal(restoreEnvironmentError(cross, { crossEnvironment: true }), null)

  const legacy = restoreEnvironment({}, 'https://prod.supabase.co')
  assert.equal(legacy.sourceUrl, null)
  assert.equal(legacy.sameProject, false)
  assert.equal(legacy.crossEnvironment, false)
  assert.equal(restoreEnvironmentError(legacy, {}), null)
})

test('non-local and production cross-environment restores require typed target confirmation', async () => {
  const {
    restoreEnvironment, requiresTargetOriginConfirmation,
  } = await import('../scripts/restore-import.mjs')
  const check = (source, target) =>
    requiresTargetOriginConfirmation(restoreEnvironment({ supabaseUrl: source }, target))
  // Hosted Supabase (including ones not on onesilkribbon.com) and any non-local target.
  assert.equal(check('https://staging.supabase.co', 'https://prod.supabase.co'), true)
  assert.equal(check('https://staging.supabase.co', 'https://onesilkribbon.com'), true)
  assert.equal(check('https://onesilkribbon.com', 'http://127.0.0.1:54321'), true)
  assert.equal(check('http://127.0.0.1:54321', 'https://hosted.supabase.co'), true)
  // Local cross-environment and same-project restores stay automatic.
  assert.equal(check('http://127.0.0.1:54321', 'http://localhost:54321'), false)
  assert.equal(check('http://localhost:54321', 'http://localhost:54322'), false)
  assert.equal(check('https://same.supabase.co', 'https://same.supabase.co'), false)
})

test('backup table files are verified for SHA-256, array shape and row count before restore', async () => {
  const { parseTableBackup, validateTableRows } = await import('../scripts/restore-import.mjs')
  const rows = [{ id: 'a' }, { id: 'b' }]
  const buffer = Buffer.from(JSON.stringify(rows))
  assert.deepEqual(parseTableBackup(table, buffer, { sha256: sha256(buffer), rows: 2 }), rows)
  assert.throws(() => parseTableBackup(table, buffer, { sha256: '0'.repeat(64), rows: 2 }), /SHA-256/)
  assert.throws(() => parseTableBackup(table, buffer, { sha256: sha256(buffer), rows: 3 }), /行数/)
  const objectBuffer = Buffer.from('{"id":"a"}')
  assert.throws(() => parseTableBackup(table, objectBuffer, { sha256: sha256(objectBuffer) }), /不是数组/)

  assert.doesNotThrow(() => validateTableRows(table, rows))
  assert.throws(() => validateTableRows(table, [{ id: null }]), /缺少排序列 id/)
  assert.throws(() => validateTableRows(table, [{}]), /缺少排序列 id/)
  assert.throws(() => validateTableRows({ name: 'orders', order: ['id'] }, [['not-an-object']]), /无效行/)

  // Legacy backups containing generated search columns are stripped on parse.
  const legacyRows = [{ id: 'p1', name: 'Ribbon', search_text: 'ribbon' }]
  const legacyBuffer = Buffer.from(JSON.stringify(legacyRows))
  const parsed = parseTableBackup({ name: 'products', order: ['id'] }, legacyBuffer, {
    sha256: sha256(legacyBuffer), rows: 1,
  })
  assert.deepEqual(parsed, [{ id: 'p1', name: 'Ribbon' }])
})

test('natural key conflicts stop a restore into a database with different primary keys', async () => {
  const { naturalKeyConflicts } = await import('../scripts/restore-import.mjs')
  const client = { from: name => ({
    select: () => ({
      in: async () => ({
        data: name === 'orders' ? [{ id: 'existing-id', order_number: 'OSR-1' }] : [],
        error: null,
      }),
    }),
  }) }
  const conflicts = await naturalKeyConflicts(client, [{
    table: { name: 'orders' }, rows: [{ id: 'backup-id', order_number: 'OSR-1' }],
  }])
  assert.deepEqual(conflicts, ['orders.order_number=OSR-1'])
  const matching = await naturalKeyConflicts(client, [{
    table: { name: 'orders' }, rows: [{ id: 'existing-id', order_number: 'OSR-1' }],
  }])
  assert.deepEqual(matching, [])
})

test('admin_audit_log replay skips rows already restored without losing duplicate history', async () => {
  const {
    auditRowSignature, countAuditSignatures, planAuditInsert,
  } = await import('../scripts/restore-import.mjs')
  const row = {
    id: 1, actor_email: 'owner@example.test', action: 'product.update', target_type: 'product',
    target_id: 'p1', detail: { z: 2, a: 1 }, created_at: '2026-12-01T00:00:00+00:00',
  }
  const reordered = { ...row, detail: { a: 1, z: 2 } }
  assert.equal(auditRowSignature(row), auditRowSignature(reordered))

  const existing = countAuditSignatures([{ ...row, id: 101 }])
  const backupRows = [row, { ...row, id: 2 }, { ...row, id: 3, action: 'product.create' }]
  const first = planAuditInsert(backupRows, existing)
  assert.equal(first.skipped, 1)
  assert.equal(first.toInsert.length, 2)
  assert.ok(first.toInsert.every(inserted => !Object.hasOwn(inserted, 'id')))
  assert.deepEqual(first.toInsert.map(inserted => inserted.action), ['product.update', 'product.create'])

  // A fresh target inserts every row (preserving legitimately identical entries),
  // and re-running the same restore skips all of them.
  const empty = countAuditSignatures([])
  const initial = planAuditInsert(backupRows, empty)
  assert.equal(initial.skipped, 0)
  assert.equal(initial.toInsert.length, 3)
  const restored = countAuditSignatures(backupRows.map((item, index) => ({ ...item, id: 500 + index })))
  assert.equal(planAuditInsert(backupRows, restored).toInsert.length, 0)
})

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

function writeBackup(manifest, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'osr-restore-'))
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest))
  for (const [name, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name), content)
  }
  return dir
}

test('restore dry-run validates files and rejects cross-environment backups before any network call', t => {
  const empty = Buffer.from('[]')
  const validDir = writeBackup({
    formatVersion: 1,
    createdAt: '2026-12-01T00:00:00Z',
    supabaseUrl: 'https://same.supabase.co',
    tables: [{ name: 'orders', rows: 0, sha256: sha256(empty) }],
  }, { 'orders.json': empty })
  t.after(() => fs.rmSync(validDir, { recursive: true, force: true }))
  const ok = runRestore(validDir, { target: 'https://same.supabase.co' })
  assert.equal(ok.status, 0, ok.stderr)
  assert.match(ok.stdout, /备份来源: https:\/\/same\.supabase\.co/)
  assert.match(ok.stdout, /dry-run 完成/)

  const corruptDir = writeBackup({
    formatVersion: 1,
    createdAt: '2026-12-01T00:00:00Z',
    supabaseUrl: 'https://same.supabase.co',
    tables: [{ name: 'orders', rows: 0, sha256: '0'.repeat(64) }],
  }, { 'orders.json': empty })
  t.after(() => fs.rmSync(corruptDir, { recursive: true, force: true }))
  const corrupt = runRestore(corruptDir, { target: 'https://same.supabase.co' })
  assert.notEqual(corrupt.status, 0)
  assert.match(corrupt.stderr, /SHA-256 不匹配/)

  const cross = runRestore(validDir, { target: 'https://other.supabase.co' })
  assert.notEqual(cross.status, 0)
  assert.match(cross.stderr, /--cross-environment/)
  const allowed = runRestore(validDir, { target: 'https://other.supabase.co' }, ['--cross-environment'])
  assert.equal(allowed.status, 0, allowed.stderr)
  assert.match(allowed.stdout, /dry-run 完成/)
})
