const { test } = require('node:test')
const assert = require('node:assert/strict')
const { PGlite } = require('@electric-sql/pglite')
const fs = require('node:fs')
const path = require('node:path')

const migration = fs.readFileSync(
  path.join(__dirname, '../supabase/migrations/2026-12-16-admin-media-usage-jsonb.sql'),
  'utf8'
)

test('admin_media_usage supports text[] and jsonb image columns in every combination', async () => {
  for (const [productImages, skuImages] of [
    ['text[]', 'text[]'],
    ['jsonb', 'text[]'],
    ['text[]', 'jsonb'],
    ['jsonb', 'jsonb'],
  ]) {
    const db = new PGlite()
    try {
      await db.exec(`
        create role anon;
        create role authenticated;
        create role service_role;
        create table products (
          id uuid primary key default gen_random_uuid(),
          name text not null,
          images ${productImages} default '{}',
          attribute_config jsonb default '[]'::jsonb,
          specifications jsonb default '[]'::jsonb
        );
        create table product_skus (
          id uuid primary key default gen_random_uuid(),
          product_id uuid references products(id),
          images ${skuImages} default '{}'
        );
        create table site_images (key text primary key, url text);
        create table journal_posts (
          id uuid primary key default gen_random_uuid(),
          title text,
          cover_image text,
          sections jsonb default '[]'::jsonb
        );
      `)
      await db.exec(migration)
      const url = 'https://cdn.example.test/media/hero.jpg'
      const other = 'https://cdn.example.test/media/hero.jpg.bak'
      const productId = (await db.query(
        "insert into products(name, images) values('Gallery', $1) returning id",
        [productImages === 'jsonb' ? [url, other] : [url, other]]
      )).rows[0].id
      await db.query('insert into product_skus(product_id, images) values($1, $2)',
        [productId, skuImages === 'jsonb' ? [url] : [url]])
      await db.query("insert into site_images(key, url) values('home_hero_1', $1)", [url])
      await db.query("insert into journal_posts(title, cover_image, sections) values('Story', $1, '[]'::jsonb)", [url])

      const labels = (await db.query('select admin_media_usage($1) as labels', [url])).rows[0].labels
      assert.ok(labels.includes('商品「Gallery」'), `${productImages}/${skuImages} product label`)
      assert.ok(labels.includes('商品 SKU'), `${productImages}/${skuImages} sku label`)
      assert.ok(labels.includes('网站图片 home_hero_1'))
      assert.ok(labels.includes('文章「Story」'))

      const otherLabels = (await db.query('select admin_media_usage($1) as labels', [other])).rows[0].labels
      assert.deepEqual(otherLabels, ['商品「Gallery」'])
      assert.deepEqual((await db.query("select admin_media_usage('') as labels")).rows[0].labels, [])
    } finally {
      await db.close()
    }
  }
})
