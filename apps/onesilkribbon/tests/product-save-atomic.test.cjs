const { test, before } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { PGlite } = require('@electric-sql/pglite')

let db
const migration = fs.readFileSync(
  path.resolve(__dirname, '../supabase/migrations/2026-11-06-product-save-atomic.sql'),
  'utf8'
)
const imageMigration = fs.readFileSync(
  path.resolve(__dirname, '../supabase/migrations/2026-11-21-product-image-column-types.sql'),
  'utf8'
)

async function setupDatabase(database, productImageType = 'text[]', skuImageType = 'text[]') {
  await database.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create table products (
      id uuid primary key default gen_random_uuid(),
      name text not null,
      slug text unique not null,
      description text,
      care_instructions text,
      collection text not null,
      is_active boolean default true,
      is_featured boolean default false,
      images ${productImageType},
      created_at timestamptz default now(),
      updated_at timestamptz default now(),
      sort_order integer default 0,
      attribute_config jsonb default '[]'::jsonb,
      specifications jsonb default '[]'::jsonb
    );
    create table product_skus (
      id uuid primary key default gen_random_uuid(),
      product_id uuid references products(id) on delete cascade,
      sku_code text unique not null,
      colour text not null,
      colour_hex text not null,
      width_mm integer,
      length_m integer,
      price_gbp numeric(10,2) not null,
      stock_qty integer default 0,
      is_active boolean default true,
      created_at timestamptz default now(),
      attributes jsonb default '{}'::jsonb,
      images ${skuImageType}
    );
    create table order_items (
      id uuid primary key default gen_random_uuid(),
      order_id uuid,
      product_id uuid,
      sku_id uuid,
      quantity int
    );
  `)
  await database.exec(migration)
}

before(async () => {
  db = new PGlite()
  await setupDatabase(db)
  await db.exec(imageMigration)
})

const createProduct = async (slug, extra = {}, database = db) => {
  const product = {
    name: `Product ${slug}`,
    slug,
    description: 'Description',
    collection: 'fine-silk-ribbons',
    is_active: true,
    is_featured: false,
    sort_order: 1,
    images: ['main.jpg'],
    attribute_config: [{ name: '颜色', options: [{ value: 'Red' }] }],
    specifications: [{ key: 'Material', value: 'Silk' }],
    ...extra,
  }
  const skus = [
    {
      attributes: { 颜色: 'Red', 宽度: '10' },
      colour: 'Red',
      colour_hex: '#FF0000',
      price_gbp: '9.00',
      stock_qty: 4,
      is_active: true,
      images: ['red.jpg'],
    },
    {
      attributes: { 颜色: 'Blue' },
      colour: 'Blue',
      colour_hex: '#0000FF',
      price_gbp: '10.00',
      stock_qty: 2,
      is_active: true,
      images: [],
    },
  ]
  const result = await database.query(
    'select admin_save_product($1::jsonb,$2::jsonb,$3::jsonb) result',
    [JSON.stringify(product), JSON.stringify(skus), '[]']
  )
  return result.rows[0].result
}

test('image migration supports JSONB galleries on either table or both tables', async () => {
  for (const [productImageType, skuImageType] of [
    ['text[]', 'jsonb'],
    ['jsonb', 'text[]'],
    ['jsonb', 'jsonb'],
  ]) {
    const database = new PGlite()
    try {
      await setupDatabase(database, productImageType, skuImageType)
      await database.exec(imageMigration)
      await database.exec(imageMigration)
      const { id } = await createProduct('legacy-product', {}, database)
      const [product] = (await database.query('select images from products where id=$1', [id])).rows
      const [sku] = (await database.query("select id, images from product_skus where product_id=$1 and colour='Red'", [id])).rows
      assert.deepEqual(product.images, ['main.jpg'])
      assert.deepEqual(sku.images, ['red.jpg'])

      for (const stock of [4, 5]) {
        await database.query('select admin_save_product($1::jsonb,$2::jsonb)', [
          JSON.stringify(stock === 4 ? { id, name: 'Renamed' } : { id, images: ['replacement.jpg'] }),
          JSON.stringify([{ id: sku.id, loaded_stock_qty: 4, stock_qty: stock, price_gbp: 9, images: ['sku-' + stock + '.jpg'] }]),
        ])
        const [updated] = (await database.query(
          'select p.images, s.images as sku_images, s.stock_qty from products p join product_skus s on s.product_id=p.id where s.id=$1',
          [sku.id]
        )).rows
        assert.deepEqual(updated.images, [stock === 4 ? 'main.jpg' : 'replacement.jpg'])
        assert.deepEqual(updated.sku_images, ['sku-' + stock + '.jpg'])
        assert.equal(updated.stock_qty, stock)
      }
    } finally {
      await database.close()
    }
  }
})

test('admin_save_product creates the product and all SKUs in one transaction', async () => {
  const created = await createProduct('created-product')
  const product = (await db.query('select * from products where id=$1', [created.id])).rows[0]
  const skus = (await db.query('select * from product_skus where product_id=$1 order by colour', [created.id])).rows

  assert.equal(product.slug, 'created-product')
  assert.deepEqual(product.images, ['main.jpg'])
  assert.deepEqual(product.attribute_config, [{ name: '颜色', options: [{ value: 'Red' }] }])
  assert.equal(skus.length, 2)
  assert.ok(skus.every(sku => sku.sku_code.startsWith('created-product-')))
  const red = skus.find(sku => sku.colour === 'Red')
  assert.equal(red.width_mm, 10)
  assert.equal(red.length_m, null)
  assert.deepEqual(red.images, ['red.jpg'])
  assert.deepEqual(red.attributes, { 颜色: 'Red', 宽度: '10' })
})

test('admin_save_product updates product fields and preserves omitted fields', async () => {
  const created = await createProduct('update-product')
  const skus = (await db.query('select * from product_skus where product_id=$1 order by colour', [created.id])).rows
  const red = skus.find(sku => sku.colour === 'Red')

  await db.query(
    'select admin_save_product($1::jsonb,$2::jsonb,$3::jsonb)',
    [
      JSON.stringify({ id: created.id, name: 'Renamed', slug: 'update-product', images: ['new.jpg'] }),
      JSON.stringify([{
        id: red.id,
        loaded_stock_qty: 4,
        stock_qty: 7,
        colour: 'Red',
        colour_hex: '#EE0000',
        attributes: { 颜色: 'Red' },
        price_gbp: '11.00',
        is_active: true,
        images: ['updated.jpg'],
      }]),
      '[]',
    ]
  )

  const product = (await db.query('select * from products where id=$1', [created.id])).rows[0]
  const updated = (await db.query('select * from product_skus where id=$1', [red.id])).rows[0]
  assert.equal(product.name, 'Renamed')
  assert.equal(product.description, 'Description')
  assert.deepEqual(product.images, ['new.jpg'])
  assert.equal(updated.stock_qty, 7)
  assert.equal(updated.price_gbp, '11.00')
  assert.equal(updated.width_mm, null)
  assert.deepEqual(updated.images, ['updated.jpg'])
})

test('stock conflict rolls back the whole save, including product fields', async () => {
  const created = await createProduct('conflict-product')
  const sku = (await db.query('select * from product_skus where product_id=$1 order by colour limit 1', [created.id])).rows[0]
  await db.query('update product_skus set stock_qty=5 where id=$1', [sku.id])

  await assert.rejects(
    db.query(
      'select admin_save_product($1::jsonb,$2::jsonb,$3::jsonb)',
      [
        JSON.stringify({ id: created.id, name: 'Should Roll Back', slug: 'conflict-product' }),
        JSON.stringify([{
          id: sku.id,
          loaded_stock_qty: 4,
          stock_qty: 7,
          price_gbp: '99.00',
          colour: sku.colour,
          colour_hex: sku.colour_hex,
          attributes: sku.attributes,
          is_active: true,
        }]),
        '[]',
      ]
    ),
    /stock_conflict/
  )

  const product = (await db.query('select * from products where id=$1', [created.id])).rows[0]
  const unchanged = (await db.query('select * from product_skus where id=$1', [sku.id])).rows[0]
  assert.equal(product.name, 'Product conflict-product')
  assert.equal(unchanged.stock_qty, 5)
  assert.equal(unchanged.price_gbp, sku.price_gbp)
})

test('removing a SKU with order history deactivates it; unused SKUs are deleted', async () => {
  const created = await createProduct('delete-sku-product')
  const skus = (await db.query('select * from product_skus where product_id=$1 order by colour', [created.id])).rows
  const [red, blue] = skus

  await db.query(
    'insert into order_items(order_id,product_id,sku_id,quantity) values(gen_random_uuid(),$1,$2,1)',
    [created.id, red.id]
  )

  const result = await db.query(
    'select admin_save_product($1::jsonb,$2::jsonb,$3::jsonb) result',
    [JSON.stringify({ id: created.id }), '[]', JSON.stringify([red.id, red.id, blue.id])]
  )
  assert.equal(result.rows[0].result.deactivated, 1)
  assert.equal(result.rows[0].result.deleted, 1)

  const remaining = (await db.query('select * from product_skus where product_id=$1', [created.id])).rows
  assert.equal(remaining.length, 1)
  assert.equal(remaining[0].id, red.id)
  assert.equal(remaining[0].is_active, false)
})

test('changing a slug records the old slug redirect in the same transaction', async () => {
  const created = await createProduct('old-slug')
  await db.query(
    'select admin_save_product($1::jsonb,$2::jsonb,$3::jsonb)',
    [JSON.stringify({ id: created.id, slug: 'new-slug' }), '[]', '[]']
  )

  const map = JSON.parse((await db.query("select value from settings where key='product_slug_redirects'")).rows[0].value)
  assert.equal(map['old-slug'], created.id)
  assert.equal(map['new-slug'], undefined)
})

test('admin_delete_product soft-deletes when history exists and hard-deletes otherwise', async () => {
  const hard = await createProduct('hard-delete-product')
  const hardResult = await db.query('select admin_delete_product($1) result', [hard.id])
  assert.equal(hardResult.rows[0].result.softDeleted, false)
  assert.equal((await db.query('select count(*)::int n from products where id=$1', [hard.id])).rows[0].n, 0)
  assert.equal((await db.query('select count(*)::int n from product_skus where product_id=$1', [hard.id])).rows[0].n, 0)

  const soft = await createProduct('soft-delete-product')
  const sku = (await db.query('select * from product_skus where product_id=$1 limit 1', [soft.id])).rows[0]
  // 只靠 sku_id 关联的历史记录也必须阻止物理删除
  await db.query(
    'insert into order_items(order_id,product_id,sku_id,quantity) values(gen_random_uuid(),null,$1,1)',
    [sku.id]
  )
  const softResult = await db.query('select admin_delete_product($1) result', [soft.id])
  assert.equal(softResult.rows[0].result.softDeleted, true)
  const product = (await db.query('select * from products where id=$1', [soft.id])).rows[0]
  const skus = (await db.query('select * from product_skus where product_id=$1', [soft.id])).rows
  assert.equal(product.is_active, false)
  assert.ok(skus.every(row => row.is_active === false))
})

async function bootFullDatabase() {
  const supabaseDir = path.resolve(__dirname, '../supabase')
  const database = new PGlite()
  await database.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema auth;
    create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb);
    create or replace function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
  `)
  await database.exec(fs.readFileSync(path.join(supabaseDir, 'schema.sql'), 'utf8'))
  const manifest = fs.readFileSync(path.join(supabaseDir, 'migrations', 'MANIFEST.md'), 'utf8')
  for (const match of manifest.matchAll(/^\|\s*\d+\s*\|\s*`([^`]+\.sql)`\s*\|/gm)) {
    await database.exec(fs.readFileSync(path.join(supabaseDir, 'migrations', match[1]), 'utf8'))
  }
  return database
}

test('the production migration chain keeps fractional fabric stock through admin_save_product', async () => {
  const database = await bootFullDatabase()
  try {
    const product = {
      name: 'Silk Fabric', slug: 'fabric-save-numeric', description: '', collection: 'silk-fabric',
      is_active: true, is_featured: false, sort_order: 0, images: [],
      attribute_config: [{ name: 'Colour', options: [{ value: 'Blue' }] }], specifications: [],
    }
    const sku = {
      attributes: { Colour: 'Blue' }, colour: 'Blue', colour_hex: '#AABBCC',
      price_gbp: '28.00', stock_qty: 997.8, is_active: true, images: [],
    }
    const created = await database.query(
      'select admin_save_product($1::jsonb,$2::jsonb,$3::jsonb) result',
      [JSON.stringify(product), JSON.stringify([sku]), '[]']
    )
    const productId = created.rows[0].result.id
    const savedSku = (await database.query(
      'select id, stock_qty::text as stock_qty from product_skus where product_id=$1', [productId]
    )).rows[0]
    assert.equal(savedSku.stock_qty, '997.8')

    await database.query(
      'select admin_save_product($1::jsonb,$2::jsonb,$3::jsonb)',
      [JSON.stringify({ id: productId }), JSON.stringify([{ id: savedSku.id, loaded_stock_qty: 997.8, stock_qty: 997.9 }]), '[]']
    )
    assert.equal((await database.query(
      'select stock_qty::text as stock_qty from product_skus where id=$1', [savedSku.id]
    )).rows[0].stock_qty, '997.9')

    // Another order changed the decimal stock after this editor loaded it.
    await database.query('update product_skus set stock_qty=997.7 where id=$1', [savedSku.id])
    await assert.rejects(database.query(
      'select admin_save_product($1::jsonb,$2::jsonb,$3::jsonb)',
      [
        JSON.stringify({ id: productId, name: 'Should Roll Back' }),
        JSON.stringify([{ id: savedSku.id, loaded_stock_qty: 997.8, stock_qty: 998.0 }]),
        '[]',
      ]
    ), /stock_conflict/)
    const unchanged = (await database.query(
      'select p.name, s.stock_qty::text as stock_qty from products p join product_skus s on s.product_id=p.id where p.id=$1',
      [productId]
    )).rows[0]
    assert.equal(unchanged.name, 'Silk Fabric')
    assert.equal(unchanged.stock_qty, '997.7')

    await database.query(
      'select admin_save_product($1::jsonb,$2::jsonb,$3::jsonb)',
      [JSON.stringify({ id: productId }), JSON.stringify([{ id: savedSku.id, loaded_stock_qty: 997.7, stock_qty: 997.6 }]), '[]']
    )
    assert.equal((await database.query(
      'select stock_qty::text as stock_qty from product_skus where id=$1', [savedSku.id]
    )).rows[0].stock_qty, '997.6')
  } finally {
    await database.close()
  }
})
