#!/usr/bin/env node
// 从 backup-export.mjs 的产物恢复数据。
//
// 默认是 dry-run：只校验 manifest / SHA-256 / 行数，不写数据库（不需要数据库连接）。
// 真正写入需要 --apply --yes；目标库已有订单时还需要 --force。
// --apply 需要设置 SUPABASE_DB_URL 或 DATABASE_URL（PostgreSQL 直连串）：脚本通过 pg
// 直连目标库，在单个事务中按外键顺序恢复全部表；任何一步失败都会 ROLLBACK，
// 不会留下部分恢复的数据库。媒体文件在数据库事务提交成功后再上传。
//
// 用法（在 apps/onesilkribbon 下）：
//   node scripts/restore-import.mjs --dir backups/2026-11-25T...
//   node scripts/restore-import.mjs --dir ... --apply --yes
//   node scripts/restore-import.mjs --dir ... --apply --yes --include-storage
//
// 恢复是 upsert（按主键覆盖），不会删除备份里没有的行。建议恢复到空环境；
// 生产库恢复前先做一次新的备份。

import fs from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import readline from 'node:readline/promises'
import { fileURLToPath } from 'node:url'
import { createClient } from '@supabase/supabase-js'
import pg from 'pg'
import { TABLES, NOT_BACKED_UP, OPTIONAL_BACKUP_TABLES } from './backup-tables.mjs'
import {
  alignFabricTypeRows, backupManifestProblems, missingStorageFiles, originOf as canonicalOrigin,
  stripGeneratedColumns,
} from './backup-utils.mjs'

const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const STORAGE_BUCKET = 'media'
const CHUNK = 500

// 这些表的业务唯一键和 UUID 主键是分开的：恢复到已有数据的库时，
// 同一个邮箱/网址/编码可能对应不同的 id，直接 upsert 会失败或写乱。
const NATURAL_KEYS = {
  customers: ['email'],
  subscribers: ['email'],
  newsletter_subscribers: ['email'],
  coupons: ['code'],
  products: ['slug'],
  product_skus: ['sku_code'],
  journal_posts: ['slug'],
  orders: ['order_number'],
}

export const normalizedUrl = value => String(value || '').trim().replace(/\/+$/, '')

export function restoreEnvironment(manifest, targetUrl) {
  const rawSource = typeof manifest?.supabaseUrl === 'string' ? manifest.supabaseUrl.trim() : ''
  const sourceUrl = rawSource || null
  const sourceOrigin = canonicalOrigin(sourceUrl)
  const targetOrigin = canonicalOrigin(targetUrl)
  // Compare canonical origins, not raw strings: URL case and explicit default
  // ports normalise to the same origin. The two flags are mutually exclusive
  // whenever both origins are valid, so no URL variant can bypass both guards.
  const sameProject = Boolean(sourceOrigin && targetOrigin && sourceOrigin === targetOrigin)
  const crossEnvironment = Boolean(sourceOrigin && targetOrigin && sourceOrigin !== targetOrigin)
  return {
    sourceUrl,
    sourceOrigin,
    targetOrigin,
    sameProject,
    crossEnvironment,
  }
}

export function restoreEnvironmentError(environment, opts = {}) {
  if (!environment.crossEnvironment || opts.crossEnvironment) return null
  return `备份来源环境（${environment.sourceOrigin}）与恢复目标（${environment.targetOrigin}）不同。` +
    '这会把另一环境的备份写入当前库；如确认要跨环境恢复，请加 --cross-environment。'
}

function isProductionOrigin(origin) {
  if (!origin) return false
  try {
    const host = new URL(origin).hostname.toLowerCase().replace(/\.+$/, '')
    return host === 'onesilkribbon.com' || host.endsWith('.onesilkribbon.com')
  } catch { return false }
}

