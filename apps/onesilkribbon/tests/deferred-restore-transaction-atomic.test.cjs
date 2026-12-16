const { test, before, after, beforeEach } = require('node:test')
const assert = require('node:assert/strict')
const { PGlite } = require('@electric-sql/pglite')

const CUSTOMER_TABLE = { name: 'customers', order: ['id'] }
const ORDER_TABLE = { name: 'orders', order: ['id'] }
const FABRIC_TABLE = { name: 'fabric_types', order: ['id'] }
const PRODUCT_TABLE = { name: 'products', order: ['id'] }
const AUDIT_TABLE = { name: 'admin_audit_log', order: ['id'] }

const CUSTOMER_ID = '10000000-0000-4000-8000-000000000001'
const NEW_CUSTOMER_ID = '10000000-0000-4000-8000-000000000002'
const ORDER_ID = '20000000-0000-4000-8000-000000000001'
const ORDER_ID_2 = '20000000-0000-4000-8000-000000000002'
const FABRIC_SEED_ID = '30000000-0000-4000-8000-000000000001'
const FABRIC_BACKUP_ID = '30000000-0000-4000-8000-000000000002'
const PRODUCT_ID = '40000000-0000-4000-8000-000000000001'

let db

before(async () => {
  db = new PGlite()
  await db.exec(`
    create table public.customers (
      id uuid primary key,
      email text unique not null,
      first_name text
    );
    create table public.orders (
      id uuid primary key,
      order_number text unique not null,
      customer_id uuid references public.customers(id),
      total_gbp numeric(10,2) not null check (total_gbp >= 0)
    );
    create table public.fabric_types (
      id uuid primary key,
      slug text unique not null,
      value text unique not null,
      name_zh text
    );
    create table public.products (
      id uuid primary key,
      name text not null,
      search_text text generated always as (lower(name)) stored
    );
    create table public.admin_audit_log (
      id bigserial primary key,
      actor_email text not null,
      action text not null,
      target_type text,
      target_id text,
      detail jsonb not null default '{}'::jsonb,
      created_at timestamptz not null default now()
    );
  `)
})

beforeEach(async () => {
  await db.exec(`
    truncate table public.customers, public.orders, public.fabric_types,
      public.products, public.admin_audit_log restart identity cascade
  `)
})

after(async () => { await db?.close() })

const adapter = () => ({ query: (sql, params) => db.query(sql, params) })

test('apply requires a PostgreSQL connection string from SUPABASE_DB_URL or DATABASE_URL', async () => {
  const {
    postgresConnectionString, requirePostgresConnectionString,
  } = await import('../scripts/restore-import.mjs')

  assert.equal(postgresConnectionString({}), null)
  assert.equal(postgresConnectionString({ SUPABASE_DB_URL: '   ', DATABASE_URL: '\t' }), null)
  assert.equal(
    postgresConnectionString({ SUPABASE_DB_URL: ' postgresql://a ', DATABASE_URL: 'postgresql://b' }),
    'postgresql://a'
  )
  assert.equal(
    postgresConnectionString({ SUPABASE_DB_URL: '  ', DATABASE_URL: 'postgres://localhost/db' }),
    'postgres://localhost/db'
  )
  assert.throws(() => requirePostgresConnectionString({}), /SUPABASE_DB_URL.*DATABASE_URL/)
  assert.throws(() => requirePostgresConnectionString({ DATABASE_URL: 'mysql://user:pass@localhost/db' }), /postgresql/)
  assert.equal(
    requirePostgresConnectionString({ DATABASE_URL: 'postgresql://user:pass@localhost/db' }),
    'postgresql://user:pass@localhost/db'
  )
})

