const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { PGlite } = require('@electric-sql/pglite')
const typesLib = require('../lib/fabric-types.js')
const fabricLib = require('../lib/fabric.js')
const helpers = require('../admin/api/_helpers.js')

let db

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
    grant select, insert, update, delete on public.products to service_role;
  `)
  await db.exec(readFileSync(join(__dirname, '../supabase/migrations/20261204033631_admin_fabric_categories.sql'), 'utf8'))
  await db.exec(readFileSync(join(__dirname, '../supabase/migrations/2026-12-15-admin-fabric-types.sql'), 'utf8'))
  await db.exec('set role service_role')
})

after(async () => { await db?.close() })

test('the migration seeds the 24 existing fabric types in order and removes the old category schema', async () => {
  const { rows: types } = await db.query('select * from public.fabric_types order by position')
  assert.equal(types.length, 24)
  assert.deepEqual(types.slice(0, 4).map(type => [type.value, type.slug, type.name_zh, type.name_en]), [
    ['Crêpe Satin', 'crepe-satin', '真丝素绉缎', 'Crepe Satin'],
    ['Crêpe de Chine', 'crepe-de-chine', '真丝双绉', 'Crepe de Chine'],
    ['Chiffon', 'chiffon', '真丝雪纺', 'Chiffon'],
    ['Georgette', 'georgette', '真丝乔其', 'Georgette'],
  ])
  assert.equal(types.at(-1).slug, 'phoenix-peony-jacquard-organza')
  assert.ok(types.every(type => type.is_active === true))
  const { rows: tables } = await db.query("select tablename from pg_tables where schemaname = 'public' order by tablename")
  assert.deepEqual(tables.map(row => row.tablename), ['fabric_types', 'products'])
  const { rows: functions } = await db.query("select proname from pg_proc where pronamespace = 'public'::regnamespace order by proname")
  assert.deepEqual(functions.map(row => row.proname), ['admin_delete_fabric_type', 'fabric_type_key'])
})

test('renaming a fabric type keeps its stable value and slug', async () => {
  const { rows: [before] } = await db.query("select * from public.fabric_types where value = 'Chiffon'")
  await db.query("update public.fabric_types set name_zh = $1, name_en = $2 where id = $3", ['雪纺改名', 'Silk Voile Rename', before.id])
  const { rows: [after] } = await db.query('select * from public.fabric_types where id = $1', [before.id])
  assert.equal(after.value, 'Chiffon')
  assert.equal(after.slug, 'chiffon')
  assert.equal(after.name_zh, '雪纺改名')
  assert.equal(after.name_en, 'Silk Voile Rename')
  await db.query("update public.fabric_types set name_zh = '真丝雪纺', name_en = 'Chiffon' where id = $1", [before.id])
})

test('deleting a fabric type requires a replacement and migrates every product using it atomically', async () => {
  await db.exec('delete from public.products')
  await db.exec(`
    insert into public.products (collection, specifications) values
      ('silk-fabric', '[{"key":"Fabric type","value":"Chiffon"},{"key":"Weight","value":"8 momme"}]'),
      ('silk-fabric', '[{"key":"面料类型","value":"真丝雪纺"}]'),
      ('silk-fabric', '{"Fabric type":"Silk Chiffon","Width":"140 cm"}'),
      ('silk-fabric', '[{"key":"Fabric type:","value":"Chiffon"}]'),
      ('silk-fabric', '[{"key":"Fabric type","value":"Silk  Chiffon"}]'),
      ('silk-fabric', '[{"key":"Fabric type","value":"Georgette"}]'),
      ('ribbon', '[{"key":"Fabric type","value":"Chiffon"}]');
  `)
  const { rows: [source] } = await db.query("select * from public.fabric_types where value = 'Chiffon'")
  const { rows: [replacement] } = await db.query("select * from public.fabric_types where value = 'Crêpe Satin'")
  const del = (id, target, values = []) =>
    db.query('select public.admin_delete_fabric_type($1, $2, $3) as result', [id, target, values])

  await assert.rejects(del(source.id, source.id), { code: '22023' })
  await assert.rejects(del(source.id, null), { code: '22023' })
  await assert.rejects(del(source.id, '00000000-0000-4000-8000-000000000000'), { code: 'P0002' })

  const aliases = fabricLib.FABRIC_TYPE_ALIASES[source.value]
  const { rows: [{ result }] } = await del(source.id, replacement.id, aliases)
  assert.equal(result.migratedProducts, 5)
  assert.equal(result.deleted, source.id)
  assert.equal(result.replacement, replacement.id)

  const { rows: products } = await db.query('select collection, specifications from public.products order by collection, specifications::text')
  const fabrics = products.filter(row => row.collection === 'silk-fabric')
  assert.equal(fabrics.length, 6)
  const migrated = fabrics.filter(row => JSON.stringify(row.specifications).includes('Crêpe Satin'))
  assert.equal(migrated.length, 5)
  const arrayProduct = fabrics.find(row => Array.isArray(row.specifications) && row.specifications.some(spec => spec.key === 'Weight'))
  assert.deepEqual(arrayProduct.specifications, [
    { key: 'Fabric type', value: 'Crêpe Satin' },
    { key: 'Weight', value: '8 momme' },
  ])
  const aliasKeyProduct = fabrics.find(row => Array.isArray(row.specifications) && row.specifications.some(spec => spec.key === '面料类型'))
  assert.equal(aliasKeyProduct.specifications[0].value, 'Crêpe Satin')
  const colonKeyProduct = fabrics.find(row => Array.isArray(row.specifications) && row.specifications.some(spec => spec.key === 'Fabric type:'))
  assert.equal(colonKeyProduct.specifications[0].value, 'Crêpe Satin')
  const doubleSpaceProduct = fabrics.find(row => Array.isArray(row.specifications) &&
    row.specifications.length === 1 && row.specifications[0].key === 'Fabric type' && row.specifications[0].value === 'Crêpe Satin')
  assert.ok(doubleSpaceProduct)
  assert.equal(fabrics.some(row => JSON.stringify(row.specifications).includes('Silk  Chiffon')), false)
  const objectProduct = fabrics.find(row => !Array.isArray(row.specifications) && row.specifications['Fabric type'] === 'Crêpe Satin')
  assert.equal(objectProduct.specifications.Width, '140 cm')
  assert.equal(products.find(row => row.collection === 'ribbon').specifications[0].value, 'Chiffon')

  const { rows: remaining } = await db.query('select count(*)::int as count from public.fabric_types where id = $1', [source.id])
  assert.equal(remaining[0].count, 0)
  // Restore a Chiffon row for any later checks.
  await db.query(`
    insert into public.fabric_types (value, slug, name_zh, name_en, position)
    values ('Chiffon', 'chiffon', '真丝雪纺', 'Chiffon', 30)
  `)
})

test('deleting a fabric type also migrates decomposed Unicode spellings', async () => {
  await db.exec('delete from public.products')
  await db.query(`
    insert into public.fabric_types (value, slug, name_zh, name_en, position)
    values ('Crêpe Temp', 'crepe-temp', '临时测试布种', 'Crêpe Temp', 999)
  `)
  await db.query(`
    insert into public.products (collection, specifications)
    values ('silk-fabric', $1::jsonb)
  `, [JSON.stringify([{ key: 'Fabric type', value: 'Crêpe Temp' }])])
  const { rows: [source] } = await db.query("select * from public.fabric_types where slug = 'crepe-temp'")
  const { rows: [replacement] } = await db.query("select * from public.fabric_types where slug = 'chiffon'")
  const { rows: [{ result }] } = await db.query(
    'select public.admin_delete_fabric_type($1, $2, $3) as result',
    [source.id, replacement.id, ['Crepe Temp']]
  )
  assert.equal(result.migratedProducts, 1)
  const { rows: [product] } = await db.query('select specifications from public.products')
  assert.equal(product.specifications[0].value, 'Chiffon')
})

test('anonymous and authenticated database roles cannot read or change fabric types', async () => {
  const { rows } = await db.query(`
    select role,
      has_table_privilege(role, 'public.fabric_types', 'select') as type_read,
      has_table_privilege(role, 'public.fabric_types', 'insert') as type_write,
      has_function_privilege(role, 'public.admin_delete_fabric_type(uuid,uuid,text[])', 'execute') as delete_exec
    from unnest(array['anon', 'authenticated', 'service_role']) roles(role)
  `)
  for (const { role, ...privileges } of rows) {
    assert.ok(Object.values(privileges).every(value => value === (role === 'service_role')), role)
  }
})

const fixtureTypes = [
  { id: '00000000-0000-4000-8000-000000000001', value: 'Crêpe Satin', slug: 'crepe-satin', nameZh: '真丝素绉缎', nameEn: 'Crepe Satin', position: 10, isActive: true },
  { id: '00000000-0000-4000-8000-000000000002', value: 'Crêpe de Chine', slug: 'crepe-de-chine', nameZh: '真丝双绉', nameEn: 'Crepe de Chine', position: 20, isActive: true },
  { id: '00000000-0000-4000-8000-000000000003', value: 'Chiffon', slug: 'chiffon', nameZh: '真丝雪纺', nameEn: 'Chiffon', position: 30, isActive: true },
]

test('admin catalog filtering counts managed types and shows unmanaged values separately', () => {
  const products = [
    { id: 'p1', specifications: [{ key: 'Fabric type', value: 'Silk Crepe Satin' }, { key: 'Weight', value: '19 momme' }] },
    { id: 'p2', specifications: { 'Fabric type': 'Chiffon' } },
    { id: 'p3', specifications: [{ key: '面料类型', value: '真丝双绉' }] },
    { id: 'p4', specifications: [{ key: 'Fabric type', value: 'Charmeuse' }] },
    { id: 'p5', specifications: [] },
  ]
  const result = typesLib.filterFabricCatalog(products, fixtureTypes, 'crepe-satin')
  assert.deepEqual(result.matched.map(row => row.id), ['p1'])
  assert.deepEqual(result.matched[0].fabric, { typeId: 'crepe-satin', type: '真丝素绉缎', typeEn: 'Crepe Satin', momme: 19 })
  assert.deepEqual(result.fabricCatalog.types.map(type => `${type.id}:${type.count}`),
    ['crepe-satin:1', 'crepe-de-chine:1', 'chiffon:1', 'unknown:2'])
  assert.equal(result.fabricCatalog.total, 5)
  assert.equal(result.fabricCatalog.unknown, 2)
  const unknown = typesLib.filterFabricCatalog(products, fixtureTypes, 'unknown')
  assert.deepEqual(unknown.matched.map(row => row.id), ['p4', 'p5'])
  const all = typesLib.filterFabricCatalog(products, fixtureTypes, '')
  assert.deepEqual(all.matched.map(row => row.id), ['p1', 'p2', 'p3', 'p4', 'p5'])
  assert.deepEqual(all.fabricCatalog.types.map(type => `${type.id}:${type.count}`),
    ['crepe-satin:1', 'crepe-de-chine:1', 'chiffon:1', 'unknown:2'])
})

test('managed type validation rejects duplicate or reserved names and keeps new identities derived from English names', () => {
  assert.equal(typesLib.fabricTypeNameConflict(fixtureTypes, { nameZh: '新布种', nameEn: 'Silk Velvet' }), '')
  assert.equal(typesLib.fabricTypeIdentity('Silk Velvet').slug, 'silk-velvet')
  assert.match(typesLib.fabricTypeNameConflict(fixtureTypes, { nameZh: '真丝雪纺', nameEn: 'Other' }), /中文名称/)
  assert.match(typesLib.fabricTypeNameConflict(fixtureTypes, { nameZh: '别的', nameEn: 'Crepe Satin' }), /已有布种或旧称重复|英文名称/)
  assert.match(typesLib.fabricTypeNameConflict(fixtureTypes, { nameZh: '别的', nameEn: 'Silk Chiffon' }), /已有布种或旧称重复/)
  assert.match(typesLib.fabricTypeNameConflict(fixtureTypes, { nameZh: '缎类', nameEn: 'Satin' }), /网址标识不可用/)
  assert.match(typesLib.fabricTypeNameConflict(fixtureTypes, { nameZh: '全部布种', nameEn: 'All' }), /保留名称/)
  // Editing the same row does not conflict with itself.
  assert.equal(typesLib.fabricTypeNameConflict(fixtureTypes, { id: '00000000-0000-4000-8000-000000000001', nameZh: '真丝素绉缎', nameEn: 'Crepe Satin' }), '')
  // Renaming only changes display labels; the stable URL slug is not re-derived.
  assert.equal(typesLib.fabricTypeNameConflict(fixtureTypes, { id: '00000000-0000-4000-8000-000000000003', nameZh: '新雪纺', nameEn: 'Twill' }), '')
  // New type slugs cannot be captured by another type's legacy ?type= alias.
  assert.match(typesLib.fabricTypeNameConflict(fixtureTypes, { nameZh: '新雪纺错名', nameEn: 'Silk-Chiffon' }), /网址标识重复/)
  assert.match(typesLib.fabricTypeNameConflict(fixtureTypes, { nameZh: '新缎', nameEn: 'Silk-Crepe-Satin' }), /网址标识重复/)
  assert.equal(typesLib.nextFabricTypePosition(fixtureTypes), 40)
  assert.equal(typesLib.fabricTypeUsage([{ specifications: { 'Fabric type': 'Chiffon' } }], fixtureTypes).counts.get('chiffon'), 1)
  assert.equal(typesLib.isMissingFabricTypesRelation({ code: 'PGRST205' }), true)
  assert.equal(typesLib.isMissingFabricTypesRelation({ code: '42P01' }), true)
  assert.equal(typesLib.isMissingFabricTypesRelation({ code: '57014' }), false)
})

function apiHarness(overrides = {}) {
  let rows = (overrides.types || fixtureTypes).map(type => ({ ...type }))
  const calls = []
  const audits = []
  let revalidated = 0
  const products = overrides.products || []
  const makeQuery = result => {
    const query = {
      select() { return query },
      eq() { return query },
      order() { return query },
      range(from, to) {
        if (result.range === 'products') return Promise.resolve({ data: products.slice(from, to + 1), error: null })
        return Promise.resolve({ data: rows, error: null })
      },
      maybeSingle: async () => result,
      single: async () => result,
      then(resolve, reject) { return Promise.resolve(result).then(resolve, reject) },
      insert(payload) {
        calls.push({ op: 'insert', payload })
        const created = { id: 'new-type-id', ...payload }
        rows.push({
          id: created.id, value: created.value, slug: created.slug, nameZh: created.name_zh,
          nameEn: created.name_en, position: created.position, isActive: created.is_active,
        })
        return { select: () => ({ single: async () => ({ data: { id: created.id }, error: null }) }) }
      },
      update(patch) {
        calls.push({ op: 'update', patch })
        return {
          eq: async (_column, id) => {
            calls[calls.length - 1].id = id
            const index = rows.findIndex(row => row.id === id)
            if (index !== -1) {
              rows[index] = {
                ...rows[index],
                ...(patch.name_zh !== undefined ? { nameZh: patch.name_zh } : {}),
                ...(patch.name_en !== undefined ? { nameEn: patch.name_en } : {}),
                ...(patch.position !== undefined ? { position: patch.position } : {}),
                ...(patch.is_active !== undefined ? { isActive: patch.is_active } : {}),
              }
            }
            return { error: null }
          },
        }
      },
    }
    return query
  }
  const supabase = {
    from(table) {
      calls.push({ op: 'from', table })
      return makeQuery({ range: table === 'products' ? 'products' : undefined, data: rows, error: null })
    },
    rpc: async (name, args) => {
      calls.push({ op: 'rpc', name, args })
      if (overrides.rpcError) return { data: null, error: overrides.rpcError }
      if (name === 'admin_reorder_fabric_types') {
        if (overrides.rpcReorderError) return { data: null, error: overrides.rpcReorderError }
        for (const [index, id] of (args.p_ids || []).entries()) {
          const row = rows.find(item => item.id === id)
          if (row) row.position = (index + 1) * 10
        }
        return { data: { ok: true, count: (args.p_ids || []).length }, error: null }
      }
      return { data: overrides.rpcResult || { deleted: args.p_id, replacement: args.p_replacement_id, migratedProducts: 2 }, error: null }
    },
  }
  const bindings = {
    supabase,
    verifyAdmin: async () => ({ id: 'admin' }),
    errorResponse: (error, options) => Response.json({ error: error?.message || 'error', tag: options?.tag }, { status: 500 }),
    FABRIC_COLLECTION: fabricLib.FABRIC_COLLECTION,
    FABRIC_TYPE_ALIASES: fabricLib.FABRIC_TYPE_ALIASES,
    fabricTypeIdentity: typesLib.fabricTypeIdentity,
    fabricTypeNameConflict: typesLib.fabricTypeNameConflict,
    fabricTypeUsage: typesLib.fabricTypeUsage,
    nextFabricTypePosition: typesLib.nextFabricTypePosition,
    recordAdminAction: async (...args) => { audits.push(args) },
    readAdminFabricTypes: async () => rows.map(type => ({ ...type })),
    revalidateCatalog: () => { revalidated++ },
    isMissingRelation: helpers.isMissingRelation,
    isMissingRpc: helpers.isMissingRpc,
    fetchAll: helpers.fetchAll,
    Response,
  }
  const source = readFileSync(join(__dirname, '../admin/api/fabric-types.js'), 'utf8')
    .replace(/^import[\s\S]*?from\s+['"][^'"]+['"]\s*$/gm, '')
    .replace(/^export /gm, '')
  const api = new Function(...Object.keys(bindings), `${source};return { GET, POST }`)(...Object.values(bindings))
  const request = body => ({ json: async () => body })
  return {
    api, request, calls, audits, rows,
    get revalidated() { return revalidated },
  }
}

test('admin endpoint lists types with usage counts and creates a new type with a stable slug', async () => {
  const h = apiHarness({
    products: [
      { id: 'p1', specifications: [{ key: 'Fabric type', value: 'Chiffon' }] },
      { id: 'p2', specifications: [{ key: 'Fabric type', value: 'Chiffon' }] },
    ],
  })
  const list = await (await h.api.GET()).json()
  assert.equal(list.types.length, 3)
  assert.equal(list.types.find(type => type.id === '00000000-0000-4000-8000-000000000003').count, 2)

  const created = await h.api.POST(h.request({ action: 'create', nameZh: '真丝天鹅绒', nameEn: 'Silk Velvet' }))
  assert.equal(created.status, 200)
  assert.deepEqual(await created.json(), { id: 'new-type-id' })
  const insert = h.calls.find(call => call.op === 'insert')
  assert.equal(insert.payload.value, 'silk-velvet')
  assert.equal(insert.payload.slug, 'silk-velvet')
  assert.equal(insert.payload.name_zh, '真丝天鹅绒')
  assert.equal(insert.payload.position, 40)
  assert.equal(h.audits[0][1], 'fabric-type.create')
  assert.equal(h.revalidated, 1)

  const duplicate = await h.api.POST(h.request({ action: 'create', nameZh: '真丝雪纺', nameEn: 'Other Name' }))
  assert.equal(duplicate.status, 400)
  const reserved = await h.api.POST(h.request({ action: 'create', nameZh: '新缎类', nameEn: 'Satin' }))
  assert.equal(reserved.status, 400)
  assert.match((await reserved.json()).error, /网址标识不可用/)
})

test('admin endpoint renames display labels without touching value or slug, toggles active and reorders', async () => {
  const h = apiHarness()
  const update = await h.api.POST(h.request({
    action: 'update', id: '00000000-0000-4000-8000-000000000001', nameZh: '真丝素绉缎改名', nameEn: 'Crepe Satin Renamed', isActive: false,
  }))
  assert.equal(update.status, 200)
  const call = h.calls.find(item => item.op === 'update')
  assert.equal(Object.hasOwn(call.patch, 'value'), false)
  assert.equal(Object.hasOwn(call.patch, 'slug'), false)
  assert.equal(call.patch.name_zh, '真丝素绉缎改名')
  assert.equal(call.patch.is_active, false)
  assert.equal(h.rows.find(row => row.id === '00000000-0000-4000-8000-000000000001').value, 'Crêpe Satin')
  assert.equal(h.rows.find(row => row.id === '00000000-0000-4000-8000-000000000001').slug, 'crepe-satin')

  const conflict = await h.api.POST(h.request({ action: 'update', id: '00000000-0000-4000-8000-000000000002', nameZh: '真丝素绉缎改名', nameEn: 'Crepe de Chine' }))
  assert.equal(conflict.status, 400)

  const reorderIds = ['00000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002']
  const callsBeforeReorder = h.calls.length
  const reordered = await h.api.POST(h.request({ action: 'reorder', ids: reorderIds }))
  assert.equal(reordered.status, 200)
  const reorderCalls = h.calls.slice(callsBeforeReorder)
  const reorderCall = reorderCalls.find(call => call.op === 'rpc' && call.name === 'admin_reorder_fabric_types')
  assert.deepEqual(reorderCall.args, { p_ids: reorderIds })
  assert.equal(reorderCalls.some(call => call.op === 'update'), false, 'reorder must not update rows one by one')
  assert.deepEqual(h.rows.map(row => `${row.id}:${row.position}`), ['00000000-0000-4000-8000-000000000001:20', '00000000-0000-4000-8000-000000000002:30', '00000000-0000-4000-8000-000000000003:10'])
  const badOrder = await h.api.POST(h.request({ action: 'reorder', ids: ['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002'] }))
  assert.equal(badOrder.status, 400)
})

test('admin reorder reports missing migration and conflict/validation RPC errors without audit or revalidation', async () => {
  for (const [error, status] of [
    [{ code: 'PGRST202', message: 'missing function' }, 503],
    [{ code: 'P0002', message: 'fabric_types_changed' }, 409],
    [{ code: '22023', message: 'invalid_fabric_type_order' }, 400],
    [{ code: 'XX000', message: 'database failure' }, 500],
  ]) {
    const h = apiHarness({ rpcReorderError: error })
    const args = { action: 'reorder', ids: ['00000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002'] }
    const response = await h.api.POST(h.request(args))
    assert.equal(response.status, status)
    assert.equal(h.audits.length, 0)
    assert.equal(h.revalidated, 0)
    assert.deepEqual(h.rows.map(row => row.position), [10, 20, 30], 'failed reorder leaves positions unchanged')
  }
})

test('admin endpoint requires a replacement to delete and passes legacy source spellings to the transaction', async () => {
  const h = apiHarness()
  const missing = await h.api.POST(h.request({ action: 'delete', id: '00000000-0000-4000-8000-000000000001' }))
  assert.equal(missing.status, 400)
  assert.match((await missing.json()).error, /替换/)
  const same = await h.api.POST(h.request({ action: 'delete', id: '00000000-0000-4000-8000-000000000001', replacementId: '00000000-0000-4000-8000-000000000001' }))
  assert.equal(same.status, 400)
  const deleted = await h.api.POST(h.request({ action: 'delete', id: '00000000-0000-4000-8000-000000000001', replacementId: '00000000-0000-4000-8000-000000000002' }))
  assert.equal(deleted.status, 200)
  assert.equal((await deleted.json()).result.migratedProducts, 2)
  const rpc = h.calls.find(call => call.op === 'rpc')
  assert.equal(rpc.name, 'admin_delete_fabric_type')
  assert.equal(rpc.args.p_id, '00000000-0000-4000-8000-000000000001')
  assert.equal(rpc.args.p_replacement_id, '00000000-0000-4000-8000-000000000002')
  assert.ok(rpc.args.p_source_values.includes('Crêpe Satin'))
  assert.ok(rpc.args.p_source_values.includes('Silk Crepe Satin'))
  assert.ok(rpc.args.p_source_values.includes('真丝素绉缎'))
  assert.equal(h.audits[0][1], 'fabric-type.delete')

  const unavailable = apiHarness({ rpcError: { code: 'PGRST202', message: 'missing' } })
  const response = await unavailable.api.POST(unavailable.request({ action: 'delete', id: '00000000-0000-4000-8000-000000000001', replacementId: '00000000-0000-4000-8000-000000000002' }))
  assert.equal(response.status, 503)
})

test('admin reorder migration updates every position atomically and rolls back invalid lists', async () => {
  const reorderDb = new PGlite()
  try {
    await reorderDb.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create table public.products (
        id uuid primary key default gen_random_uuid(),
        collection text not null,
        specifications jsonb
      );
      grant select, insert, update, delete on public.products to service_role;
    `)
    const adminCategories = readFileSync(join(__dirname, '../supabase/migrations/20261204033631_admin_fabric_categories.sql'), 'utf8')
    const adminTypes = readFileSync(join(__dirname, '../supabase/migrations/2026-12-15-admin-fabric-types.sql'), 'utf8')
    const reorder = readFileSync(join(__dirname, '../supabase/migrations/2026-12-19-admin-reorder-fabric-types.sql'), 'utf8')
    await reorderDb.exec(adminCategories)
    await reorderDb.exec(adminTypes)
    await reorderDb.exec(reorder)
    await reorderDb.exec(reorder) // forward migrations must be repeatable
    await reorderDb.exec('set role service_role')

    const initial = (await reorderDb.query('select id, position from public.fabric_types order by position')).rows
    assert.equal(initial.length, 24)
    const ids = initial.map(row => row.id).reverse()
    const result = (await reorderDb.query('select public.admin_reorder_fabric_types($1) result', [ids])).rows[0].result
    assert.equal(result.count, 24)
    const ordered = (await reorderDb.query('select id, position from public.fabric_types order by position, id')).rows
    assert.deepEqual(ordered.map(row => row.id), ids)
    assert.deepEqual(ordered.map(row => row.position), ids.map((_, index) => (index + 1) * 10))

    const before = ordered.map(row => `${row.id}:${row.position}`)
    await assert.rejects(reorderDb.query('select public.admin_reorder_fabric_types($1)', [ids.slice(0, -1)]), { code: 'P0002' })
    await assert.rejects(reorderDb.query('select public.admin_reorder_fabric_types($1)', [[...ids.slice(0, -1), ids[0]]]), { code: '22023' })
    const unknown = ['00000000-0000-4000-8000-000000000000', ...ids.slice(1)]
    await assert.rejects(reorderDb.query('select public.admin_reorder_fabric_types($1)', [unknown]), { code: 'P0002' })
    await assert.rejects(reorderDb.query('select public.admin_reorder_fabric_types($1)', [null]), { code: '22023' })
    const after = (await reorderDb.query('select id, position from public.fabric_types order by position, id')).rows
      .map(row => `${row.id}:${row.position}`)
    assert.deepEqual(after, before, 'failed reorder leaves every position unchanged')

    const { rows: [privileges] } = await reorderDb.query(`
      select
        has_function_privilege('anon', 'public.admin_reorder_fabric_types(uuid[])', 'execute') as anon_exec,
        has_function_privilege('authenticated', 'public.admin_reorder_fabric_types(uuid[])', 'execute') as user_exec,
        has_function_privilege('service_role', 'public.admin_reorder_fabric_types(uuid[])', 'execute') as service_exec
    `)
    assert.deepEqual(privileges, { anon_exec: false, user_exec: false, service_exec: true })
  } finally {
    await reorderDb.close()
  }
})

