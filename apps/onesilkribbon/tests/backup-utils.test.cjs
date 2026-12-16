const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')

test('keyset filters advance on every order column and quote values', async () => {
  const { keysetFilter, rowIsAfter } = await import('../scripts/backup-utils.mjs')
  assert.equal(keysetFilter(['id'], { id: 'abc' }), 'id.gt."abc"')
  assert.equal(
    keysetFilter(['provider', 'payment_id'], { provider: 'stripe', payment_id: 'pi_1' }),
    'provider.gt."stripe",and(provider.eq."stripe",payment_id.gt."pi_1")'
  )
  assert.equal(
    keysetFilter(['provider', 'payment_id'], { provider: 'a"b', payment_id: 'x,y' }),
    'provider.gt."a\\"b",and(provider.eq."a\\"b",payment_id.gt."x,y")'
  )
  const columns = ['provider', 'payment_id']
  assert.equal(rowIsAfter({ provider: 'stripe', payment_id: 'pi_2' }, { provider: 'stripe', payment_id: 'pi_1' }, columns), true)
  assert.equal(rowIsAfter({ provider: 'paypal', payment_id: 'z' }, { provider: 'stripe', payment_id: 'a' }, columns), false)
  assert.equal(rowIsAfter({ provider: 'stripe', payment_id: 'pi_1' }, { provider: 'stripe', payment_id: 'pi_1' }, columns), false)
})

test('backup output cannot land in served or build directories', async () => {
  const { assertSafeOutDir } = await import('../scripts/backup-utils.mjs')
  const app = path.join(root)
  assert.equal(assertSafeOutDir(path.join(app, 'backups', 'x'), app), path.join(app, 'backups', 'x'))
  assert.equal(assertSafeOutDir(path.join(app, 'backups'), app), path.join(app, 'backups'))
  assert.throws(() => assertSafeOutDir(path.join(app, 'public', 'x'), app), /公开静态目录/)
  assert.throws(() => assertSafeOutDir(path.join(app, '.next', 'x'), app), /公开静态目录/)
  assert.throws(() => assertSafeOutDir(app, app), /公开静态目录/)
  assert.throws(() => assertSafeOutDir(path.join(app, 'data', 'x'), app), /必须放在 backups/)
  assert.equal(assertSafeOutDir(path.join(path.dirname(app), 'safe-backup'), app), path.join(path.dirname(app), 'safe-backup'))
  if (process.platform === 'win32') {
    // Windows paths are case-insensitive: lowercase/uppercase variants must not bypass the guard.
    assert.throws(() => assertSafeOutDir(path.join(app.toLowerCase(), 'public', 'x'), app), /公开静态目录/)
    assert.throws(() => assertSafeOutDir(path.join(app.toUpperCase(), 'PUBLIC', 'x'), app), /公开静态目录/)
    assert.throws(() => assertSafeOutDir(path.join(app.toUpperCase(), 'data', 'x'), app), /必须放在 backups/)
    assert.equal(
      assertSafeOutDir(path.join(app.toUpperCase(), 'Backups', 'x'), app.toLowerCase()),
      path.resolve(path.join(app.toUpperCase(), 'Backups', 'x'))
    )
    assert.equal(
      assertSafeOutDir(path.join(app.toLowerCase(), 'backups'), app.toUpperCase()),
      path.resolve(path.join(app.toLowerCase(), 'backups'))
    )
  }
})

test('incomplete or invalid backups are reported before restore', async () => {
  const { backupManifestProblems, missingStorageFiles } = await import('../scripts/backup-utils.mjs')
  const tables = ['orders', 'products']
  assert.deepEqual(backupManifestProblems({
    formatVersion: 2,
    tables: [{ name: 'orders' }, { name: 'products' }],
    errors: [],
  }, tables), [])
  assert.match(backupManifestProblems({ formatVersion: 2, tables: [{ name: 'orders' }] }, tables).join('\n'), /缺少 products/)
  assert.match(backupManifestProblems({
    formatVersion: 2,
    tables: [{ name: 'orders' }, { name: 'products' }],
    errors: [{ table: 'orders', error: 'timeout' }],
  }, tables).join('\n'), /orders 失败/)
  assert.match(backupManifestProblems({
    formatVersion: 2,
    tables: [{ name: 'orders' }, { name: 'orders' }, { name: 'products' }, { name: 'old_table' }],
  }, tables).join('\n'), /重复/)
  assert.match(backupManifestProblems({
    formatVersion: 2,
    tables: [{ name: 'orders' }, { name: 'products' }, { name: 'old_table' }],
  }, tables).join('\n'), /不认识的表/)
  assert.match(backupManifestProblems({
    formatVersion: 2,
    complete: false,
    tables: [{ name: 'orders' }, { name: 'products' }],
  }, tables).join('\n'), /标记为不完整/)
  assert.deepEqual(missingStorageFiles([{ path: 'a.jpg' }, { path: 'b.jpg' }], ['a.jpg']), ['b.jpg'])
})

