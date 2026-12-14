import path from 'node:path'

// PostgREST logical-tree values are quoted so keys containing commas,
// parentheses or quotes cannot change the filter structure.
const literal = value => `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`

// Keyset filter for an ORDER BY made of one or more unique columns:
//   a > 1
//   OR (a = 1 AND b > 2)
export function keysetFilter(columns, row) {
  return columns.map((column, index) => {
    const parts = columns.slice(0, index).map(previous => `${previous}.eq.${literal(row[previous])}`)
    parts.push(`${column}.gt.${literal(row[column])}`)
    return parts.length === 1 ? parts[0] : `and(${parts.join(',')})`
  }).join(',')
}

const numeric = value => typeof value === 'number' ||
  (typeof value === 'string' && /^-?\d{1,15}$/.test(value))

export function rowIsAfter(row, previous, columns) {
  for (const column of columns) {
    const a = row?.[column]
    const b = previous?.[column]
    if (a === b) continue
    if (a === null || a === undefined) return false
    if (numeric(a) && numeric(b)) return Number(a) > Number(b)
    return String(a) > String(b)
  }
  return false
}

// Backups contain customer data; never let --out place them under assets that
// the app serves publicly or that get uploaded as build output.
export function assertSafeOutDir(outDir, appDir) {
  const resolved = path.resolve(outDir)
  const appRoot = path.resolve(appDir)
  const backupsRoot = path.join(appRoot, 'backups')
  const forbidden = ['.next', 'public', 'app', 'admin', 'packages', 'node_modules']
    .map(name => path.join(appRoot, name))
  if (resolved === appRoot ||
      forbidden.some(dir => resolved === dir || resolved.startsWith(dir + path.sep))) {
    throw new Error(`拒绝写入 ${resolved}：备份含个人信息，不能放在应用目录或公开静态目录内`)
  }
  if (resolved.startsWith(appRoot + path.sep) && !resolved.startsWith(backupsRoot + path.sep)) {
    throw new Error(`应用目录内的备份必须放在 backups/ 下（已被 gitignore），或改用应用目录之外的路径：${resolved}`)
  }
  return resolved
}

export function backupManifestProblems(manifest, tableNames) {
  const problems = []
  if (!manifest || typeof manifest !== 'object') return ['manifest.json 不是对象']
  if (!Array.isArray(manifest.tables)) {
    problems.push('manifest.json 缺少 tables 列表')
  } else {
    const names = manifest.tables.map(entry => entry?.name)
    if (names.some(name => typeof name !== 'string' || !name)) problems.push('manifest 表列表有无效条目')
    if (new Set(names).size !== names.length) problems.push('manifest 表列表有重复条目')
    if (manifest.formatVersion >= 2) {
      const present = new Set(names)
      for (const name of tableNames) {
        if (!present.has(name)) problems.push(`备份不完整：缺少 ${name}`)
      }
    }
    for (const name of names) {
      if (name && !tableNames.includes(name)) problems.push(`备份包含当前代码不认识的表：${name}`)
    }
  }
  if (manifest.complete === false && !(Array.isArray(manifest.errors) && manifest.errors.length)) {
    problems.push('备份 manifest 标记为不完整')
  }
  for (const entry of Array.isArray(manifest.errors) ? manifest.errors : []) {
    problems.push(`备份时 ${entry?.table || '未知项'} 失败：${entry?.error || '未知错误'}`)
  }
  return problems
}

export function missingStorageFiles(manifestEntries, localFiles) {
  const local = new Set(localFiles)
  return (Array.isArray(manifestEntries) ? manifestEntries : [])
    .map(entry => entry?.path)
    .filter(file => typeof file === 'string' && file && !local.has(file))
}
