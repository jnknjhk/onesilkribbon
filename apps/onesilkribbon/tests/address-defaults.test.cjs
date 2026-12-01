const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { PGlite } = require('@electric-sql/pglite')
const fs = require('node:fs')
const path = require('node:path')

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
let db
const user = 'a0000000-0000-4000-8000-000000000001'
const otherUser = 'a0000000-0000-4000-8000-000000000002'
const address = (line1, postcode = 'SW1A 2AA') => ({
  label: 'Home', first_name: 'Test', last_name: 'Buyer', line1, line2: null,
  city: 'London', postcode, country: 'GB', phone: null,
})
const save = (userId, id, value, makeDefault, dedupe = false) => db.query(
  'select save_user_address($1,$2,$3::jsonb,$4,$5) address',
  [userId, id, JSON.stringify(value), makeDefault, dedupe],
)
const defaults = async userId => (await db.query(
  'select id, line1 from user_addresses where user_id=$1 and is_default order by line1', [userId],
)).rows
const count = async userId => (await db.query('select count(*)::int n from user_addresses where user_id=$1', [userId])).rows[0].n

before(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb);
    create or replace function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
  `)
  await db.exec(read('supabase/schema.sql'))
  // Legacy duplicate defaults must be collapsed by the migration.
  await db.exec(`
    insert into user_addresses(user_id,line1,city,postcode,country,is_default,updated_at) values
      ('${user}','Old One','London','SW1A 2AA','GB',true,now()-interval '2 days'),
      ('${user}','Old Two','London','SW1A 2AA','GB',true,now()-interval '1 day'),
      ('${otherUser}','Other One','London','SW1A 2AA','GB',true,now()-interval '3 days');
  `)
  await db.exec(read('supabase/migrations/2026-11-30-user-address-defaults.sql'))
})

after(async () => { await db?.close() })

test('the migration keeps exactly one default for legacy users who had several', async () => {
  assert.deepEqual((await defaults(user)).map(row => row.line1), ['Old Two'])
  assert.equal((await defaults(otherUser)).length, 1)
  assert.equal((await defaults(user)).length, 1)
})

test('insert, update and delete move the single default atomically', async () => {
  const first = (await save(user, null, address('New One'), null)).rows[0].address
  assert.equal(first.is_default, false, 'a default already existed')
  const second = (await save(user, null, address('New Two'), true)).rows[0].address
  assert.equal(second.is_default, true)
  assert.deepEqual((await defaults(user)).map(row => row.line1), ['New Two'])
  assert.equal((await db.query('select is_default from user_addresses where id=$1', [first.id])).rows[0].is_default, false)

  const switched = (await save(user, first.id, address('New One'), true)).rows[0].address
  assert.equal(switched.is_default, true)
  assert.deepEqual((await defaults(user)).map(row => row.line1), ['New One'])

  const removed = await db.query('select delete_user_address($1,$2) deleted', [user, second.id])
  assert.equal(removed.rows[0].deleted, true)
  assert.deepEqual((await defaults(user)).map(row => row.line1), ['New One'])

  await db.query('select delete_user_address($1,$2)', [user, first.id])
  assert.equal((await defaults(user)).length, 0, 'deleting the default leaves no default')
  assert.equal(await count(user), 2, 'the migrated legacy addresses remain')
})

test('a failure while switching the default rolls back and keeps the old default', async () => {
  const target = (await save(user, null, address('Target'), false)).rows[0].address
  const current = (await defaults(user))[0] ||
    (await save(user, null, address('Current Default'), true)).rows[0].address
  await db.exec(`create or replace function fail_default() returns trigger language plpgsql as $$
    begin if new.line1='Target' and new.is_default then raise exception 'simulated failure'; end if; return new; end $$;
    drop trigger if exists fail_default on user_addresses;
    create trigger fail_default before insert or update on user_addresses for each row execute function fail_default();`)
  await assert.rejects(save(user, target.id, address('Target'), true), /simulated failure/)
  assert.deepEqual((await defaults(user)).map(row => row.line1), [current.line1])
  await db.exec('drop trigger fail_default on user_addresses')
})

test('concurrent default changes cannot leave two defaults', async () => {
  const made = []
  for (const line1 of ['Concurrent A', 'Concurrent B']) {
    made.push((await save(user, null, address(line1), false)).rows[0].address)
  }
  await Promise.all(made.map(row => save(user, row.id, address(row.line1), true)))
  assert.equal((await defaults(user)).length, 1)
})

test('checkout auto-save deduplicates the same address and defaults only the first', async () => {
  const other = 'a0000000-0000-4000-8000-000000000003'
  const first = (await save(other, null, address('Checkout Street', 'M1 1AA'), null, true)).rows[0].address
  const second = (await save(other, null, address('Checkout Street', 'M1 1AA'), null, true)).rows[0].address
  assert.equal(second.id, first.id)
  assert.equal(await count(other), 1)
  assert.equal((await defaults(other)).length, 1)
})

test('raw writes cannot create a second default outside the transaction helper', async () => {
  await assert.rejects(db.query(
    "insert into user_addresses(user_id,line1,city,postcode,country,is_default) values($1,'Extra','London','SW1A 2AA','GB',true)",
    [user],
  ), /duplicate key|unique/)
})

test('the address API and checkout auto-save use the transactional function', () => {
  const route = read('app/api/user/addresses/route.js')
  const records = read('lib/user-records.js')
  assert.match(route, /save_user_address/)
  assert.match(route, /delete_user_address/)
  assert.doesNotMatch(route, /\.update\(\{ is_default: false \}\)/)
  assert.match(records, /save_user_address/)
  assert.match(records, /p_dedupe: true/)
})
