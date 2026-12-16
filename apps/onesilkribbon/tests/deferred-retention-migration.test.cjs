const { test, before, after, beforeEach } = require('node:test')
const assert = require('node:assert/strict')
const { PGlite } = require('@electric-sql/pglite')
const fs = require('node:fs')
const path = require('node:path')

let db
const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const migration = file => read(path.join('supabase/migrations', file))
const NOW = '2026-12-18T12:00:00.000Z'
const rows = async (sql, params) => (await db.query(sql, params)).rows
const prune = async pNow => rows('select public.admin_prune_operational_data($1::timestamptz) as result', [pNow]).then(r => r[0].result)

before(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema auth;
    create function public.is_admin_user() returns boolean language sql stable as $$ select false $$;
    create table public.subscribers (
      id uuid primary key default gen_random_uuid(),
      email text unique,
      verify_token text,
      token_expires_at timestamptz,
      source text,
      status text,
      verified boolean default false
    );
  `)
  await db.exec(migration('2026-09-02-email-log.sql'))
  await db.exec(migration('2026-10-14-subscription-safety.sql'))
  const cleanup = migration('2026-12-18-retention-cleanup.sql')
  await db.exec(cleanup)
  await db.exec(cleanup) // Forward migration is safe to re-run.
  await db.exec(`
    create table public.orders (
      id uuid primary key default gen_random_uuid(),
      order_number text unique,
      customer_email text,
      created_at timestamptz default now()
    );
    create table public.payment_receipts (
      id uuid primary key default gen_random_uuid(),
      payment_id text,
      evidence jsonb,
      created_at timestamptz default now()
    );
    create table public.admin_audit_log (
      id uuid primary key default gen_random_uuid(),
      action text,
      detail jsonb,
      created_at timestamptz default now()
    );
  `)
})

after(async () => { await db?.close() })

beforeEach(async () => {
  await db.exec(`
    truncate public.subscription_email_attempts, public.subscription_email_requests, public.email_log,
      public.orders, public.payment_receipts, public.admin_audit_log;
  `)
})

test('prunes expired subscription counters/requests and tiers email_log retention without touching order evidence', async () => {
  await db.exec(`
    insert into public.subscription_email_attempts(email, created_at) values
      ('old@example.org', '${NOW}'::timestamptz - interval '49 hours'),
      ('recent@example.org', '${NOW}'::timestamptz - interval '47 hours');

    insert into public.subscription_email_requests(email, verify_token, token_expires_at, created_at, sent_at) values
      ('old-sent@example.org', repeat('a', 64), '${NOW}'::timestamptz - interval '30 days', '${NOW}'::timestamptz - interval '31 days', '${NOW}'::timestamptz - interval '30 days'),
      ('old-expired@example.org', repeat('b', 64), '${NOW}'::timestamptz - interval '1 day', '${NOW}'::timestamptz - interval '31 days', null),
      ('old-pending@example.org', repeat('c', 64), '${NOW}'::timestamptz + interval '2 days', '${NOW}'::timestamptz - interval '31 days', null),
      ('recent-sent@example.org', repeat('d', 64), '${NOW}'::timestamptz + interval '1 day', '${NOW}'::timestamptz - interval '29 days', '${NOW}'::timestamptz - interval '28 days'),
      ('recent-expired@example.org', repeat('e', 64), '${NOW}'::timestamptz - interval '1 day', '${NOW}'::timestamptz - interval '29 days', null);

    insert into public.email_log(kind, to_email, subject, order_number, status, error, created_at) values
      ('contact', 'thirteen@example.org', 'Question from Alice', 'OSR-OLD-13', 'failed', 'provider rejected', '${NOW}'::timestamptz - interval '13 months'),
      ('order_confirmation', 'twentyfive@example.org', 'Order for Alice', 'OSR-OLD-25', 'sent', null, '${NOW}'::timestamptz - interval '25 months'),
      ('shipping', 'eleven@example.org', 'Recent shipment', 'OSR-OLD-11', 'sent', null, '${NOW}'::timestamptz - interval '11 months');

    insert into public.orders(order_number, customer_email, created_at) values
      ('OSR-PAID-OLD', 'paid@example.org', '${NOW}'::timestamptz - interval '30 months');
    insert into public.payment_receipts(payment_id, evidence, created_at) values
      ('pi_old', '{"paid":true}'::jsonb, '${NOW}'::timestamptz - interval '30 months');
    insert into public.admin_audit_log(action, detail, created_at) values
      ('order.refund', '{"order":"OSR-PAID-OLD"}'::jsonb, '${NOW}'::timestamptz - interval '30 months');
  `)

  assert.deepEqual(await prune(NOW), {
    attemptsDeleted: 1,
    requestsDeleted: 2,
    emailSubjectsCleared: 2,
    emailRecipientsRedacted: 1,
  })

  assert.deepEqual(await rows('select email from public.subscription_email_attempts order by email'), [
    { email: 'recent@example.org' },
  ])
  assert.deepEqual(await rows('select email from public.subscription_email_requests order by email'), [
    { email: 'old-pending@example.org' },
    { email: 'recent-expired@example.org' },
    { email: 'recent-sent@example.org' },
  ])

  const emailLog = await rows(`select kind, to_email, subject, order_number, status, error
    from public.email_log order by order_number`)
  assert.deepEqual(emailLog, [
    { kind: 'shipping', to_email: 'eleven@example.org', subject: 'Recent shipment', order_number: 'OSR-OLD-11', status: 'sent', error: null },
    { kind: 'contact', to_email: 'thirteen@example.org', subject: null, order_number: 'OSR-OLD-13', status: 'failed', error: null },
    { kind: 'order_confirmation', to_email: 'deleted-customer@invalid', subject: null, order_number: 'OSR-OLD-25', status: 'sent', error: null },
  ])

  // Paid order, payment evidence and audit log rows are untouched.
  assert.deepEqual(await rows('select order_number, customer_email from public.orders'), [
    { order_number: 'OSR-PAID-OLD', customer_email: 'paid@example.org' },
  ])
  assert.deepEqual(await rows('select payment_id, evidence from public.payment_receipts'), [
    { payment_id: 'pi_old', evidence: { paid: true } },
  ])
  assert.deepEqual(await rows('select action, detail from public.admin_audit_log'), [
    { action: 'order.refund', detail: { order: 'OSR-PAID-OLD' } },
  ])

  // Second call is a no-op and returns zero counts.
  assert.deepEqual(await prune(NOW), {
    attemptsDeleted: 0,
    requestsDeleted: 0,
    emailSubjectsCleared: 0,
    emailRecipientsRedacted: 0,
  })
})

test('default and null p_now use the database clock for daily scheduler/manual calls', async () => {
  await db.exec(`
    insert into public.subscription_email_attempts(email, created_at)
      values ('old@example.org', now() - interval '49 hours');
    insert into public.subscription_email_requests(email, verify_token, token_expires_at, created_at, sent_at)
      values ('old@example.org', repeat('f', 64), now() - interval '1 day', now() - interval '31 days', now() - interval '30 days');
    insert into public.email_log(kind, to_email, subject, order_number, status, error, created_at)
      values ('contact', 'old@example.org', 'Old subject', null, 'failed', 'old error', now() - interval '13 months');
  `)

  const first = await rows('select public.admin_prune_operational_data() as result').then(r => r[0].result)
  assert.deepEqual(first, {
    attemptsDeleted: 1,
    requestsDeleted: 1,
    emailSubjectsCleared: 1,
    emailRecipientsRedacted: 0,
  })

  // Null uses now() rather than failing or deleting nothing by accident.
  await db.exec(`insert into public.subscription_email_attempts(email, created_at)
    values ('old2@example.org', now() - interval '49 hours')`)
  const second = await rows('select public.admin_prune_operational_data(null) as result').then(r => r[0].result)
  assert.equal(second.attemptsDeleted, 1)
})

test('cleanup RPC is security definer, service_role-only, and keeps RLS in place', async () => {
  const fn = (await rows(`
    select p.prosecdef, p.proconfig, pg_get_function_arguments(p.oid) as args,
      has_function_privilege('anon', 'public.admin_prune_operational_data(timestamptz)', 'execute') as anon_exec,
      has_function_privilege('authenticated', 'public.admin_prune_operational_data(timestamptz)', 'execute') as auth_exec,
      has_function_privilege('service_role', 'public.admin_prune_operational_data(timestamptz)', 'execute') as service_exec
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'admin_prune_operational_data'
  `))[0]
  assert.equal(fn.prosecdef, true)
  assert.equal(fn.anon_exec, false)
  assert.equal(fn.auth_exec, false)
  assert.equal(fn.service_exec, true)
  assert.match(fn.args, /p_now.*DEFAULT now\(\)/i)
  assert.match(String(fn.proconfig), /search_path=public/)

  const tables = await rows(`
    select relname, relrowsecurity,
      has_table_privilege('anon', c.oid, 'select') as anon_read,
      has_table_privilege('authenticated', c.oid, 'select') as auth_read
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname in ('email_log', 'subscription_email_requests', 'subscription_email_attempts')
    order by relname
  `)
  assert.deepEqual(tables, [
    { relname: 'email_log', relrowsecurity: true, anon_read: false, auth_read: false },
    { relname: 'subscription_email_attempts', relrowsecurity: true, anon_read: false, auth_read: false },
    { relname: 'subscription_email_requests', relrowsecurity: true, anon_read: false, auth_read: false },
  ])

  const indexes = await rows(`select indexname from pg_indexes
    where schemaname = 'public' and tablename = 'subscription_email_requests'
      and indexname = 'subscription_requests_created_at'`)
  assert.equal(indexes.length, 1)
})

test('migration documents the concrete retention defaults and redaction placeholder', () => {
  const sql = migration('2026-12-18-retention-cleanup.sql')
  for (const pattern of [/'48 hours'/, /'30 days'/, /'12 months'/, /'24 months'/, /deleted-customer@invalid/]) {
    assert.match(sql, pattern)
  }
  assert.match(sql, /security definer/i)
  assert.match(sql, /revoke all on function public\.admin_prune_operational_data\(timestamptz\) from public, anon, authenticated/i)
  assert.match(sql, /grant execute on function public\.admin_prune_operational_data\(timestamptz\) to service_role/i)
})