export function isLocalOrigin(origin) {
  if (!origin) return false
  try {
    const host = new URL(origin).hostname.toLowerCase().replace(/^\[|\]$/g, '')
    return host === 'localhost' || host === '127.0.0.1' || host === '::1'
  } catch { return false }
}

// Cross-environment restores need a typed target-origin confirmation whenever
// the target is not local (including hosted Supabase staging/production) or the
// backup originated from the production site. Local-to-local restores stay
// automatic.
//
// Legacy or invalid manifests may omit supabaseUrl or record an unparseable
// one, leaving the source origin unknown. That cannot be classified as the
// same project, so applying to any non-local target (including production and
// hosted Supabase) also requires typed target-origin confirmation. Local
// targets stay automatic.
export function requiresTargetOriginConfirmation(environment) {
  if (!environment) return false
  // An unparseable target URL cannot be proven local; fail closed.
  if (!environment.targetOrigin) return true
  if (environment.crossEnvironment) {
    return isProductionOrigin(environment.sourceOrigin) ||
      isProductionOrigin(environment.targetOrigin) ||
      !isLocalOrigin(environment.targetOrigin)
  }
  if (!environment.sourceOrigin) {
    return isProductionOrigin(environment.targetOrigin) ||
      !isLocalOrigin(environment.targetOrigin)
  }
  return false
}

export function parseTableBackup(table, buffer, meta) {
  if (meta?.sha256 && sha256(buffer) !== meta.sha256) {
    throw new Error(`SHA-256 不匹配: ${table.name}.json（文件可能损坏）`)
  }
  const rows = JSON.parse(buffer.toString('utf8'))
  if (!Array.isArray(rows)) throw new Error(`${table.name}.json 不是数组`)
  if (meta?.rows != null && meta.rows !== rows.length) {
    throw new Error(`${table.name}.json 行数与 manifest 不一致（${rows.length} != ${meta.rows}）`)
  }
  // Strip GENERATED ALWAYS columns from legacy backups before restore upsert.
  return stripGeneratedColumns(table.name, rows)
}

export function validateTableRows(table, rows) {
  for (const row of rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      throw new Error(`${table.name}: 备份中有无效行（不是对象）`)
    }
    for (const column of table.order) {
      if (row[column] === undefined || row[column] === null) {
        throw new Error(`${table.name}: 备份行缺少排序列 ${column}，无法安全 upsert`)
      }
    }
  }
}

function canonicalJson(value) {
  if (Array.isArray(value)) return value.map(canonicalJson)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonicalJson(value[key])]))
  }
  return value
}

const AUDIT_FIELDS = ['actor_email', 'action', 'target_type', 'target_id', 'detail', 'created_at']

// admin_audit_log 是 bigserial 主键，恢复时不能写回原 id（会和新记录撞序列）；
// 重跑时按内容跳过已有行，避免同一次恢复失败后重试产生重复审计记录。
export function auditRowSignature(row) {
  return JSON.stringify(AUDIT_FIELDS.map(field => canonicalJson(row?.[field] ?? null)))
}

export function countAuditSignatures(rows) {
  const counts = new Map()
  for (const row of rows || []) {
    const key = auditRowSignature(row)
    counts.set(key, (counts.get(key) || 0) + 1)
  }
  return counts
}

export function planAuditInsert(rows, existingCounts = new Map()) {
  const toInsert = []
  let skipped = 0
  for (const row of rows || []) {
    const key = auditRowSignature(row)
    const count = existingCounts.get(key) || 0
    if (count > 0) {
      existingCounts.set(key, count - 1)
      skipped++
      continue
    }
    const { id: _id, ...rest } = row
    toInsert.push(rest)
  }
  return { toInsert, skipped }
}

export function postgresConnectionString(env = process.env) {
  const supabase = typeof env?.SUPABASE_DB_URL === 'string' ? env.SUPABASE_DB_URL.trim() : ''
  const database = typeof env?.DATABASE_URL === 'string' ? env.DATABASE_URL.trim() : ''
  return supabase || database || null
}

