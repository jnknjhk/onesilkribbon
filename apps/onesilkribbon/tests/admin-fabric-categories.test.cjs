const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { PGlite } = require('@electric-sql/pglite')

let db
let filterFabricCatalog

before(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create table public.products (
      id uuid primary key default gen_random_uuid(),
      collection text not null,
      specifications jsonb
    );
    grant select, insert, update on public.products to service_role;
  `)
  const migration = join(__dirname, '../supabase/migrations/20261204033631_admin_fabric_categories.sql')
  await db.exec(readFileSync(migration, 'utf8'))
  await db.exec('set role service_role')
  const catalog = await import('../admin/lib/fabric-categories.js')
  filterFabricCatalog = catalog.filterFabricCatalog
})

after(async () => { await db?.close() })

async function readRules() {
  const { rows } = await db.query('select public.admin_read_fabric_categories() as rules')
  return rows[0].rules
}

test('preset counts cover the full catalog and use canonical specifications for the two filters', async () => {
  const rules = await readRules()
  assert.deepEqual(rules.categories.map(category => category.name), [
    '缎类', '乔其类', '欧根纱类', '电力纺类', '斜纹类', '双绉', '雪纺', '鬼绉',
  ])
  const rows = [
    ...Array.from({ length: 74 }, (_, index) => ({
      id: String(index),
      specifications: [{ key: '面料类型', value: 'Silk Crepe Satin' }, { key: 'Momme', value: '16 momme' }],
    })),
    { id: '74', specifications: { 'Fabric type': 'Double-Faced Satin' } },
    { id: '75', specifications: { 品类: 'Charmeuse' } },
    { id: '76' },
  ]
  const satin = rules.categories[0].id
  const result = filterFabricCatalog(rows, rules, satin, 'Crêpe Satin')
  assert.equal(result.fabricCatalog.total, 77)
  assert.equal(result.fabricCatalog.categories[0].count, 75)
  assert.equal(result.fabricCatalog.unclassified, 2)
  assert.equal(result.matched.length, 74)
  assert.deepEqual(result.matched[0].fabric, { category: '缎类', type: '真丝素绉缎', momme: 16, manual: false })
  assert.equal(result.fabricCatalog.types.find(type => type.id === 'Double-Faced Satin').count, 1)
  assert.deepEqual(filterFabricCatalog(rows, rules, 'unclassified', 'unknown').matched.map(row => row.id), ['75', '76'])
})

test('categories can be created, sorted, assigned in batches, restored to automatic, and removed atomically', async () => {
  await db.exec(`
    insert into public.products (collection, specifications) values
      ('silk-fabric', '[{"key":"Fabric type","value":"Crêpe Satin"}]'),
      ('silk-fabric', '[{"key":"Fabric type","value":"Chiffon"}]'),
      ('ribbon', '[]');
  `)
  const products = (await db.query("select * from public.products where collection = 'silk-fabric' order by id")).rows
  const productIds = products.map(product => product.id)
  const ribbon = (await db.query("select id from public.products where collection = 'ribbon'")).rows[0].id
  const [{ id: custom }] = (await db.query(
    'select public.admin_save_fabric_category(null, $1, null, $2) as id', ['特色面料', []],
  )).rows
  const assign = (ids, destination, automatic = false) =>
    db.query('select public.admin_assign_fabric_category($1, $2, $3)', [ids, destination, automatic])
  const remove = (id, destination) => db.query('select public.admin_remove_fabric_category($1, $2)', [id, destination])
  const save = (id, name, position, types) =>
    db.query('select public.admin_save_fabric_category($1, $2, $3, $4)', [id, name, position, types])

  assert.equal((await readRules()).categories.at(-1).id, custom)
  await save(custom, '精选面料', 5, ['Chiffon'])
  assert.equal((await readRules()).categories[0].name, '精选面料')
  await assert.rejects(save(null, '精选面料', 99, []), { code: '23505' })
  await assert.rejects(assign([...productIds, ribbon], custom), { code: 'P0002' })
  assert.deepEqual((await readRules()).overrides, {})

  await assign(productIds, custom)
  let rules = await readRules()
  assert.equal(filterFabricCatalog(products, rules, custom).matched.length, 2)
  assert.ok(filterFabricCatalog(products, rules, custom).matched.every(product => product.fabric.manual))

  await assign(productIds, null, true)
  rules = await readRules()
  assert.equal(filterFabricCatalog(products, rules, custom).matched.length, 1)
  assert.equal(filterFabricCatalog(products, rules, custom).matched[0].fabric.manual, false)

  await assign(productIds, custom)
  const target = rules.categories.find(category => category.name === '缎类').id
  await remove(custom, target)
  rules = await readRules()
  assert.ok(rules.categories.find(category => category.id === target).types.includes('Chiffon'))
  assert.ok(productIds.every(id => rules.overrides[id] === target))

  await remove(target, null)
  rules = await readRules()
  assert.ok(productIds.every(id => Object.hasOwn(rules.overrides, id) && rules.overrides[id] === null))
  assert.equal(filterFabricCatalog(products, rules, 'unclassified').matched.length, 2)
  assert.deepEqual((await db.query("select * from public.products where collection = 'silk-fabric' order by id")).rows, products)
})

test('anonymous and authenticated database roles cannot read or change admin fabric categories', async () => {
  const { rows } = await db.query(`
    select role,
      has_table_privilege(role, 'public.admin_fabric_categories', 'select') as category_read,
      has_table_privilege(role, 'public.admin_fabric_category_overrides', 'update') as manual_write,
      has_function_privilege(role, 'public.admin_read_fabric_categories()', 'execute') as rules_read,
      has_function_privilege(role, 'public.admin_assign_fabric_category(uuid[],uuid,boolean)', 'execute') as batch_write
    from unnest(array['anon', 'authenticated', 'service_role']) roles(role)
  `)
  for (const { role, ...privileges } of rows) {
    assert.ok(Object.values(privileges).every(value => value === (role === 'service_role')))
  }
})
