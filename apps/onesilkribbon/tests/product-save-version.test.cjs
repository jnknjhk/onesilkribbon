const { test } = require('node:test')
const assert = require('node:assert/strict')
const { PGlite } = require('@electric-sql/pglite')
const fs = require('node:fs')
const path = require('node:path')

const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8')

test('versioned product save only accepts the version the editor loaded', async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create table products(id uuid primary key, updated_at timestamptz not null default now());
      create function admin_save_product(jsonb, jsonb, jsonb)
      returns jsonb language sql as $$ select jsonb_build_object('called', true) $$;
    `)
    await db.exec(read('supabase/migrations/2026-12-15-product-save-version.sql'))
    const id = '00000000-0000-4000-8000-000000000001'
    await db.exec(`insert into products(id, updated_at) values ('${id}', '2026-12-01T00:00:00Z')`)
    const save = (productId, version) => db.query(
      'select admin_save_product_versioned($1::jsonb, $2::jsonb, $3::jsonb, $4::timestamptz) as data',
      [JSON.stringify({ id: productId }), '[]', '[]', version]
    )

    assert.deepEqual((await save(id, '2026-12-01T00:00:00Z')).rows[0].data, { called: true })
    assert.deepEqual((await save(id, null)).rows[0].data, { called: true })
    await assert.rejects(save(id, '2026-12-01T00:00:01Z'), /product_conflict/)
    await assert.rejects(save('00000000-0000-4000-8000-000000000002', '2026-12-01T00:00:00Z'), /product_not_found/)
    assert.equal((await db.query(
      "select has_function_privilege('authenticated','admin_save_product_versioned(jsonb,jsonb,jsonb,timestamptz)','EXECUTE') as ok"
    )).rows[0].ok, false)
  } finally { await db.close() }
})