export function requirePostgresConnectionString(env = process.env) {
  const value = postgresConnectionString(env)
  if (!value) {
    throw new Error(
      '缺少数据库直连地址：--apply 需要在单个 PostgreSQL 事务中原子恢复，请设置 SUPABASE_DB_URL 或 DATABASE_URL' +
      '（Supabase Dashboard → Connect → Direct connection 的连接串，' +
      '例如 postgresql://postgres:<password>@db.<project-ref>.supabase.co:5432/postgres?sslmode=require）。' +
      'dry-run 不需要这个变量。'
    )
  }
  if (!/^postgres(?:ql)?:\/\//i.test(value)) {
    throw new Error('数据库直连地址无效：SUPABASE_DB_URL / DATABASE_URL 必须以 postgresql:// 或 postgres:// 开头。')
  }
  return value
}

const quoteIdent = name => `"${String(name).replace(/"/g, '""')}"`
const tableRef = name => `public.${quoteIdent(name)}`

function groupRowsByColumns(rows) {
  const groups = new Map()
  for (const row of rows) {
    const columns = Object.keys(row || {}).sort()
    const key = JSON.stringify(columns)
    if (!groups.has(key)) groups.set(key, { columns, rows: [] })
    groups.get(key).rows.push(row)
  }
  return [...groups.values()]
}

function buildUpsertSql(tableName, columns, conflictColumns) {
  const target = tableRef(tableName)
  const columnList = columns.map(quoteIdent).join(', ')
  const conflictList = conflictColumns.map(quoteIdent).join(', ')
  const updates = columns.map(column => `${quoteIdent(column)} = excluded.${quoteIdent(column)}`).join(', ')
  return `insert into ${target} (${columnList}) ` +
    `select ${columnList} from jsonb_populate_recordset(null::${target}, $1::jsonb) ` +
    `on conflict (${conflictList}) do update set ${updates}`
}

async function upsertRows(db, table, rows) {
  for (const group of groupRowsByColumns(rows)) {
    await db.query(buildUpsertSql(table.name, group.columns, table.order), [JSON.stringify(group.rows)])
  }
}

async function insertRows(db, tableName, rows) {
  for (const group of groupRowsByColumns(rows)) {
    if (!group.columns.length) {
      for (let i = 0; i < group.rows.length; i++) {
        await db.query(`insert into ${tableRef(tableName)} default values`)
      }
      continue
    }
    const columnList = group.columns.map(quoteIdent).join(', ')
    await db.query(
      `insert into ${tableRef(tableName)} (${columnList}) ` +
      `select ${columnList} from jsonb_populate_recordset(null::${tableRef(tableName)}, $1::jsonb)`,
      [JSON.stringify(group.rows)]
    )
  }
}

async function loadExistingAuditCounts(db) {
  const rows = []
  for (let offset = 0; ; offset += 1000) {
    let data
    try {
      const result = await db.query(
        `select actor_email, action, target_type, target_id, detail, to_json(created_at)#>>'{}' as created_at
           from ${tableRef('admin_audit_log')}
          order by id
          limit 1000 offset $1`,
        [offset]
      )
      data = result?.rows
    } catch (error) {
      throw new Error(`读取 admin_audit_log 失败: ${error.message}`)
    }
    if (!Array.isArray(data)) throw new Error('读取 admin_audit_log 返回数据不是数组')
    rows.push(...data)
    if (data.length < 1000) break
  }
  return countAuditSignatures(rows)
}

function collectNaturalKeyConflicts(table, column, backupRows, existingRows, conflicts) {
  for (const existing of existingRows || []) {
    const backup = backupRows.find(row => row[column] === existing[column])
    if (backup && backup.id !== existing.id) conflicts.push(`${table}.${column}=${existing[column]}`)
  }
}

