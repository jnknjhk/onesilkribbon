const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const migrationsDir = path.join(root, 'supabase', 'migrations')

test('every SECURITY DEFINER function in migrations is revoked from PUBLIC/anon/authenticated', () => {
  const files = fs.readdirSync(migrationsDir).filter(f => f.endsWith('.sql')).sort()
  const manifest = fs.readFileSync(path.join(migrationsDir, 'MANIFEST.md'), 'utf8')
  assert.match(manifest, /2026-12-31-revoke-public-rpc-execute\.sql/)

  const secDefFunctions = new Set()
  const revokedFunctions = new Set()

  for (const file of files) {
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8')
    // Split on CREATE [OR REPLACE] FUNCTION blocks to find SECURITY DEFINER definitions.
    const fnPattern = /create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?"?([a-z0-9_]+)"?\s*\(/gi
    const matches = [...sql.matchAll(fnPattern)]
    for (let i = 0; i < matches.length; i++) {
      const name = matches[i][1].toLowerCase()
      const start = matches[i].index
      const end = i + 1 < matches.length ? matches[i + 1].index : sql.length
      const body = sql.slice(start, end)
      if (/security\s+definer/i.test(body)) {
        secDefFunctions.add(name)
      }
    }

    for (const m of sql.matchAll(/revoke\s+(?:all|execute)\s+on\s+function\s+(?:public\.)?"?([a-z0-9_]+)"?\s*\([^)]*\)\s+from\s+[^;]*(?:public|anon)/gi)) {
      revokedFunctions.add(m[1].toLowerCase())
    }
  }

  // Also read the explicit allowlists inside the lockdown migration's DO block.
  const lockdownSql = fs.readFileSync(path.join(migrationsDir, '2026-12-31-revoke-public-rpc-execute.sql'), 'utf8')
  for (const m of lockdownSql.matchAll(/'([a-z0-9_]+)'/g)) {
    revokedFunctions.add(m[1].toLowerCase())
  }

  assert.ok(secDefFunctions.size >= 25, `expected >= 25 SECURITY DEFINER functions, found ${secDefFunctions.size}`)
  const unrevoked = [...secDefFunctions].filter(name => !revokedFunctions.has(name)).sort()
  assert.deepEqual(
    unrevoked,
    [],
    `SECURITY DEFINER functions missing REVOKE FROM PUBLIC/anon: ${unrevoked.join(', ')}`,
  )
})