test('restore manifest validation ignores retired tables and allows legacy backups without newly added tables', async () => {
  const { backupManifestProblems } = await import('../scripts/backup-utils.mjs')
  const { TABLES, NOT_BACKED_UP, OPTIONAL_BACKUP_TABLES } = await import('../scripts/backup-tables.mjs')
  const tableNames = TABLES.map(table => table.name)
  const options = { ignoredTables: NOT_BACKED_UP, optionalTables: OPTIONAL_BACKUP_TABLES }
  const legacyTables = TABLES.map(table => ({ name: table.name }))
    .filter(table => table.name !== 'fabric_types' && table.name !== 'email_suppressions')
  legacyTables.push({ name: 'admin_fabric_categories' }, { name: 'admin_fabric_category_types' }, { name: 'admin_fabric_category_overrides' })
  assert.deepEqual(backupManifestProblems({ formatVersion: 2, tables: legacyTables, errors: [] },
    tableNames, options), [])
  // Missing original tables are still detected as incomplete.
  const missingOriginal = legacyTables.filter(table => table.name !== 'orders')
  assert.match(backupManifestProblems({ formatVersion: 2, tables: missingOriginal, errors: [] },
    tableNames, options).join('\n'), /缺少 orders/)
})

test('fabric type restore rows align seeded rows by natural key before upsert', async () => {
  const { alignFabricTypeRows } = await import('../scripts/backup-utils.mjs')
  const target = [
    { id: 'seed-1', slug: 'crepe-satin', value: 'Crêpe Satin' },
    { id: 'seed-2', slug: 'chiffon', value: 'Chiffon' },
  ]
  const aligned = alignFabricTypeRows([
    { id: 'old-1', slug: 'crepe-satin', value: 'Crêpe Satin', name_zh: '真丝素绉缎' },
    { id: 'old-2', slug: 'chiffon', value: 'Chiffon', name_zh: '雪纺' },
    { id: 'custom-1', slug: 'silk-velvet', value: 'silk-velvet', name_zh: '真丝天鹅绒' },
  ], target)
  assert.deepEqual(aligned.map(row => [row.id, row.slug]), [
    ['seed-1', 'crepe-satin'], ['seed-2', 'chiffon'], ['custom-1', 'silk-velvet'],
  ])
  assert.throws(() => alignFabricTypeRows([
    { id: 'old-1', slug: 'chiffon', value: 'Chiffon' },
    { id: 'old-2', slug: 'chiffon-extra', value: 'Chiffon' },
  ], target), /自然键冲突/)
})

test('the backup list covers every table created by the schema and migrations', async () => {
  const { TABLES, NOT_BACKED_UP } = await import('../scripts/backup-tables.mjs')
  const files = [
    path.join(root, 'supabase/schema.sql'),
    ...fs.readdirSync(path.join(root, 'supabase/migrations'))
      .filter(file => file.endsWith('.sql'))
      .map(file => path.join(root, 'supabase/migrations', file)),
  ]
  const created = new Set()
  const createTablePattern = /create\s+table\s+(?:if\s+not\s+exists\s+)?(?:(?:"[^"]+"|[a-z_][a-z0-9_]*)\s*\.\s*)?"?([a-zA-Z_][a-zA-Z0-9_]*)"?/gi
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8')
    for (const match of text.matchAll(createTablePattern)) {
      created.add(match[1].toLowerCase())
    }
  }
  const backedUp = new Set(TABLES.map(table => table.name))
  const missing = [...created].filter(name => !backedUp.has(name) && !NOT_BACKED_UP.has(name))
  assert.deepEqual(missing, [], `备份清单缺少：${missing.join(', ')}`)
  for (const name of ['fabric_types', 'product_internal_names', 'product_internal_name_access', 'email_suppressions']) {
    assert.ok(backedUp.has(name), `备份清单缺少 ${name}`)
  }
  for (const name of ['email_suppressions', 'product_save_requests']) {
    assert.ok(created.has(name), `DDL 解析应识别带引号的 schema/表名：${name}`)
  }
  for (const name of ['admin_fabric_categories', 'admin_fabric_category_types', 'admin_fabric_category_overrides']) {
    assert.ok(NOT_BACKED_UP.has(name), `已删除的旧表 ${name} 应留在例外清单`)
  }
  assert.ok(NOT_BACKED_UP.has('product_save_requests'), '短期幂等缓存表 product_save_requests 应在例外清单')
})