export async function naturalKeyConflicts(client, loaded) {
  const byName = new Map(loaded.map(({ table, rows }) => [table.name, rows]))
  const conflicts = []
  for (const [table, columns] of Object.entries(NATURAL_KEYS)) {
    const backupRows = byName.get(table)
    if (!backupRows?.length) continue
    for (const column of columns) {
      const values = [...new Set(backupRows.map(row => row[column]).filter(value => value != null))]
      for (let i = 0; i < values.length; i += CHUNK) {
        const chunk = values.slice(i, i + CHUNK)
        const { data, error } = await client.from(table).select(`id,${column}`).in(column, chunk)
        if (error) throw new Error(`检查 ${table}.${column} 冲突失败: ${error.message}`)
        collectNaturalKeyConflicts(table, column, backupRows, data || [], conflicts)
      }
    }
  }
  return conflicts
}

export async function naturalKeyConflictsWithDb(db, loaded) {
  const byName = new Map(loaded.map(({ table, rows }) => [table.name, rows]))
  const conflicts = []
  for (const [table, columns] of Object.entries(NATURAL_KEYS)) {
    const backupRows = byName.get(table)
    if (!backupRows?.length) continue
    for (const column of columns) {
      const values = [...new Set(backupRows.map(row => row[column]).filter(value => value != null))]
      for (let i = 0; i < values.length; i += CHUNK) {
        const chunk = values.slice(i, i + CHUNK)
        const placeholders = chunk.map((_, index) => `$${index + 1}`).join(', ')
        let rows
        try {
          const result = await db.query(
            `select id, ${quoteIdent(column)} from ${tableRef(table)} where ${quoteIdent(column)} in (${placeholders})`,
            chunk
          )
          rows = result?.rows || []
        } catch (error) {
          throw new Error(`检查 ${table}.${column} 冲突失败: ${error.message}`)
        }
        collectNaturalKeyConflicts(table, column, backupRows, rows, conflicts)
      }
    }
  }
  return conflicts
}

// 父表在前，避免外键在恢复途中找不到目标。
const RESTORE_ORDER = [
  'settings', 'product_internal_name_access', 'site_images', 'media', 'coupons', 'journal_posts',
  'fabric_types',
  'customers', 'user_profiles', 'user_addresses', 'subscribers', 'newsletter_subscribers',
  'products', 'product_skus', 'product_internal_names',
  'orders', 'order_items', 'tracking_events',
  'welcome_coupon_claims',
  'payment_checkouts', 'payment_receipts', 'payment_notifications', 'payment_refunds',
  'payment_disputes', 'refund_requests', 'paypal_sessions',
  'checkout_reservations', 'checkout_stock_reservations', 'checkout_requests', 'stripe_checkout_attempts',
  'subscription_email_requests', 'subscription_email_attempts',
  'email_log', 'admin_audit_log', 'admin_sku_costs', 'admin_order_costs',
]

