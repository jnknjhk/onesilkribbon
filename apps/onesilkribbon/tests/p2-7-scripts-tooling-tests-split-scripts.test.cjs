const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { PGlite } = require('@electric-sql/pglite')

const root = path.resolve(__dirname, '..')
const script = name => fs.readFileSync(path.join(root, 'scripts', name), 'utf8')

async function freshDb() {
  const db = new PGlite()
  await db.exec(`
    create table public.products (
      id uuid primary key default gen_random_uuid(),
      name text not null,
      slug text unique not null,
      description text,
      care_instructions text,
      collection text not null,
      is_active boolean default true,
      is_featured boolean default false,
      images text[],
      sort_order integer default 0,
      attribute_config jsonb default '[]'::jsonb,
      specifications jsonb default '[]'::jsonb,
      created_at timestamptz default now(),
      updated_at timestamptz default now()
    );
    create table public.product_skus (
      id uuid primary key default gen_random_uuid(),
      product_id uuid references public.products(id) on delete cascade,
      sku_code text unique not null,
      colour text not null,
      colour_hex text,
      width_mm integer,
      length_m integer,
      price_gbp numeric(10,2),
      stock_qty numeric,
      is_active boolean default true,
      attributes jsonb default '{}'::jsonb,
      images text[] default '{}'::text[]
    );
    create table public.settings (
      key text primary key,
      value text
    );
  `)
  return db
}

async function seedFineRibbons(db, { colours } = {}) {
  const names = colours || Array.from({ length: 29 }, (_, index) => `Colour ${index + 1}`)
  const attributeConfig = [
    { name: 'COLOR', options: names.map((value, index) => ({ value, image: `https://example.test/colour-${index}.jpg` })) },
    { name: 'WIDTH', options: ['2mm', '4mm', '7mm', '10mm', '13mm'].map(value => ({ value, image: '' })) },
  ]
  const specifications = [
    { key: 'Length', value: '10m per spool' },
    { key: 'Width', value: '2mm' },
  ]
  const { rows: [product] } = await db.query(`insert into public.products(
    name, slug, description, care_instructions, collection, is_active, is_featured,
    images, sort_order, attribute_config, specifications
  ) values ('Mulberry Silk Ribbon', '2mm-mulberry-silk-ribbon', 'Soft ribbon.', '', 'fine-silk-ribbons', true, false,
    array['https://example.test/main.jpg'], 1, $1::jsonb, $2::jsonb) returning id`,
  [JSON.stringify(attributeConfig), JSON.stringify(specifications)])
  const widths = ['2mm', '4mm', '7mm', '10mm', '13mm']
  let index = 0
  for (const name of names) {
    for (const width of widths) {
      await db.query(`insert into public.product_skus(
        product_id, sku_code, colour, colour_hex, price_gbp, stock_qty, is_active, attributes
      ) values ($1, $2, '默认', '#fff', 10, 12, true, $3::jsonb)`,
      [product.id, `silk-${index++}`, JSON.stringify({ COLOR: name, WIDTH: width })])
    }
  }
  return product
}

async function seedWoodenSpools(db, { specifications = [] } = {}) {
  const sizes = Array.from({ length: 11 }, (_, index) => `${index + 2}.3cm*${index + 3}cm`)
  const attributeConfig = [
    { name: 'Size', options: sizes.map((value, index) => ({ value, image: `https://example.test/size-${index}.jpg` })) },
    { name: 'COLOR', options: [{ value: 'Espresso' }, { value: 'Original Wood' }] },
  ]
  const { rows: [product] } = await db.query(`insert into public.products(
    name, slug, description, care_instructions, collection, is_active, is_featured,
    images, sort_order, attribute_config, specifications
  ) values ('Artisan Wooden Spools', 'artisan-wooden-spools', 'Hardwood spool.', '', 'studio-tools', true, false,
    array['https://example.test/spool.jpg'], 1, $1::jsonb, $2::jsonb) returning id`,
  [JSON.stringify(attributeConfig), JSON.stringify(specifications)])
  let index = 0
  for (const size of sizes) {
    for (const finish of ['Espresso', 'Original Wood']) {
      await db.query(`insert into public.product_skus(
        product_id, sku_code, colour, colour_hex, price_gbp, stock_qty, is_active, attributes
      ) values ($1, $2, '默认', '#fff', 8, 5, true, $3::jsonb)`,
      [product.id, `spool-${index++}`, JSON.stringify({ Size: size, COLOR: finish })])
    }
  }
  return product
}