test('public fabric type rows omit the admin-only Chinese name', () => {
  const publicTypes = fixtureTypes.map(typesLib.toPublicFabricType)
  assert.ok(publicTypes.every(type => !Object.hasOwn(type, 'nameZh')))
  assert.equal(publicTypes[0].nameEn, 'Crepe Satin')
  assert.equal(publicTypes[0].slug, 'crepe-satin')
})

test('public storefront types resolve every legacy Chinese label independent of admin renames', async () => {
  const { rows } = await db.query('select id, value, slug, name_zh, name_en, position, is_active from public.fabric_types order by position')
  const publicTypes = rows.map(typesLib.toPublicFabricType).filter(Boolean)
  assert.equal(publicTypes.length, 24)
  assert.ok(publicTypes.every(type => !Object.hasOwn(type, 'nameZh')))
  assert.equal(fabricLib.findFabricType('欧根纱', publicTypes)?.slug, 'organza')
  assert.equal(fabricLib.findFabricType('丝毛缎', publicTypes)?.slug, 'silk-wool-satin')
  assert.equal(fabricLib.findFabricType('弹力缎', publicTypes)?.slug, 'stretch-satin')
  assert.equal(fabricLib.findFabricType('丝棉纺', publicTypes)?.slug, 'silk-cotton-habotai')
  assert.equal(fabricLib.fabricTypeSlug('欧根纱'), 'organza')
  assert.equal(fabricLib.fabricTypeSlug('丝毛缎'), 'silk-wool-satin')

  const renamedPublic = publicTypes.map(type => type.slug === 'stretch-satin'
    ? { ...type, nameEn: 'Relabelled Satin' }
    : type)
  assert.equal(fabricLib.findFabricType('弹力缎', renamedPublic)?.slug, 'stretch-satin')
  assert.equal(fabricLib.findFabricType('Stretch Satin', renamedPublic)?.slug, 'stretch-satin')
  assert.equal(fabricLib.findFabricType('Relabelled Satin', renamedPublic)?.slug, 'stretch-satin')
  const { matchesFabricType } = require('../lib/fabric-seo.js')
  assert.equal(matchesFabricType({
    collection: 'silk-fabric',
    specifications: [{ key: 'Fabric type', value: '欧根纱' }],
  }, 'organza'), true)
})