// --apply 的全部数据库读写都在这个单事务里完成：先做非空 / 自然键 / fabric_types
// 检查，再按 RESTORE_ORDER 顺序 upsert，最后 COMMIT；任何一步抛错都会 ROLLBACK。
export async function restoreDatabaseTransaction(db, loaded, options = {}) {
  const tables = options.tables || loaded.map(item => item.table)
  const force = Boolean(options.force)
  const log = typeof options.log === 'function' ? options.log : console.log
  const prepared = loaded.map(item => ({ table: item.table, rows: item.rows || [] }))
  const written = []
  let auditSkippedTotal = 0
  let began = false
  let phase = 'begin'

  try {
    await db.query('BEGIN')
    began = true
    phase = 'preflight'
    // Pin timestamptz text output to UTC so admin_audit_log signatures match backups
    // exported through PostgREST regardless of the session/database timezone.
    await db.query("set local time zone 'UTC'")

    const nonEmpty = []
    for (const table of tables) {
      let result
      try {
        result = await db.query(`select count(*)::bigint as count from ${tableRef(table.name)}`)
      } catch (error) {
        throw new Error(`无法读取目标表 ${table.name}: ${error.message}（请先执行 supabase/migrations）`)
      }
      const count = Number(result?.rows?.[0]?.count || 0)
      if (count > 0) nonEmpty.push(`${table.name}(${count})`)
    }
    if (nonEmpty.length && !force) {
      throw new Error(`目标库不是空的：${nonEmpty.join(', ')}。确认要恢复到已有数据的库，请加 --force。`)
    }
    if (nonEmpty.length) {
      const conflicts = await naturalKeyConflictsWithDb(db, prepared)
      if (conflicts.length) {
        throw new Error(`目标库存在自然键冲突（同一邮箱/网址/编码对应不同 id）：${conflicts.slice(0, 10).join(', ')}${conflicts.length > 10 ? ' …' : ''}。恢复已中止，未写入任何数据。`)
      }
    }
    const fabricTypes = prepared.find(item => item.table.name === 'fabric_types')
    if (fabricTypes?.rows?.length) {
      let existingTypes
      try {
        existingTypes = (await db.query(`select id, slug, value from ${tableRef('fabric_types')}`))?.rows || []
      } catch (error) {
        throw new Error(`无法读取目标表 fabric_types: ${error.message}`)
      }
      try {
        fabricTypes.rows = alignFabricTypeRows(fabricTypes.rows, existingTypes)
      } catch (error) {
        throw new Error(`${error.message}。恢复已中止，未写入任何数据。`)
      }
    }

    phase = 'writes'
    let auditCounts = null
    for (const { table, rows } of prepared) {
      if (!rows.length) continue
      let auditSkipped = 0
      try {
        if (table.name === 'admin_audit_log') {
          auditCounts ??= await loadExistingAuditCounts(db)
          for (let i = 0; i < rows.length; i += CHUNK) {
            const planned = planAuditInsert(rows.slice(i, i + CHUNK), auditCounts)
            auditSkipped += planned.skipped
            if (!planned.toInsert.length) continue
            await insertRows(db, table.name, planned.toInsert)
          }
        } else {
          for (let i = 0; i < rows.length; i += CHUNK) {
            await upsertRows(db, table, rows.slice(i, i + CHUNK))
          }
        }
      } catch (error) {
        if (error?.message?.startsWith('读取 admin_audit_log 失败')) throw error
        throw new Error(`${table.name} 写入失败: ${error.message}`)
      }
      written.push(table.name)
      auditSkippedTotal += auditSkipped
      const skippedNote = auditSkipped ? `（跳过 ${auditSkipped} 行已存在记录）` : ''
      log(`  ${table.name.padEnd(32)} ${String(rows.length).padStart(7)} 行  已写入（待提交）${skippedNote}`)
    }

    phase = 'commit'
    await db.query('COMMIT')
    phase = 'committed'
    return { written, auditSkipped: auditSkippedTotal }
  } catch (error) {
    let rollbackNote = ''
    if (began && phase !== 'committed') {
      try {
        await db.query('ROLLBACK')
        rollbackNote = phase === 'commit'
          ? '提交事务失败并已回滚：没有任何数据被写入。'
          : '数据库事务已回滚：没有任何数据被写入（所有表保持恢复前状态）。'
      } catch (rollbackError) {
        rollbackNote = phase === 'commit'
          ? `提交事务失败，回滚也失败（${rollbackError.message}）；目标库可能处于部分提交或未知状态，请立即检查。`
          : `回滚事务失败（${rollbackError.message}）；连接可能已断开，请检查目标库状态。`
      }
    }
    const wrapped = new Error(rollbackNote ? `${error.message}\n${rollbackNote}` : error.message, { cause: error })
    if (error?.code) wrapped.code = error.code
    throw wrapped
  }
}

