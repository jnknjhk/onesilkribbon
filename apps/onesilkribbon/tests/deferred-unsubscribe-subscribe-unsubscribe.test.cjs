const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { PGlite } = require('@electric-sql/pglite')
const { NextResponse } = require('next/server')
const { publicOrigin } = require('../lib/public-origin.js')
const { loadPaymentModule } = require('./helpers/load-payment-module.cjs')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const strip = source => source
  .replace(/^import .*$/gm, '')
  .replace(/^export (?=const |function |async function|default)/gm, '')
const migrationFile = '2026-12-18-unsubscribe-tokens.sql'

let db
const rows = async sql => (await db.query(sql)).rows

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
  await db.exec(read('supabase/schema.sql'))
  const manifest = [...read('supabase/migrations/MANIFEST.md')
    .matchAll(/^\|\s*\d+\s*\|\s*`([^`]+\.sql)`\s*\|/gm)].map(match => match[1])
  for (const file of manifest) await db.exec(read(path.join('supabase/migrations', file)))
  // Forward migration applied after the 60 production migrations (run twice to check retry safety).
  const sql = read(path.join('supabase/migrations', migrationFile))
  await db.exec(sql)
  await db.exec(sql)
})

after(async () => { await db?.close() })

function loadUnsubscribe(tokens, options = {}) {
  const inserts = []
  const supabaseAdmin = {
    from(table) {
      if (table !== 'unsubscribe_tokens') throw new Error('unexpected table ' + table)
      return {
        insert: async row => {
          inserts.push(row)
          if (tokens.has(row.token)) return { error: { code: '23505' } }
          tokens.set(row.token, row.email)
          return { error: null }
        },
        select: () => ({
          eq: (_column, value) => ({
            maybeSingle: async () => options.lookupError
              ? { data: null, error: options.lookupError }
              : { data: tokens.has(value) ? { email: tokens.get(value) } : null, error: null },
          }),
        }),
      }
    },
  }
  const lib = new Function('crypto', 'supabaseAdmin', strip(read('lib/unsubscribe.js')) + `;return {
    normalizeEmail, resolveUnsubscribeEmail, prepareUnsubscribeLinks, isValidUnsubscribeToken
  }`)(crypto, supabaseAdmin)
  lib.inserts = inserts
  return lib
}

test('PGlite: unsubscribe_tokens migration is repeatable, private to service_role and validates input', async () => {
  const table = (await rows(`
    select c.relrowsecurity as rls,
      has_table_privilege('anon','public.unsubscribe_tokens','select') as anon_select,
      has_table_privilege('authenticated','public.unsubscribe_tokens','insert') as user_insert,
      has_table_privilege('service_role','public.unsubscribe_tokens','select') as service_select,
      has_table_privilege('service_role','public.unsubscribe_tokens','insert') as service_insert,
      has_table_privilege('service_role','public.unsubscribe_tokens','delete') as service_delete
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname='public' and c.relname='unsubscribe_tokens'
  `))[0]
  assert.deepEqual(table, {
    rls: true,
    anon_select: false,
    user_insert: false,
    service_select: true,
    service_insert: true,
    service_delete: true,
  })

  const token = 'a'.repeat(64)
  await db.query("insert into unsubscribe_tokens(token,email) values($1,'buyer@example.com')", [token])
  assert.equal((await rows(`select email from unsubscribe_tokens where token='${token}'`))[0].email, 'buyer@example.com')
  await assert.rejects(() => db.query("insert into unsubscribe_tokens(token,email) values('short','buyer@example.com')"))
  await assert.rejects(() => db.query(`insert into unsubscribe_tokens(token,email) values('${'b'.repeat(64)}','Buyer@Example.com')`))
  await db.query(`delete from unsubscribe_tokens where token='${token}'`)
})

test('PGlite: customer erasure removes stored unsubscribe tokens for that email only', async () => {
  const a = 'c'.repeat(64)
  const b = 'd'.repeat(64)
  await db.query("insert into unsubscribe_tokens(token,email) values($1,'erase-me@example.com'),($2,'keep@example.com')", [a, b])
  await db.query("select admin_erase_customer_data(' ERASE-ME@Example.com ', '{}'::uuid[], '{}'::text[])")
  const remaining = (await rows('select token, email from unsubscribe_tokens')).map(row => [row.token, row.email])
  assert.deepEqual(remaining.filter(([, email]) => email === 'erase-me@example.com'), [])
  assert.deepEqual(remaining.filter(([, email]) => email === 'keep@example.com'), [[b, 'keep@example.com']])
  await db.query(`delete from unsubscribe_tokens where token='${b}'`)
})

test('generated links and headers contain only an opaque random token, never the email', async () => {
  process.env.UNSUBSCRIBE_SECRET = 'test-secret'
  const tokens = new Map()
  const lib = loadUnsubscribe(tokens)
  const links = await lib.prepareUnsubscribeLinks('Buyer+Tag@Example.com', 'https://onesilkribbon.com/')
  assert.match(links.token, /^[a-f0-9]{64}$/)
  assert.deepEqual(lib.inserts, [{ token: links.token, email: 'buyer+tag@example.com' }])
  assert.equal(tokens.get(links.token), 'buyer+tag@example.com')
  for (const url of [links.pageUrl, links.apiUrl, links.headers['List-Unsubscribe'].slice(1, -1)]) {
    assert.equal(url.includes('buyer'), false)
    assert.equal(url.includes('example.com'), false)
    assert.equal(url.includes('email='), false)
    assert.deepEqual([...new URL(url).searchParams.keys()], ['token'])
  }
  assert.equal(await lib.resolveUnsubscribeEmail(links.token, 'attacker@example.com'), 'buyer+tag@example.com')

  // Legacy email+HMAC links still resolve for already-sent marketing email.
  const legacy = crypto.createHmac('sha256', 'test-secret').update('buyer@example.com').digest('hex').slice(0, 40)
  assert.equal(await lib.resolveUnsubscribeEmail(legacy, ' Buyer@Example.com '), 'buyer@example.com')
  assert.equal(await lib.resolveUnsubscribeEmail(legacy, 'other@example.com'), '')
})

function routeHarness({ tokens = new Map(), existing = true, insertConflict = false, lookupError = null } = {}) {
  const calls = { updates: [], inserts: [], deletes: [], lookups: [] }
  const lib = loadUnsubscribe(tokens, { lookupError })
  const supabaseAdmin = {
    from(table) {
      const state = { table }
      const q = {
        update: row => { state.update = row; return q },
        select: () => q,
        eq: (column, value) => { state.eq = [column, value]; return q },
        insert: row => { state.insert = row; return q },
        delete: () => { state.deleted = true; return q },
        then: (resolve, reject) => {
          let result
          if (table === 'subscribers' && state.update) {
            calls.updates.push({ row: state.update, eq: state.eq })
            result = { data: existing ? [{ id: 'sub-1' }] : [], error: null }
          } else if (table === 'subscribers' && state.insert) {
            calls.inserts.push({ row: state.insert })
            result = { error: insertConflict ? { code: '23505' } : null }
          } else {
            if (table === 'newsletter_subscribers' && state.deleted) calls.deletes.push(state.eq)
            result = { error: null }
          }
          Promise.resolve(result).then(resolve, reject)
        },
      }
      return q
    },
  }
  const { GET, POST } = loadPaymentModule('app/api/unsubscribe/route.js', {
    publicOrigin, NextResponse, supabaseAdmin,
    resolveUnsubscribeEmail: async (token, email) => {
      calls.lookups.push({ token, email })
      return lib.resolveUnsubscribeEmail(token, email)
    },
  }, '({ GET, POST })')
  return { GET, POST, calls, tokens, lib }
}

test('unsubscribe route supports opaque confirmation forms, RFC 8058 one-click POST and legacy links idempotently', async () => {
  process.env.UNSUBSCRIBE_SECRET = 'test-secret'
  const token = 'e'.repeat(64)
  const tokens = new Map([[token, 'buyer@example.com']])
  const h = routeHarness({ tokens })

  const page = await h.GET(new Request(`https://localhost:3100/api/unsubscribe?token=${token}`))
  assert.equal(page.status, 302)
  assert.equal(page.headers.get('location'), `https://onesilkribbon.com/unsubscribe?token=${token}`)
  assert.equal(page.headers.get('location').includes('buyer'), false)

  // Confirm page form only submits the opaque token (no email field).
  const formBody = new URLSearchParams({ token })
  const confirmed = await h.POST(new Request('https://onesilkribbon.com/api/unsubscribe', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: formBody,
  }))
  assert.equal(confirmed.status, 303)
  assert.equal(confirmed.headers.get('location'), 'https://onesilkribbon.com/unsubscribe?done=1')
  assert.equal(h.calls.lookups.at(-1).token, token)
  assert.ok(h.calls.lookups.at(-1).email == null, 'opaque token must not need an email parameter')
  assert.deepEqual(h.calls.updates.at(-1), {
    row: { status: 'unsubscribed', verified: false, verify_token: null, token_expires_at: null },
    eq: ['email', 'buyer@example.com'],
  })

  // RFC 8058 one-click POST: token in query, List-Unsubscribe body only, must return 2xx JSON.
  const oneClick = await h.POST(new Request(`https://onesilkribbon.com/api/unsubscribe?token=${token}`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'List-Unsubscribe=One-Click',
  }))
  assert.equal(oneClick.status, 200)
  assert.deepEqual(await oneClick.json(), { ok: true })
  assert.equal(oneClick.headers.has('location'), false)
  // Repeating the opt-out is idempotent.
  const repeat = await h.POST(new Request(`https://onesilkribbon.com/api/unsubscribe?token=${token}`, {
    method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'List-Unsubscribe=One-Click',
  }))
  assert.equal(repeat.status, 200)
  assert.equal(h.calls.updates.length, 3)
  assert.ok(h.calls.deletes.length >= 1)

  // Unknown opaque token returns an invalid link, not a lookup fallback.
  const unknown = await h.POST(new Request('https://onesilkribbon.com/api/unsubscribe', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token: 'f'.repeat(64) }),
  }))
  assert.equal(unknown.status, 303)
  assert.equal(unknown.headers.get('location'), 'https://onesilkribbon.com/unsubscribe?error=1')

  // Legacy email+HMAC still works for already-sent emails.
  const legacy = crypto.createHmac('sha256', 'test-secret').update('legacy@example.com').digest('hex').slice(0, 40)
  const legacyPage = await h.GET(new Request(`https://localhost:3100/api/unsubscribe?email=legacy%40example.com&token=${legacy}`))
  assert.equal(legacyPage.headers.get('location'), `https://onesilkribbon.com/unsubscribe?email=legacy%40example.com&token=${legacy}`)
  const legacyPost = await h.POST(new Request('https://onesilkribbon.com/api/unsubscribe', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token: legacy, email: 'legacy@example.com' }),
  }))
  assert.equal(legacyPost.status, 303)
  assert.equal(legacyPost.headers.get('location'), 'https://onesilkribbon.com/unsubscribe?done=1')
})

