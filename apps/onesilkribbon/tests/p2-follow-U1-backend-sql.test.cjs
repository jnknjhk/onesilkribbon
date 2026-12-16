const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { PGlite } = require('@electric-sql/pglite')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, 'supabase', file), 'utf8')
const manifest = [...read('migrations/MANIFEST.md')
  .matchAll(/^\|\s*\d+\s*\|\s*`([^`]+\.sql)`\s*\|/gm)].map(match => match[1])

let db
const rows = async (sql, params) => (await db.query(sql, params)).rows
const row = async (sql, params) => (await rows(sql, params))[0]
const uuid = () => crypto.randomUUID()

const baseProduct = (slug, extra = {}) => ({
  name: `Product ${slug}`,
  slug,
  description: 'Description',
  collection: 'hand-frayed-silk-ribbons',
  is_active: true,
  is_featured: false,
  sort_order: 0,
  images: [],
  attribute_config: [],
  specifications: [],
  ...extra,
})

const baseSku = (colour, extra = {}) => ({
  attributes: { Colour: colour },
  colour,
  colour_hex: '#AABBCC',
  price_gbp: '10.00',
  stock_qty: 2,
  is_active: true,
  images: [],
  ...extra,
})

const save = (product, skus = [], deleted = '[]', requestId) => requestId
  ? db.query('select admin_save_product($1::jsonb,$2::jsonb,$3::jsonb,$4::uuid) result',
    [JSON.stringify(product), JSON.stringify(skus), deleted, requestId])
  : db.query('select admin_save_product($1::jsonb,$2::jsonb,$3::jsonb) result',
    [JSON.stringify(product), JSON.stringify(skus), deleted])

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
  for (const file of manifest) await db.exec(read(path.join('migrations', file)))
  // New forward migrations must be safe to re-run.
  for (const file of manifest.slice(manifest.indexOf('2026-12-16-dashboard-low-stock-price.sql') + 1)) {
    await db.exec(read(path.join('migrations', file)))
  }
})

after(async () => { await db?.close() })

test('admin_save_product and admin_insert_sku parse width/length strictly in mm/m', async () => {
  const skus = [
    baseSku('Inch', { attributes: { Width: '0.5"', Length: '1 Yard' } }),
    baseSku('Metric', { attributes: { 宽度: '20', Length: '10m' }, width_mm: 999, length_m: 999 }),
    baseSku('Fallback', { attributes: {}, width_mm: 90, length_m: 3 }),
    baseSku('Mixed', { attributes: { Width: '7.5mm', Length: '10m' } }),
    baseSku('WrongUnit', { attributes: { Width: '10m', Length: '30mm' } }),
  ]
  const result = (await save(baseProduct('dim-strict'), skus)).rows[0].result
  const saved = await rows('select id, colour, width_mm, length_m from product_skus where product_id=$1 order by colour', [result.id])
  const byColour = Object.fromEntries(saved.map(item => [item.colour, item]))
  assert.deepEqual([byColour.Inch.width_mm, byColour.Inch.length_m], [null, null])
  assert.deepEqual([byColour.Metric.width_mm, byColour.Metric.length_m], [20, 10])
  assert.deepEqual([byColour.Fallback.width_mm, byColour.Fallback.length_m], [90, 3])
  assert.deepEqual([byColour.Mixed.width_mm, byColour.Mixed.length_m], [null, 10])
  assert.deepEqual([byColour.WrongUnit.width_mm, byColour.WrongUnit.length_m], [null, null])

  const metricId = saved.find(item => item.colour === 'Metric').id
  // Update with changed stock (stock branch 1): invalid attributes clear the columns.
  await db.query('select admin_save_product($1::jsonb,$2::jsonb)',
    [JSON.stringify({ id: result.id }), JSON.stringify([{
      id: metricId, loaded_stock_qty: 2, stock_qty: 4,
      attributes: { width: '13mm', Length: '1 Yard' }, colour: 'Metric', colour_hex: '#AABBCC',
    }])])
  let updated = await row('select width_mm, length_m from product_skus where id=$1', [metricId])
  assert.deepEqual([updated.width_mm, updated.length_m], [13, null])

  // Update with unchanged stock (stock branch 2): valid values are stored.
  await db.query('select admin_save_product($1::jsonb,$2::jsonb)',
    [JSON.stringify({ id: result.id }), JSON.stringify([{
      id: metricId, loaded_stock_qty: 4, stock_qty: 4,
      attributes: { Width: '12 mm', Length: '5' }, colour: 'Metric', colour_hex: '#AABBCC',
    }])])
  updated = await row('select width_mm, length_m from product_skus where id=$1', [metricId])
  assert.deepEqual([updated.width_mm, updated.length_m], [12, 5])

  const inserted = await row('select admin_insert_sku($1,$2,$3::jsonb) as id', [result.id, 'dim-strict', JSON.stringify({
    attributes: { Width: '0.5"', Length: '1 Yard' }, colour: 'Inserted', colour_hex: '#FFFFFF',
    width_mm: 77, length_m: 4, price_gbp: '5.00', stock_qty: 1, images: [],
  })])
  const insertedRow = await row('select width_mm, length_m from product_skus where id=$1', [inserted.id])
  // Attribute values take precedence over stale fallback columns, including invalid ones.
  assert.deepEqual([insertedRow.width_mm, insertedRow.length_m], [null, null])
  assert.equal((await row('select admin_parse_dimension($1,$2) as v', ['90 mm', 'mm'])).v, 90)
  assert.equal((await row('select admin_parse_dimension($1,$2) as v', ['0.5"', 'mm'])).v, null)
  assert.equal((await row('select admin_parse_dimension($1,$2) as v', ['1 Yard', 'm'])).v, null)
  assert.equal((await row('select admin_parse_dimension($1,$2) as v', ['10m', 'm'])).v, 10)
  assert.equal((await row('select admin_parse_dimension($1,$2) as v', ['10m', 'mm'])).v, null)
})

test('wrong JSON types raise instead of being silently cleared and missing keys preserve fields', async () => {
  await assert.rejects(save(baseProduct('bad-images', { images: null }), []), /invalid_images/)
  await assert.rejects(save(baseProduct('bad-config', { attribute_config: {} }), []), /invalid_attribute_config/)
  await assert.rejects(save(baseProduct('bad-sku-attr'), [baseSku('Red', { attributes: null })]), /invalid_attributes/)
  await assert.rejects(save(baseProduct('bad-sku-attr2'), [baseSku('Red', { attributes: [] })]), /invalid_attributes/)
  assert.deepEqual((await row("select admin_text_array(null::jsonb) as v")).v, [])
  assert.deepEqual((await row("select admin_json_array(null::jsonb) as v")).v, [])
  await assert.rejects(db.query("select admin_text_array('null'::jsonb)"), /invalid_images/)
  await assert.rejects(db.query("select admin_json_array('{}'::jsonb)"), /invalid_attribute_config/)

  const created = (await save(baseProduct('type-preserve', { images: ['one.jpg'], attribute_config: [{ name: 'Colour' }] }),
    [baseSku('Red', { images: ['sku.jpg'] })])).rows[0].result
  await assert.rejects(db.query('select admin_save_product($1::jsonb,$2::jsonb)',
    [JSON.stringify({ id: created.id, images: null }), '[]']), /invalid_images/)
  await assert.rejects(db.query('select admin_save_product($1::jsonb,$2::jsonb)',
    [JSON.stringify({ id: created.id, attribute_config: {} }), '[]']), /invalid_attribute_config/)
  const sku = await row('select id from product_skus where product_id=$1', [created.id])
  await assert.rejects(db.query('select admin_save_product($1::jsonb,$2::jsonb)',
    [JSON.stringify({ id: created.id }), JSON.stringify([{ id: sku.id, loaded_stock_qty: 2, stock_qty: 2, attributes: null }])]),
    /invalid_attributes/)
  const preserved = await row('select images, attribute_config from products where id=$1', [created.id])
  assert.deepEqual(preserved.images, ['one.jpg'])
  assert.deepEqual(preserved.attribute_config, [{ name: 'Colour' }])
  const preservedSku = await row('select attributes, images from product_skus where id=$1', [sku.id])
  assert.deepEqual(preservedSku.attributes, { Colour: 'Red' })
  assert.deepEqual(preservedSku.images, ['sku.jpg'])
})

test('admin_save_product rejects malformed slug and collection values', async () => {
  await assert.rejects(save(baseProduct('bad&slug'), []), /invalid_slug/)
  await assert.rejects(save(baseProduct('new'), []), /invalid_slug/)
  await assert.rejects(save(baseProduct('valid-slug', { collection: 'Bad Collection' }), []), /invalid_collection/)
  const created = (await save(baseProduct('valid-slug'), [baseSku('Red')])).rows[0].result
  await assert.rejects(db.query('select admin_save_product($1::jsonb,$2::jsonb)',
    [JSON.stringify({ id: created.id, slug: 'a/b' }), '[]']), /invalid_slug/)
  await assert.rejects(db.query('select admin_save_product($1::jsonb,$2::jsonb)',
    [JSON.stringify({ id: created.id, collection: 'silk&more' }), '[]']), /invalid_collection/)
  // Omitting slug/collection on update keeps the existing valid values.
  await db.query('select admin_save_product($1::jsonb,$2::jsonb)',
    [JSON.stringify({ id: created.id, name: 'Still valid' }), '[]'])
  const saved = await row('select slug, collection, name from products where id=$1', [created.id])
  assert.deepEqual(saved, { slug: 'valid-slug', collection: 'hand-frayed-silk-ribbons', name: 'Still valid' })
})

test('admin_save_product creates and updates care_instructions', async () => {
  const created = (await save(baseProduct('care-product', { care_instructions: 'Hand wash cold' }),
    [baseSku('Red')])).rows[0].result
  assert.equal((await row('select care_instructions from products where id=$1', [created.id])).care_instructions, 'Hand wash cold')

  await db.query('select admin_save_product($1::jsonb,$2::jsonb)', [JSON.stringify({ id: created.id, care_instructions: 'Dry clean only' }), '[]'])
  assert.equal((await row('select care_instructions from products where id=$1', [created.id])).care_instructions, 'Dry clean only')

  await db.query('select admin_save_product($1::jsonb,$2::jsonb)', [JSON.stringify({ id: created.id, name: 'Renamed care' }), '[]'])
  assert.equal((await row('select care_instructions from products where id=$1', [created.id])).care_instructions, 'Dry clean only')

  await db.query('select admin_save_product($1::jsonb,$2::jsonb)', [JSON.stringify({ id: created.id, care_instructions: null }), '[]'])
  assert.equal((await row('select care_instructions from products where id=$1', [created.id])).care_instructions, null)
})

test('duplicate create copies admin_sku_costs by colour/attributes and ignores duplicate_from column', async () => {
  const source = (await save(baseProduct('cost-source'), [
    baseSku('Red', { attributes: { Colour: 'Red', Width: '7mm' } }),
    baseSku('Blue', { attributes: { Colour: 'Blue' } }),
    baseSku('Green', { attributes: { Colour: 'Green', Size: 'L' } }),
    baseSku('Pink', { attributes: { Colour: 'Pink' } }),
  ])).rows[0].result
  const sourceSkus = await rows('select id, colour from product_skus where product_id=$1', [source.id])
  const costByColour = { Red: '12.50', Blue: '20.00', Green: '7.00', Pink: '9.00' }
  for (const sku of sourceSkus) {
    await db.query('insert into admin_sku_costs(sku_id, unit_cny) values($1,$2)', [sku.id, costByColour[sku.colour]])
  }

  const duplicate = (await save(baseProduct('cost-copy', { duplicate_from: source.id }), [
    baseSku('Blue', { attributes: { Colour: 'Blue' } }),
    baseSku('Red', { attributes: { Colour: 'Red', Width: '7mm' } }),
    baseSku('Different', { attributes: { Colour: 'Green', Size: 'L' } }),
    baseSku('Pink', { attributes: {} }),
    baseSku('NoCost', { attributes: { Colour: 'Unknown' } }),
  ])).rows[0].result
  assert.notEqual(duplicate.id, source.id)
  assert.ok((await row('select id from products where id=$1', [duplicate.id])).id)

  const copied = await rows(`select s.colour, c.unit_cny::text as cost
    from product_skus s left join admin_sku_costs c on c.sku_id = s.id
    where s.product_id=$1 order by s.colour`, [duplicate.id])
  const byColour = Object.fromEntries(copied.map(item => [item.colour, item.cost]))
  assert.equal(byColour.Blue, '20.00')
  assert.equal(byColour.Red, '12.50')
  assert.equal(byColour.Different, '7.00')
  assert.equal(byColour.Pink, '9.00')
  assert.equal(byColour.NoCost, null)
})

test('request_id makes create and versioned update retries idempotent while old RPCs stay callable', async () => {
  const requestId = uuid()
  const product = baseProduct('idempotent-create', { care_instructions: 'Wash' })
  const skus = [baseSku('Red', { attributes: { Colour: 'Red', Width: '7mm' } })]
  const first = (await save(product, skus, '[]', requestId)).rows[0].result
  const second = (await save(product, skus, '[]', requestId)).rows[0].result
  assert.equal(first.id, second.id)
  assert.equal((await rows('select count(*)::int n from products where slug=$1', ['idempotent-create']))[0].n, 1)
  assert.equal((await rows('select count(*)::int n from product_skus where product_id=$1', [first.id]))[0].n, 1)
  assert.deepEqual((await row('select result from product_save_requests where request_id=$1', [requestId])).result, first)

  const productRow = await row('select updated_at from products where id=$1', [first.id])
  const updateSku = { ...baseSku('Red', { attributes: { Colour: 'Red', Width: '9mm' } }), loaded_stock_qty: 2, stock_qty: 2 }
  const updateRequest = uuid()
  const updatedFirst = (await db.query(
    'select admin_save_product_versioned($1::jsonb,$2::jsonb,$3::jsonb,$4::timestamptz,$5::uuid) result',
    [JSON.stringify({ id: first.id, name: 'Idempotent renamed' }), JSON.stringify([{ ...updateSku, price_gbp: '11.00' }]), '[]',
      productRow.updated_at, updateRequest]
  )).rows[0].result
  const updatedSecond = (await db.query(
    'select admin_save_product_versioned($1::jsonb,$2::jsonb,$3::jsonb,$4::timestamptz,$5::uuid) result',
    [JSON.stringify({ id: first.id, name: 'Idempotent renamed' }), JSON.stringify([{ ...updateSku, price_gbp: '11.00' }]), '[]',
      productRow.updated_at, updateRequest]
  )).rows[0].result
  assert.deepEqual(updatedFirst, updatedSecond)
  assert.equal((await row('select name from products where id=$1', [first.id])).name, 'Idempotent renamed')
  // The first update inserted one new SKU; retries must not insert it again.
  assert.equal((await rows('select id from product_skus where product_id=$1', [first.id])).length, 2)
  // A stale loaded version replays from the request table instead of raising product_conflict.
  assert.equal((await db.query(
    'select admin_save_product_versioned($1::jsonb,$2::jsonb,$3::jsonb,$4::timestamptz,$5::uuid) result',
    [JSON.stringify({ id: first.id, name: 'Idempotent renamed' }), JSON.stringify([{ ...updateSku, price_gbp: '11.00' }]), '[]',
      '2000-01-01T00:00:00Z', updateRequest]
  )).rows[0].result.ok, true)
  assert.equal((await rows('select id from product_skus where product_id=$1', [first.id])).length, 2)

  // A different request_id still writes normally.
  const otherRequest = uuid()
  await db.query('select admin_save_product($1::jsonb,$2::jsonb,$3::jsonb,$4::uuid)',
    [JSON.stringify({ id: first.id, name: 'Later change' }), '[]', '[]', otherRequest])
  assert.equal((await row('select name from products where id=$1', [first.id])).name, 'Later change')

  // Reusing a request_id for a different product is rejected.
  await assert.rejects(db.query('select admin_save_product($1::jsonb,$2::jsonb,$3::jsonb,$4::uuid)',
    [JSON.stringify({ id: uuid(), name: 'Wrong product' }), '[]', '[]', requestId]), /request_conflict|product_not_found/)

  // Legacy 3-arg admin_save_product and 4-arg admin_save_product_versioned remain callable.
  const legacy = (await save(baseProduct('legacy-create'), [baseSku('Blue')])).rows[0].result
  assert.ok(legacy.id)
  const legacyRow = await row('select updated_at from products where id=$1', [legacy.id])
  const legacyUpdated = (await db.query(
    'select admin_save_product_versioned($1::jsonb,$2::jsonb,$3::jsonb,$4::timestamptz) result',
    [JSON.stringify({ id: legacy.id, name: 'Legacy renamed' }), '[]', '[]', legacyRow.updated_at]
  )).rows[0].result
  assert.equal(legacyUpdated.ok, true)
  assert.equal((await row('select name from products where id=$1', [legacy.id])).name, 'Legacy renamed')
})

test('generated search columns cover specifications, care instructions and legacy colour attributes', async () => {
  const product = (await save(baseProduct('search-columns', {
    collection: 'silk-fabric',
    specifications: [{ key: 'Weight', value: '19 momme' }, { key: 'Width', value: '114 cm' }],
    care_instructions: 'Gentle hand wash',
  }), [baseSku('默认', { attributes: { COLOR: 'China Red', Width: '13mm' } })])).rows[0].result
  const productRow = await row('select search_text from products where id=$1', [product.id])
  assert.match(productRow.search_text, /19 momme/)
  assert.match(productRow.search_text, /gentle hand wash/)
  const sku = await row('select id, colour_search, search_text from product_skus where product_id=$1', [product.id])
  assert.match(sku.colour_search, /china red/)
  assert.match(sku.search_text, /china red/)
  assert.match(sku.search_text, /13mm/)
  await db.query("update product_skus set attributes='{\"Color\":\"Peacock\"}'::jsonb where id=$1", [sku.id])
  const updated = await row('select colour_search, search_text from product_skus where id=$1', [sku.id])
  assert.match(updated.colour_search, /peacock/)
  assert.doesNotMatch(updated.colour_search, /china red/)
})

test('email_suppressions table is private to service_role and supports retention cleanup', async () => {
  const columns = await rows(`select column_name, is_nullable, column_default
    from information_schema.columns where table_schema='public' and table_name='email_suppressions' order by ordinal_position`)
  assert.deepEqual(columns.map(column => column.column_name), ['email', 'reason', 'provider_event_id', 'created_at'])
  const inserted = await row(`insert into public.email_suppressions(email, provider_event_id)
    values('bounced@example.org', 'evt-1') returning reason, created_at`)
  assert.equal(inserted.reason, 'bounced')
  assert.ok(inserted.created_at)
  await assert.rejects(db.query(`insert into public.email_suppressions(email, provider_event_id)
    values('other@example.org', 'evt-1')`), /duplicate key|unique/i)
  const privacy = await row(`select c.relrowsecurity,
    has_table_privilege('anon','public.email_suppressions','SELECT') as anon_select,
    has_table_privilege('authenticated','public.email_suppressions','INSERT') as auth_insert,
    has_table_privilege('service_role','public.email_suppressions','SELECT') as svc_select,
    has_table_privilege('service_role','public.email_suppressions','INSERT') as svc_insert,
    has_table_privilege('service_role','public.email_suppressions','UPDATE') as svc_update,
    has_table_privilege('service_role','public.email_suppressions','DELETE') as svc_delete
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relname='email_suppressions'`)
  assert.deepEqual(privacy, {
    relrowsecurity: true, anon_select: false, auth_insert: false,
    svc_select: true, svc_insert: true, svc_update: true, svc_delete: true,
  })
  await db.query(`insert into public.email_suppressions(email, reason, provider_event_id, created_at)
    values('old@example.org','complained','evt-old', now() - interval '400 days')`)
  const pruned = await row("select admin_prune_email_suppressions(now() - interval '365 days') as removed")
  assert.equal(pruned.removed, 1)
  assert.equal((await rows("select email from public.email_suppressions order by email")).length, 1)
  assert.equal((await row("select has_function_privilege('authenticated','admin_prune_email_suppressions(timestamptz)','EXECUTE') as ok")).ok, false)
})

test('admin_delete_media deletes unused rows atomically and blocks referenced rows with all legacy URL variants', async () => {
  const unusedId = uuid()
  const unusedPath = `product/${uuid()}.jpg`
  const unusedUrl = `https://onesilkribbon.com/storage/v1/object/public/media/${unusedPath}`
  await db.query(`insert into media(id, url, path, filename, size_bytes, namespace)
    values($1,$2,$3,'unused.jpg',10,'product')`, [unusedId, unusedUrl, unusedPath])
  const deleted = await row('select admin_delete_media($1) as r', [unusedId])
  assert.equal(deleted.r.ok, true)
  assert.equal(deleted.r.path, unusedPath)
  assert.equal((await rows('select id from media where id=$1', [unusedId])).length, 0)

  const missing = await row('select admin_delete_media($1) as r', [uuid()])
  assert.deepEqual(missing.r, { ok: false, notFound: true })

  const usedId = uuid()
  const usedPath = `product/${uuid()}.jpg`
  const usedUrl = `https://onesilkribbon.com/storage/v1/object/public/media/${usedPath}`
  const legacyUrl = `http://127.0.0.1:8100/storage/v1/object/public/media/${usedPath}`
  await db.query(`insert into media(id, url, path, filename, size_bytes, namespace)
    values($1,$2,$3,'used.jpg',10,'product')`, [usedId, usedUrl, usedPath])
  const productId = uuid()
  await db.query(`insert into products(id, name, slug, collection, images)
    values($1,'Media user',$2,'fine-silk-ribbons', array[$3]::text[])`, [productId, `media-user-${usedId}`, legacyUrl])
  const blocked = await row('select admin_delete_media($1) as r', [usedId])
  assert.equal(blocked.r.ok, false)
  assert.ok(blocked.r.usedBy.some(label => label.includes('Media user')), JSON.stringify(blocked.r))
  assert.equal((await rows('select id from media where id=$1', [usedId])).length, 1)
  assert.equal((await row("select has_function_privilege('anon','admin_delete_media(uuid)','EXECUTE') as ok")).ok, false)
  // The lock helper accepts product payloads containing media references.
  await db.query('select admin_lock_media_refs($1::jsonb)', [JSON.stringify({ images: [usedUrl] })])

  // Product save takes the same media path lock and completed without error.
  const saved = (await save(baseProduct('media-save-lock', { images: [usedUrl] }), [baseSku('Red')])).rows[0].result
  assert.ok(saved.id)
})