function printHelp() {
  console.log(`用法: node scripts/restore-import.mjs --dir <备份目录> [选项]

  --dir <目录>        必填，backup-export 生成的目录
  --apply             真正写入数据库（默认 dry-run；在单个 PostgreSQL 事务中恢复）
  --yes               跳过交互确认（非交互环境必须带）
  --force             目标库已有订单时仍然恢复
  --allow-incomplete  备份 manifest 有失败项或缺少表时仍继续（不推荐）
  --allow-same-project 允许恢复到备份来源所在的同一个 Supabase 项目
  --cross-environment 允许把备份恢复到与来源不同的 Supabase 项目
  --include-storage   同时把 storage/media 里的文件上传回 Supabase Storage
  -h, --help          显示帮助

环境变量:
  NEXT_PUBLIC_SUPABASE_URL  目标 Supabase URL（dry-run 用于环境比对）
  SUPABASE_SERVICE_KEY      目标 service key（恢复 storage 时使用）
  SUPABASE_DB_URL           目标库 PostgreSQL 直连串（--apply 必需，优先于 DATABASE_URL）
  DATABASE_URL              目标库 PostgreSQL 直连串（--apply 的备选变量）
                            例: postgresql://postgres:<password>@db.<ref>.supabase.co:5432/postgres?sslmode=require
  --apply 失败时整个数据库事务都会回滚；dry-run 不需要数据库直连串。`)
}

function parseArgs(argv) {
  const opts = {
    dir: null, apply: false, yes: false, force: false, includeStorage: false,
    allowIncomplete: false, allowSameProject: false, crossEnvironment: false,
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--dir') {
      opts.dir = argv[++i]
      if (!opts.dir) throw new Error('--dir 需要一个目录参数')
    } else if (arg === '--apply') opts.apply = true
    else if (arg === '--yes') opts.yes = true
    else if (arg === '--force') opts.force = true
    else if (arg === '--allow-incomplete') opts.allowIncomplete = true
    else if (arg === '--allow-same-project') opts.allowSameProject = true
    else if (arg === '--cross-environment') opts.crossEnvironment = true
    else if (arg === '--include-storage') opts.includeStorage = true
    else if (arg === '-h' || arg === '--help') { printHelp(); process.exit(0) }
    else throw new Error(`未知参数: ${arg}`)
  }
  if (!opts.dir) throw new Error('缺少 --dir')
  return opts
}

async function loadEnvFile(file) {
  let text
  try { text = await fs.readFile(path.join(APP_DIR, file), 'utf8') } catch { return }
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/)
    if (!match || process.env[match[1]] !== undefined) continue
    let value = match[2].trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    process.env[match[1]] = value
  }
}

const sha256 = buffer => crypto.createHash('sha256').update(buffer).digest('hex')

function orderedTables() {
  const byName = new Map(TABLES.map(t => [t.name, t]))
  const out = []
  for (const name of RESTORE_ORDER) {
    if (byName.has(name)) { out.push(byName.get(name)); byName.delete(name) }
  }
  out.push(...byName.values()) // 清单之后新增的表也不能漏
  return out
}

async function confirm(message) {
  if (!process.stdin.isTTY) throw new Error('非交互环境请加 --yes 确认')
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
  const answer = await rl.question(`${message} 输入 yes 继续: `)
  rl.close()
  if (answer.trim().toLowerCase() !== 'yes') throw new Error('已取消')
}

function contentType(file) {
  const ext = path.extname(file).toLowerCase()
  return {
    '.avif': 'image/avif', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
    '.png': 'image/png', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.pdf': 'application/pdf',
  }[ext] || 'application/octet-stream'
}