test('unsubscribe route returns 503 when token lookup fails and handles missing subscriber row idempotently', async () => {
  const failing = routeHarness({ tokens: new Map(), lookupError: { code: 'XX000' } })
  const failed = await failing.POST(new Request(`https://onesilkribbon.com/api/unsubscribe?token=${'a'.repeat(64)}`, { method: 'POST' }))
  assert.equal(failed.status, 503)
  assert.equal(failed.headers.get('cache-control'), 'no-store')

  const tokens = new Map([['b'.repeat(64), 'new@example.com']])
  const h = routeHarness({ tokens, existing: false })
  const first = await h.POST(new Request(`https://onesilkribbon.com/api/unsubscribe?token=${'b'.repeat(64)}`, { method: 'POST' }))
  assert.equal(first.status, 200)
  assert.deepEqual(h.calls.inserts, [{ row: { email: 'new@example.com', status: 'unsubscribed', verified: false, source: 'unsubscribe' } }])
})

test('admin send-email and verify-email callers issue opaque unsubscribe links with no email in the URL', async () => {
  const previousSite = process.env.NEXT_PUBLIC_SITE_URL
  delete process.env.NEXT_PUBLIC_SITE_URL
  try {
  const tokens = new Map()
  const lib = loadUnsubscribe(tokens)
  const sent = []
  const source = strip(read('app/api/admin/send-email/route.js'))
  const POST = new Function(
    'verifyAdmin', 'siteConfig', 'escapeHtml', 'supabaseAdmin', 'errorResponse', 'sendEmail',
    'normalizeEmail', 'prepareUnsubscribeLinks', 'unsubscribeFooter', 'auditEmail', 'recordAdminAction',
    'validateEmailAttachments', 'validateEmailAttachmentDetails', 'validateEmailAttachmentContents',
    'prepareEmailAttachmentUploads', 'readEmailAttachments', 'removeEmailAttachmentUploads', 'validEmailAttachmentIds',
    'isErased',
    source + ';return POST'
  )(
    async () => ({ email: 'owner@example.test' }),
    { brand: 'Test Shop', tagline: 'Silk', ownerEmail: 'owner@example.test', siteUrl: 'https://shop.example.test' },
    value => value,
    { from: table => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }) },
    error => { throw error },
    async message => { sent.push(message) },
    lib.normalizeEmail,
    lib.prepareUnsubscribeLinks,
    url => `<footer data-unsubscribe="${url}">Unsubscribe</footer>`,
    () => 'email-hash',
    async () => {},
    () => null, () => null, () => null,
    async () => [], async () => [], async () => {}, () => true,
    () => false
  )
  const response = await POST(new Request('https://shop.example.test/api/admin/send-email', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ to: 'Buyer@Example.test', subject: 'News', body: 'Hello' }),
  }))
  assert.equal(response.status, 200)
  assert.equal(sent.length, 1)
  assert.equal(lib.inserts.length, 1)
  assert.equal(lib.inserts[0].email, 'buyer@example.test')
  assert.match(sent[0].headers['List-Unsubscribe'], new RegExp(`^<https://shop\\.example\\.test/api/unsubscribe\\?token=${lib.inserts[0].token}>$`))
  assert.match(sent[0].html, new RegExp(`data-unsubscribe="https://shop\\.example\\.test/unsubscribe\\?token=${lib.inserts[0].token}"`))
  for (const value of [sent[0].html, sent[0].headers['List-Unsubscribe']]) {
    assert.equal(value.includes('buyer'), false)
    assert.equal(value.includes('email='), false)
  }

  const coupon = []
  const { sendCouponEmail } = loadPaymentModule('app/api/verify-email/route.js', {
    sendEmail: async message => { coupon.push(message) },
    unsubscribeFooter: url => `<footer data-unsubscribe="${url}">Unsubscribe</footer>`,
    prepareUnsubscribeLinks: lib.prepareUnsubscribeLinks,
  }, '{ sendCouponEmail }')
  await sendCouponEmail('Welcome@Example.org', 'OSR-TESTCODE')
  assert.equal(coupon.length, 1)
  assert.equal(lib.inserts.length, 2)
  assert.equal(lib.inserts[1].email, 'welcome@example.org')
  assert.match(coupon[0].html, new RegExp(`data-unsubscribe="https://onesilkribbon\\.com/unsubscribe\\?token=${lib.inserts[1].token}"`))
  assert.equal(coupon[0].html.includes('welcome%40'), false)
  assert.equal(coupon[0].html.includes('email='), false)
  assert.match(coupon[0].headers['List-Unsubscribe'], new RegExp(`^<https://onesilkribbon\\.com/api/unsubscribe\\?token=${lib.inserts[1].token}>$`))
  } finally {
    if (previousSite === undefined) delete process.env.NEXT_PUBLIC_SITE_URL
    else process.env.NEXT_PUBLIC_SITE_URL = previousSite
  }
})