test('fine silk ribbon split preflights slug conflicts and completes on a clean snapshot', async () => {
  const db = await freshDb()
  try {
    await seedFineRibbons(db)
    await db.exec(script('split-fine-silk-ribbons.sql'))
    const { rows: [count] } = await db.query("select count(*)::int n from products where collection='fine-silk-ribbons'")
    assert.equal(count.n, 30)
    const { rows: [setting] } = await db.query("select value from settings where key='fine_silk_ribbon_colours'")
    assert.equal(Object.keys(JSON.parse(setting.value).colours).length, 29)
  } finally { await db.close() }

  const conflictDb = await freshDb()
  try {
    const source = await seedFineRibbons(conflictDb)
    await conflictDb.query(`insert into public.products(name, slug, collection)
      values ('Existing', 'mulberry-silk-ribbon-colour-5', 'fine-silk-ribbons')`)
    await assert.rejects(conflictDb.exec(script('split-fine-silk-ribbons.sql')),
      /Target product slug conflict\(s\) for Fine Silk Ribbons: mulberry-silk-ribbon-colour-5/)
    const { rows: [sourceRow] } = await conflictDb.query('select is_active from products where id=$1', [source.id])
    assert.equal(sourceRow.is_active, true, 'failed preflight must not partially split the source product')
    const { rows: [skuCount] } = await conflictDb.query('select count(*)::int n from product_skus where product_id=$1', [source.id])
    assert.equal(skuCount.n, 145)
  } finally { await conflictDb.close() }
})

test('wooden spool split rejects non-array specifications and deduplicates Size/Material rows', async () => {
  const badDb = await freshDb()
  try {
    await seedWoodenSpools(badDb, { specifications: { Size: 'legacy object' } })
    await assert.rejects(badDb.exec(script('split-wooden-spools.sql')),
      /Wooden spool specifications must be a JSON array/)
    const { rows: [count] } = await badDb.query('select count(*)::int n from products')
    assert.equal(count.n, 1)
  } finally { await badDb.close() }

  const okDb = await freshDb()
  try {
    const source = await seedWoodenSpools(okDb, {
      specifications: [{ key: 'Size', value: 'old' }, { key: 'Weight', value: '80 g' }],
    })
    await okDb.query(`insert into public.products(name, slug, collection)
      values ('Existing spool', 'artisan-wooden-spool-2-3-x-3cm', 'studio-tools')`)
    await assert.rejects(okDb.exec(script('split-wooden-spools.sql')),
      /Target product slug conflict\(s\) for Wooden Spools: artisan-wooden-spool-2-3-x-3cm/)
    await okDb.query("delete from public.products where slug='artisan-wooden-spool-2-3-x-3cm'")
    await okDb.exec(script('split-wooden-spools.sql'))
    const { rows: [split] } = await okDb.query(
      "select specifications, is_active from products where slug='artisan-wooden-spool-2-3-x-3cm'"
    )
    assert.equal(split.is_active, true)
    assert.deepEqual(split.specifications.map(item => item.key), ['Size', 'Material', 'Weight'])
    assert.equal(split.specifications[0].value, '2.3 × 3 cm')
    assert.equal(split.specifications[1].value, 'Hardwood')
    const { rows: [sourceRow] } = await okDb.query('select is_active from products where id=$1', [source.id])
    assert.equal(sourceRow.is_active, false)
  } finally { await okDb.close() }
})
