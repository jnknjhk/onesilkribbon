const { test } = require('node:test')
const assert = require('node:assert/strict')
const { PGlite } = require('@electric-sql/pglite')
const fs = require('node:fs')
const path = require('node:path')

const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8')

test('legacy 4-arg versioned product save takes media locks before the product row', async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create table public.products(id uuid primary key, updated_at timestamptz not null default now());
      create table public.lock_log(seq serial primary key, event text not null);
      create or replace function public.admin_lock_media_refs(p_payload jsonb)
      returns void language plpgsql security definer set search_path = public as $$
      begin
        insert into public.lock_log(event) values ('media');
      end $$;
      create or replace function public.admin_save_product(
        p_product jsonb, p_skus jsonb, p_deleted_sku_ids jsonb
      ) returns jsonb language plpgsql security definer set search_path = public as $$
      begin
        insert into public.lock_log(event) values ('save');
        return jsonb_build_object('called', true);
      end $$;
    `)
    await db.exec(read('supabase/migrations/2026-12-15-product-save-version.sql'))
    await db.exec(read('supabase/migrations/2026-12-17-product-save-idempotency.sql'))
    // Forward migrations must also be safe to re-run.
    await db.exec(read('supabase/migrations/2026-12-17-product-save-idempotency.sql'))

    const definition = (await db.query(
      "select pg_get_functiondef('public.admin_save_product_versioned(jsonb,jsonb,jsonb,timestamptz)'::regprocedure) as def"
    )).rows[0].def
    const lockIndex = definition.indexOf('admin_lock_media_refs')
    const rowLockIndex = definition.search(/for\s+update/i)
    assert.match(definition, /admin_save_product_requested/)
    assert.match(definition, /null::uuid/)
    assert.equal(rowLockIndex, -1, '4-arg wrapper must not lock the product row before delegating')
    assert.ok(lockIndex === -1 || rowLockIndex === -1 || lockIndex < rowLockIndex)

    const id = '00000000-0000-4000-8000-000000000001'
    await db.exec(`insert into public.products(id, updated_at) values ('${id}', '2026-12-01T00:00:00Z')`)
    const save = (productId, version) => db.query(
      'select public.admin_save_product_versioned($1::jsonb, $2::jsonb, $3::jsonb, $4::timestamptz) as data',
      [JSON.stringify({
        id: productId,
        images: ['https://onesilkribbon.com/storage/v1/object/public/media/product/a.jpg'],
      }), '[]', '[]', version]
    )

    await db.exec('truncate public.lock_log')
    assert.deepEqual((await save(id, '2026-12-01T00:00:00Z')).rows[0].data, { called: true })
    const events = (await db.query('select event from public.lock_log order by seq')).rows.map(row => row.event)
    assert.deepEqual(events, ['media', 'save'],
      'media advisory locks must be taken before the product row/save, matching the newer wrappers')

    await db.exec('truncate public.lock_log')
    await assert.rejects(save(id, '2026-12-01T00:00:01Z'), /product_conflict/)
    await assert.rejects(save('00000000-0000-4000-8000-000000000002', '2026-12-01T00:00:00Z'), /product_not_found/)

    await db.exec('truncate public.lock_log')
    assert.deepEqual((await save(id, null)).rows[0].data, { called: true })
    assert.deepEqual((await db.query('select event from public.lock_log order by seq')).rows.map(row => row.event), ['save'])

    const privileges = (await db.query(`
      select
        has_function_privilege('authenticated',
          'public.admin_save_product_versioned(jsonb,jsonb,jsonb,timestamptz)', 'EXECUTE') as auth_exec,
        has_function_privilege('anon',
          'public.admin_save_product_versioned(jsonb,jsonb,jsonb,timestamptz)', 'EXECUTE') as anon_exec,
        has_function_privilege('service_role',
          'public.admin_save_product_versioned(jsonb,jsonb,jsonb,timestamptz)', 'EXECUTE') as service_exec
    `)).rows[0]
    assert.deepEqual(privileges, { auth_exec: false, anon_exec: false, service_exec: true })
  } finally {
    await db.close()
  }
})