test('a failure in a later table rolls back writes from earlier tables', async () => {
  const { restoreDatabaseTransaction } = await import('../scripts/restore-import.mjs')
  await db.query(
    'insert into public.customers (id, email, first_name) values ($1, $2, $3)',
    [CUSTOMER_ID, 'keep@example.test', 'Original']
  )
  const loaded = [
    {
      table: CUSTOMER_TABLE,
      rows: [
        { id: CUSTOMER_ID, email: 'keep@example.test', first_name: 'Changed' },
        { id: NEW_CUSTOMER_ID, email: 'new@example.test', first_name: 'New' },
      ],
    },
    {
      table: ORDER_TABLE,
      rows: [
        { id: ORDER_ID, order_number: 'OSR-1', customer_id: NEW_CUSTOMER_ID, total_gbp: '12.50' },
        { id: ORDER_ID_2, order_number: 'OSR-2', customer_id: NEW_CUSTOMER_ID, total_gbp: '-1.00' },
      ],
    },
  ]

  await assert.rejects(
    () => restoreDatabaseTransaction(adapter(), loaded, {
      tables: [CUSTOMER_TABLE, ORDER_TABLE], force: true, log: () => {},
    }),
    error => {
      assert.match(error.message, /orders 写入失败/)
      assert.match(error.message, /回滚/)
      assert.match(error.message, /没有任何数据被写入/)
      return true
    }
  )

  const customers = (await db.query(
    'select id, email, first_name from public.customers order by email'
  )).rows
  assert.deepEqual(customers, [{ id: CUSTOMER_ID, email: 'keep@example.test', first_name: 'Original' }])
  const orders = (await db.query('select count(*)::int as count from public.orders')).rows[0]
  assert.equal(orders.count, 0)
})

test('successful restore commits all upserts in one transaction including the first table update', async () => {
  const { restoreDatabaseTransaction } = await import('../scripts/restore-import.mjs')
  await db.query(
    'insert into public.customers (id, email, first_name) values ($1, $2, $3)',
    [CUSTOMER_ID, 'keep@example.test', 'Original']
  )
  const loaded = [
    {
      table: CUSTOMER_TABLE,
      rows: [
        { id: CUSTOMER_ID, email: 'keep@example.test', first_name: 'Updated' },
        { id: NEW_CUSTOMER_ID, email: 'new@example.test', first_name: 'New' },
      ],
    },
    {
      table: ORDER_TABLE,
      rows: [
        { id: ORDER_ID, order_number: 'OSR-1', customer_id: NEW_CUSTOMER_ID, total_gbp: '12.50' },
      ],
    },
  ]

  const result = await restoreDatabaseTransaction(adapter(), loaded, {
    tables: [CUSTOMER_TABLE, ORDER_TABLE], force: true, log: () => {},
  })
  assert.deepEqual(result.written, ['customers', 'orders'])

  const customers = (await db.query(
    'select id, email, first_name from public.customers order by email'
  )).rows
  assert.deepEqual(customers, [
    { id: CUSTOMER_ID, email: 'keep@example.test', first_name: 'Updated' },
    { id: NEW_CUSTOMER_ID, email: 'new@example.test', first_name: 'New' },
  ])
  const orders = (await db.query(
    'select id, order_number, customer_id from public.orders'
  )).rows
  assert.deepEqual(orders, [{
    id: ORDER_ID, order_number: 'OSR-1', customer_id: NEW_CUSTOMER_ID,
  }])
})

test('non-empty and natural-key guards roll back before writing anything', async () => {
  const { restoreDatabaseTransaction } = await import('../scripts/restore-import.mjs')
  await db.query(
    'insert into public.customers (id, email, first_name) values ($1, $2, $3)',
    [CUSTOMER_ID, 'taken@example.test', 'Existing']
  )
  const loaded = [{
    table: CUSTOMER_TABLE,
    rows: [{ id: NEW_CUSTOMER_ID, email: 'taken@example.test', first_name: 'Backup' }],
  }]

  await assert.rejects(
    () => restoreDatabaseTransaction(adapter(), loaded, {
      tables: [CUSTOMER_TABLE], force: false, log: () => {},
    }),
    /目标库不是空的/
  )
  await assert.rejects(
    () => restoreDatabaseTransaction(adapter(), loaded, {
      tables: [CUSTOMER_TABLE], force: true, log: () => {},
    }),
    /自然键冲突/
  )

  const customers = (await db.query(
    'select id, email, first_name from public.customers'
  )).rows
  assert.deepEqual(customers, [
    { id: CUSTOMER_ID, email: 'taken@example.test', first_name: 'Existing' },
  ])
})

