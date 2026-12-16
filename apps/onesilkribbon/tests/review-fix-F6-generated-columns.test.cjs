const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { PGlite } = require('@electric-sql/pglite')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, 'supabase', file), 'utf8')
const sha256 = buffer => crypto.createHash('sha256').update(buffer).digest('hex')

let db

before(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema auth;
    create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb);
    create or replace function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
  `)
  await db.exec(read('schema.sql'))
  await db.exec(read('migrations/2026-12-17-product-search-index.sql'))
})

after(async () => { await db?.close() })

async function upsertFromJson(database, table, row) {
  const columns = Object.keys(row)
  const columnList = columns.map(column => `"${column}"`).join(', ')
  const updates = columns.filter(column => column !== 'id')
    .map(column => `"${column}" = excluded."${column}"`).join(', ')
  const sql = updates
    ? `insert into ${table} (${columnList}) select ${columnList} from jsonb_populate_record(null::${table}, $1::jsonb) on conflict (id) do update set ${updates}`
    : `insert into ${table} (${columnList}) select ${columnList} from jsonb_populate_record(null::${table}, $1::jsonb)`
  return database.query(sql, [JSON.stringify(row)])
}

test('generated search columns from migration 55 match the backup exclusion list', async () => {
  const { GENERATED_COLUMNS } = await import('../scripts/backup-utils.mjs')
  const generated = (await db.query(`
    select table_name, column_name
      from information_schema.columns
     where table_schema = 'public' and is_generated = 'ALWAYS'
     order by table_name, column_name
  `)).rows
  assert.deepEqual(
    generated.map(row => `${row.table_name}.${row.column_name}`),
    ['product_skus.colour_search', 'product_skus.search_text', 'products.search_text']
  )
  for (const table of ['products', 'product_skus']) {
    assert.deepEqual(
      [...GENERATED_COLUMNS[table]].sort(),
      generated.filter(row => row.table_name === table).map(row => row.column_name)
    )
  }
})

test('backup export omits generated columns and legacy export payloads are stripped before restore', async () => {
  const { GENERATED_COLUMNS } = await import('../scripts/backup-utils.mjs')
  const { serializeTableBackup } = await import('../scripts/backup-export.mjs')
  const { parseTableBackup } = await import('../scripts/restore-import.mjs')

  const product = (await db.query(`
    insert into products (name, slug, description, collection, care_instructions, specifications)
    values ($1, $2, $3, $4, $5, $6::jsonb)
    returning *
  `, [
    'E2E Silk Ribbon', 'e2e-silk-ribbon', 'Soft ribbon', 'fine-silk-ribbons', 'dry clean',
    JSON.stringify([{ key: 'Material', value: '100% Mulberry Silk' }]),
  ])).rows[0]
  const sku = (await db.query(`
    insert into product_skus (product_id, sku_code, colour, colour_hex, width_mm, length_m, price_gbp, stock_qty, attributes)
    values ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
    returning *
  `, [
    product.id, 'E2E-SKU-1', 'Ivory', '#F2E8DA', 7, 10, '12.00', 25,
    JSON.stringify({ COLOR: 'Cream Wine' }),
  ])).rows[0]
  assert.match(product.search_text, /mulberry silk/)
  assert.match(sku.search_text, /ivory/)
  assert.match(sku.colour_search, /cream wine/)

  // Export path: serialised payload contains no generated columns.
  const productBuffer = serializeTableBackup({ name: 'products', order: ['id'] }, [product])
  const skuBuffer = serializeTableBackup({ name: 'product_skus', order: ['id'] }, [sku])
  const exportedProduct = JSON.parse(productBuffer.toString('utf8'))[0]
  const exportedSku = JSON.parse(skuBuffer.toString('utf8'))[0]
  for (const column of GENERATED_COLUMNS.products) {
    assert.equal(Object.hasOwn(exportedProduct, column), false, `export leaked products.${column}`)
  }
  for (const column of GENERATED_COLUMNS.product_skus) {
    assert.equal(Object.hasOwn(exportedSku, column), false, `export leaked product_skus.${column}`)
  }

  // Legacy backup path: JSON rows still carry generated columns; restore parse strips them.
  const legacyProductBuffer = Buffer.from(JSON.stringify([product]))
  const legacySkuBuffer = Buffer.from(JSON.stringify([sku]))
  const legacyProduct = parseTableBackup({ name: 'products', order: ['id'] }, legacyProductBuffer, {
    sha256: sha256(legacyProductBuffer), rows: 1,
  })[0]
  const legacySku = parseTableBackup({ name: 'product_skus', order: ['id'] }, legacySkuBuffer, {
    sha256: sha256(legacySkuBuffer), rows: 1,
  })[0]
  for (const column of GENERATED_COLUMNS.products) {
    assert.equal(Object.hasOwn(legacyProduct, column), false, `restore kept products.${column}`)
  }
  for (const column of GENERATED_COLUMNS.product_skus) {
    assert.equal(Object.hasOwn(legacySku, column), false, `restore kept product_skus.${column}`)
  }

  await db.exec('delete from product_skus; delete from products;')

  // A raw payload containing generated values is rejected by PostgreSQL (428C9).
  await assert.rejects(
    () => upsertFromJson(db, 'products', product),
    error => error.code === '428C9' || /generated/i.test(error.message)
  )

  // Restoring the stripped legacy rows succeeds and PostgreSQL recomputes the search columns.
  await upsertFromJson(db, 'products', legacyProduct)
  await assert.rejects(
    () => upsertFromJson(db, 'product_skus', sku),
    error => error.code === '428C9' || /generated/i.test(error.message)
  )
  await upsertFromJson(db, 'product_skus', legacySku)
  const restoredProduct = (await db.query('select name, search_text from products where id = $1', [product.id])).rows[0]
  const restoredSku = (await db.query(
    'select sku_code, search_text, colour_search from product_skus where id = $1', [sku.id]
  )).rows[0]
  assert.equal(restoredProduct.name, 'E2E Silk Ribbon')
  assert.match(restoredProduct.search_text, /mulberry silk/)
  assert.equal(restoredSku.sku_code, 'E2E-SKU-1')
  assert.match(restoredSku.search_text, /ivory/)
  assert.match(restoredSku.colour_search, /cream wine/)

  // New-format export -> restore round trip also works with upsert on the primary key.
  const restoringProduct = parseTableBackup({ name: 'products', order: ['id'] }, productBuffer, {
    sha256: sha256(productBuffer), rows: 1,
  })[0]
  const restoringSku = parseTableBackup({ name: 'product_skus', order: ['id'] }, skuBuffer, {
    sha256: sha256(skuBuffer), rows: 1,
  })[0]
  await upsertFromJson(db, 'products', { ...restoringProduct, name: 'Updated Ribbon' })
  await upsertFromJson(db, 'product_skus', { ...restoringSku, stock_qty: 19 })
  const updated = (await db.query(
    'select name, search_text from products where id = $1', [product.id]
  )).rows[0]
  assert.equal(updated.name, 'Updated Ribbon')
  assert.match(updated.search_text, /updated ribbon/)
  const updatedSku = (await db.query(
    'select stock_qty, colour_search from product_skus where id = $1', [sku.id]
  )).rows[0]
  assert.equal(updatedSku.stock_qty, 19)
  assert.match(updatedSku.colour_search, /ivory/)
})
