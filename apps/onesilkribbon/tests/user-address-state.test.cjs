const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { PGlite } = require('@electric-sql/pglite')
const countries = require('../lib/checkout-countries.js')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const user = 'b0000000-0000-4000-8000-000000000001'
const other = 'b0000000-0000-4000-8000-000000000002'
let db

before(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb);
    create or replace function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
  `)
  await db.exec(read('supabase/schema.sql'))
  await db.exec(read('supabase/migrations/2026-11-30-user-address-defaults.sql'))
  await db.exec(read('supabase/migrations/2026-12-18-user-address-state.sql'))
  await db.exec(read('supabase/migrations/2026-12-18-user-address-state.sql'))
})

after(async () => { await db?.close() })

const address = (line1, extra = {}) => ({
  label: 'Home', first_name: 'Test', last_name: 'Buyer', line1, line2: null,
  city: 'Toronto', postcode: 'M5V 1A1', country: 'CA', phone: null, ...extra,
})
const save = (userId, id, value, makeDefault = null, dedupe = false) => db.query(
  'select save_user_address($1,$2,$3::jsonb,$4,$5) address',
  [userId, id, JSON.stringify(value), makeDefault, dedupe],
)

test('saved address migration adds admin_area1 and is repeatable', async () => {
  const column = await db.query("select data_type from information_schema.columns where table_schema='public' and table_name='user_addresses' and column_name='admin_area1'")
  assert.deepEqual(column.rows, [{ data_type: 'text' }])
  const privileges = await db.query("select has_function_privilege('service_role','public.save_user_address(uuid,uuid,jsonb,boolean,boolean)','EXECUTE') as service, has_function_privilege('anon','public.save_user_address(uuid,uuid,jsonb,boolean,boolean)','EXECUTE') as anon")
  assert.deepEqual(privileges.rows[0], { service: true, anon: false })
})

test('save_user_address inserts, trims, updates and clears admin_area1 with bounded length', async () => {
  const created = (await save(user, null, address('1 King St', { admin_area1: '  ON  ' }), true)).rows[0].address
  assert.equal(created.admin_area1, 'ON')
  assert.equal(created.country, 'CA')
  assert.equal(created.is_default, true)

  const updated = (await save(user, created.id, address('1 King St', { admin_area1: ' Québec ' }))).rows[0].address
  assert.equal(updated.admin_area1, 'Québec')

  const cleared = (await save(user, created.id, address('1 King St', { admin_area1: '   ' }))).rows[0].address
  assert.equal(cleared.admin_area1, null)

  await assert.rejects(
    save(user, created.id, address('1 King St', { admin_area1: 'x'.repeat(51) })),
    /invalid_address/,
  )
})

test('checkout dedupe preserves one address row and refreshes a newly provided state', async () => {
  const first = (await save(other, null, address('9 Queen St', { admin_area1: null }), null, true)).rows[0].address
  assert.equal(first.admin_area1, null)

  const refreshed = (await save(other, null, address('9 Queen St', { admin_area1: 'ON' }), null, true)).rows[0].address
  assert.equal(refreshed.id, first.id)
  assert.equal(refreshed.admin_area1, 'ON')

  const unchanged = (await save(other, null, address('9 Queen St', { admin_area1: '' }), null, true)).rows[0].address
  assert.equal(unchanged.id, first.id)
  assert.equal(unchanged.admin_area1, 'ON')

  const corrected = (await save(other, null, address('9 Queen St', { admin_area1: 'QC' }), null, true)).rows[0].address
  assert.equal(corrected.id, first.id)
  assert.equal(corrected.admin_area1, 'QC')
  const count = await db.query('select count(*)::int n from user_addresses where user_id=$1', [other])
  assert.equal(count.rows[0].n, 1)
})

function loadAddressRoute(db) {
  const source = read('app/api/user/addresses/route.js')
    .replace(/^import .*$/gm, '').replace(/^export (?=const |function |async function)/gm, '')
  const rpcCalls = []
  const supabaseAdmin = {
    from: () => ({
      select() { return this }, eq() { return this }, order: async () => ({ data: [], error: null }),
    }),
    rpc: async (name, args) => {
      rpcCalls.push({ name, args })
      return { data: name === 'save_user_address' ? { id: args.p_id || 'addr-1', ...args.p_address } : true, error: null }
    },
  }
  const route = new Function('supabaseAdmin', 'getUser', 'errorResponse', 'checkoutAdminAreaError', 'isCheckoutCountry',
    source + '; return { POST, PATCH }'
  )(
    supabaseAdmin, async () => ({ id: 'user-1' }),
    (err, options) => Response.json({ error: 'safe' }, { status: options?.status || 500 }),
    countries.checkoutAdminAreaError, countries.isCheckoutCountry,
  )
  return { route, rpcCalls }
}
const jsonRequest = body => ({ json: async () => body })

test('address API sends admin_area1 to RPC and rejects missing/invalid required state before RPC', async () => {
  const { route, rpcCalls } = loadAddressRoute(db)
  const usMissing = await route.POST(jsonRequest({ line1: '1 Main', city: 'Los Angeles', postcode: '90001', country: 'US' }))
  assert.equal(usMissing.status, 400)
  assert.equal(rpcCalls.length, 0)
  const usInvalid = await route.POST(jsonRequest({ line1: '1 Main', city: 'Los Angeles', postcode: '90001', country: 'US', admin_area1: '12' }))
  assert.equal(usInvalid.status, 400)
  const nonString = await route.POST(jsonRequest({ line1: '1 Main', city: 'Los Angeles', country: 'US', admin_area1: 5 }))
  assert.equal(nonString.status, 400)
  const tooLong = await route.POST(jsonRequest({ line1: '1 Main', city: 'Los Angeles', country: 'US', admin_area1: 'x'.repeat(51) }))
  assert.equal(tooLong.status, 400)
  assert.equal(rpcCalls.length, 0)

  const saved = await route.POST(jsonRequest({ line1: '1 Main', city: 'Los Angeles', postcode: '90001', country: 'us', admin_area1: '  CA  ' }))
  assert.equal(saved.status, 201)
  assert.equal(rpcCalls[0].name, 'save_user_address')
  assert.equal(rpcCalls[0].args.p_address.admin_area1, 'CA')

  const legacyGb = await route.POST(jsonRequest({ line1: '1 Street', city: 'London', postcode: 'SW1A 2AA', country: 'GB' }))
  assert.equal(legacyGb.status, 201)
  assert.equal(rpcCalls.at(-1).args.p_address.admin_area1, null)

  const patch = await route.PATCH(jsonRequest({ id: '11111111-2222-4333-8444-555555555555', line1: '1 Main', city: 'Los Angeles', country: 'US', adminArea1: 'California' }))
  assert.equal(patch.status, 200)
  assert.equal(rpcCalls.at(-1).args.p_address.admin_area1, 'California')
})

test('checkout, account form and account auto-save are wired to saved admin_area1', () => {
  const checkout = read('app/checkout/page.jsx')
  assert.match(checkout, /adminArea1: def\?\.admin_area1 \|\| ''/)
  const account = read('app/account/addresses/page.jsx')
  assert.match(account, /admin_area1: ''/)
  assert.match(account, /inp\('admin_area1', country\.adminAreaLabel/)
  assert.match(account, /admin_area1: e\.target\.value === ''|\{ \.\.\.f, country: e\.target\.value, admin_area1: '' \}/)
  assert.match(account, /addr\.admin_area1/)
  assert.match(account, /checkoutAdminAreaError\(countryCode, form\?\.admin_area1\)/)
})

test('checkout autofill prefills saved admin_area1 into the checkout state field', async () => {
  const { mergeCheckoutAutofill } = new Function(
    read('lib/checkout-autofill.js').replace(/^export /gm, '') + '; return { mergeCheckoutAutofill }'
  )()
  const source = read('app/checkout/page.jsx')
  const start = source.indexOf('  // ── 登录用户自动预填默认地址')
  const section = source.slice(start, source.indexOf('\n  if (items.length === 0)', start))
  let effect, resolve
  let form = { email: '', firstName: '', lastName: '', line1: '', line2: '', city: '', adminArea1: '', postcode: '', country: 'GB', dialCode: '+44', phone: '' }
  const editedFields = { current: new Set() }, prefilledUser = { current: null }, savedAddress = { current: false }
  const Setup = new Function(
    'user', 'editedFields', 'prefilledUser', 'savedAddress', 'accountRequest', 'mergeCheckoutAutofill',
    'getCountry', 'isCheckoutCountry', 'splitCheckoutPhone', 'dialCodes', 'useEffect', 'setForm',
    `function Setup() {${section}}; return Setup`
  )(
    { id: 'test-user', email: 'test@example.test' }, editedFields, prefilledUser, savedAddress,
    () => new Promise(done => { resolve = done }),
    mergeCheckoutAutofill, () => ({ dialCode: '+1' }), code => ['GB', 'US'].includes(code),
    () => ({ dialCode: '+1', phone: null }), ['+1'],
    callback => { effect = callback }, update => { form = update(form) },
  )
  Setup()
  effect()
  resolve({ addresses: [{ first_name: 'Saved', last_name: 'Buyer', line1: '1 Main', line2: '', city: 'Los Angeles', postcode: '90001', country: 'US', admin_area1: 'CA', is_default: true }] })
  await new Promise(done => setImmediate(done))
  assert.equal(form.country, 'US')
  assert.equal(form.adminArea1, 'CA')
  assert.equal(form.city, 'Los Angeles')
})

test('checkout account auto-save passes adminArea1 into save_user_address', async () => {
  const calls = []
  const source = read('lib/user-records.js')
    .replace(/^import .*$/gm, '').replace(/^export (?=const |function |async function)/gm, '')
  const supabaseAdmin = {
    from: () => ({
      select() { return this }, eq() { return this },
      maybeSingle: async () => ({ data: { first_name: null, last_name: null, phone: null }, error: null }),
      update: () => ({ eq: async () => ({ error: null }) }),
    }),
    rpc: async (name, args) => { calls.push({ name, args }); return { error: null } },
  }
  const { saveCheckoutDetailsToAccount } = new Function('supabaseAdmin', 'formatCheckoutPhone',
    source + '; return { saveCheckoutDetailsToAccount }'
  )(supabaseAdmin, () => '+14165550100')
  await saveCheckoutDetailsToAccount({
    userId: 'user-1',
    form: { firstName: 'Test', lastName: 'Buyer', line1: '1 Main', line2: '', city: 'Los Angeles', postcode: '90001', country: 'US', adminArea1: 'CA', phone: '4165550100' },
  })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].name, 'save_user_address')
  assert.equal(calls[0].args.p_address.admin_area1, 'CA')
  assert.equal(calls[0].args.p_dedupe, true)
})