test('fabric_types rows are aligned to existing target ids inside the transaction', async () => {
  const { restoreDatabaseTransaction } = await import('../scripts/restore-import.mjs')
  await db.query(
    'insert into public.fabric_types (id, slug, value, name_zh) values ($1, $2, $3, $4)',
    [FABRIC_SEED_ID, 'crepe-satin', 'Crêpe Satin', '旧名称']
  )
  const loaded = [{
    table: FABRIC_TABLE,
    rows: [{
      id: FABRIC_BACKUP_ID, slug: 'crepe-satin', value: 'Crêpe Satin', name_zh: '真丝素绉缎',
    }],
  }]

  await restoreDatabaseTransaction(adapter(), loaded, {
    tables: [FABRIC_TABLE], force: true, log: () => {},
  })

  const rows = (await db.query(
    'select id, slug, value, name_zh from public.fabric_types'
  )).rows
  assert.deepEqual(rows, [{
    id: FABRIC_SEED_ID, slug: 'crepe-satin', value: 'Crêpe Satin', name_zh: '真丝素绉缎',
  }])
})

test('stripped legacy generated columns restore via upsert and are recomputed by PostgreSQL', async () => {
  const { parseTableBackup, restoreDatabaseTransaction } = await import('../scripts/restore-import.mjs')
  const legacy = Buffer.from(JSON.stringify([
    { id: PRODUCT_ID, name: 'Silk Ribbon', search_text: 'stale value' },
  ]))
  const rows = parseTableBackup(PRODUCT_TABLE, legacy, { rows: 1 })
  assert.deepEqual(rows, [{ id: PRODUCT_ID, name: 'Silk Ribbon' }])

  await restoreDatabaseTransaction(adapter(), [{ table: PRODUCT_TABLE, rows }], {
    tables: [PRODUCT_TABLE], log: () => {},
  })

  const product = (await db.query(
    'select id, name, search_text from public.products where id = $1', [PRODUCT_ID]
  )).rows[0]
  assert.deepEqual(product, { id: PRODUCT_ID, name: 'Silk Ribbon', search_text: 'silk ribbon' })
})

test('admin_audit_log restore inside the transaction is idempotent on retry', async () => {
  const { restoreDatabaseTransaction } = await import('../scripts/restore-import.mjs')
  const base = {
    actor_email: 'owner@example.test',
    action: 'product.update',
    target_type: 'product',
    target_id: 'p1',
    detail: { z: 2, a: 1 },
    created_at: '2026-12-01T00:00:00+00:00',
  }
  const loaded = [{
    table: AUDIT_TABLE,
    rows: [
      { id: 1, ...base },
      { id: 2, ...base, action: 'product.create', detail: { a: 1 } },
    ],
  }]

  const first = await restoreDatabaseTransaction(adapter(), loaded, {
    tables: [AUDIT_TABLE], log: () => {},
  })
  assert.deepEqual(first.written, ['admin_audit_log'])
  const restored = (await db.query(
    'select id, action from public.admin_audit_log order by id'
  )).rows
  assert.deepEqual(restored.map(row => [Number(row.id), row.action]), [
    [1, 'product.update'],
    [2, 'product.create'],
  ])

  const second = await restoreDatabaseTransaction(adapter(), loaded, {
    tables: [AUDIT_TABLE], force: true, log: () => {},
  })
  assert.equal(second.auditSkipped, 2)
  const count = (await db.query(
    'select count(*)::int as count from public.admin_audit_log'
  )).rows[0].count
  assert.equal(count, 2)
})