async function listLocalFiles(root, prefix = '') {
  const dir = path.join(root, prefix)
  let entries
  try { entries = await fs.readdir(dir, { withFileTypes: true }) } catch { return [] }
  const out = []
  for (const entry of entries) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isDirectory()) out.push(...await listLocalFiles(root, relative))
    else out.push(relative)
  }
  return out
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  await loadEnvFile('.env.local')
  await loadEnvFile('.env')

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_KEY
  if (!url || !serviceKey) throw new Error('缺少 NEXT_PUBLIC_SUPABASE_URL 或 SUPABASE_SERVICE_KEY')

  const dir = path.resolve(APP_DIR, opts.dir)
  const manifest = JSON.parse(await fs.readFile(path.join(dir, 'manifest.json'), 'utf8'))
  const problems = backupManifestProblems(manifest, TABLES.map(table => table.name), {
    ignoredTables: NOT_BACKED_UP,
    optionalTables: OPTIONAL_BACKUP_TABLES,
  })
  if (problems.length) {
    if (!opts.allowIncomplete) {
      throw new Error(`备份不完整或无效，已停止：\n- ${problems.join('\n- ')}\n如确认要恢复这份备份，请加 --allow-incomplete。`)
    }
    for (const problem of problems) console.warn(`警告: ${problem}`)
  }
  const manifestTables = new Map(
    (Array.isArray(manifest?.tables) ? manifest.tables : []).map(table => [table.name, table])
  )
  const environment = restoreEnvironment(manifest, url)
  const environmentError = restoreEnvironmentError(environment, opts)
  if (environmentError) throw new Error(environmentError)

  console.log(`备份目录: ${dir}`)
  console.log(`备份时间: ${manifest.createdAt || '未知'}`)
  console.log(`备份来源: ${environment.sourceUrl || '未知（旧备份 manifest 未记录 supabaseUrl）'}`)
  console.log(`目标库:   ${url}`)
  console.log(opts.apply ? '模式: 恢复（会写入数据库）' : '模式: dry-run（只校验，不写入）')
  console.log('')

  const tables = orderedTables()
  const loaded = []
  let totalRows = 0

  for (const table of tables) {
    const file = path.join(dir, `${table.name}.json`)
    let buffer
    try { buffer = await fs.readFile(file) } catch {
      // 旧备份可能早于某张表存在：manifest 里没有它，就跳过。
      // 如果 manifest 里有、文件却丢了，才是真的损坏。
      if (!manifestTables.has(table.name)) {
        console.log(`  ${table.name.padEnd(32)} 旧备份没有这张表，跳过`)
        continue
      }
      throw new Error(`缺少表文件: ${table.name}.json`)
    }
    const meta = manifestTables.get(table.name)
    const rows = parseTableBackup(table, buffer, meta)
    totalRows += rows.length
    loaded.push({ table, rows })
    console.log(`  ${table.name.padEnd(32)} ${String(rows.length).padStart(7)} 行  校验通过`)
  }

  if (!loaded.length) throw new Error('备份中没有可恢复的表；请检查 manifest.json 和表文件。')

  for (const { table, rows } of loaded) validateTableRows(table, rows)

  console.log('')
  console.log(`共 ${loaded.length} 张表，${totalRows} 行。`)
  console.log('注意：JSON 备份不含 auth.users 登录账号；恢复后客户需要重新登录/邀请，密码无法从备份恢复。')
  console.log('      登录账号请用 Supabase 平台备份/PITR，或让客户走一次“忘记密码”。')
  if (!opts.apply) {
    console.log('dry-run 完成；加 --apply --yes 才会写入数据库。')
    return
  }

  if (environment.sameProject && !opts.allowSameProject) {
    throw new Error(`备份来源和恢复目标是同一个项目（${url}）。这会用旧数据覆盖当前库；如确认要回滚，请加 --allow-same-project。`)
  }
  if (requiresTargetOriginConfirmation(environment)) {
    const targetOrigin = environment.targetOrigin || url
    const reason = environment.sourceOrigin
      ? '跨环境恢复到非本地或生产环境'
      : '备份来源环境未知（旧备份或 manifest 缺少有效 supabaseUrl），恢复到非本地或生产环境'
    if (!process.stdin.isTTY) {
      throw new Error(`${reason}，请在交互终端输入目标项目地址 ${targetOrigin} 确认`)
    }
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
    const answer = await rl.question(`${reason}。请输入目标项目地址 ${targetOrigin} 确认: `)
    rl.close()
    if (answer.trim() !== targetOrigin) throw new Error('已取消')
  }

  if (opts.includeStorage && manifest.includeStorage === false) {
    throw new Error('这份备份导出时没有包含 storage；请去掉 --include-storage，或改用带存储文件的备份。')
  }
  if (!opts.yes) await confirm(`即将把 ${totalRows} 行写入 ${url}。`)

  const connectionString = requirePostgresConnectionString(process.env)
  let db
  try {
    db = new pg.Client({
      connectionString,
      connectionTimeoutMillis: 15000,
      application_name: 'osr-restore-import',
    })
    await db.connect()
  } catch (error) {
    if (db) await db.end().catch(() => {})
    throw new Error(`无法连接目标数据库（请检查 SUPABASE_DB_URL 或 DATABASE_URL）: ${error.message}`)
  }

  let result
  try {
    result = await restoreDatabaseTransaction(db, loaded, { tables, force: opts.force })
  } finally {
    await db.end().catch(() => {})
  }
  console.log('')
  console.log(`数据库事务已提交：${result.written.length} 张表写入生效。`)

  if (opts.includeStorage) {
    const client = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
    try {
      const root = path.join(dir, 'storage', STORAGE_BUCKET)
      const files = await listLocalFiles(root)
      let storageManifest = []
      try {
        storageManifest = JSON.parse(await fs.readFile(path.join(dir, 'storage-manifest.json'), 'utf8'))
      } catch { /* 旧备份可能没有 storage-manifest；仍可上传 */ }
      const missing = missingStorageFiles(storageManifest, files)
      if (missing.length) {
        const detail = `${missing.slice(0, 10).join(', ')}${missing.length > 10 ? ' …' : ''}`
        if (!opts.allowIncomplete) throw new Error(`备份缺少 ${missing.length} 个存储文件：${detail}`)
        console.warn(`警告: 备份缺少 ${missing.length} 个存储文件：${detail}`)
      }
      const expected = new Map((Array.isArray(storageManifest) ? storageManifest : [])
        .filter(entry => entry?.path && entry?.sha256)
        .map(entry => [entry.path, entry.sha256]))

      console.log('')
      console.log(`恢复存储桶 ${STORAGE_BUCKET}: ${files.length} 个文件`)
      for (const [index, file] of files.entries()) {
        if (file.split('/').includes('..')) throw new Error(`非法存储路径: ${file}`)
        const buffer = await fs.readFile(path.join(root, file))
        if (expected.has(file) && expected.get(file) !== sha256(buffer)) {
          throw new Error(`storage SHA-256 不匹配: ${file}`)
        }
        const { error } = await client.storage.from(STORAGE_BUCKET)
          .upload(file, buffer, { upsert: true, contentType: contentType(file) })
        if (error) throw new Error(`storage upload ${file}: ${error.message}`)
        if ((index + 1) % 25 === 0 || index === files.length - 1) {
          console.log(`  存储文件 ${index + 1}/${files.length}`)
        }
      }
    } catch (error) {
      throw new Error(
        `数据库事务已提交，但存储恢复失败: ${error.message}\n` +
        '数据库恢复不会回滚，已上传的存储文件也不会删除；修复存储问题后可重新运行 --include-storage（上传为 upsert）。'
      )
    }
  }

  console.log('')
  console.log('恢复完成。请到后台抽查订单、商品、退款和支付争议。')
}

const isMain = process.argv[1] &&
  path.resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()
if (isMain) {
  main().catch(error => {
    console.error(`恢复失败: ${error.message}`)
    process.exit(1)
  })
}
