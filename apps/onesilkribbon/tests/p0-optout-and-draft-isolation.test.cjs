const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { PGlite } = require('@electric-sql/pglite')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')
const strip = source => source.replace(/^import .*$/gm, '').replace(/^export /gm, '')

function createStorage() {
  const map = new Map()
  return {
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: k => map.delete(k),
  }
}

test('P0-1: prepare_subscription_email preserves unsubscribed status before double opt-in and customer_directory excludes pending', async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create schema auth;
      create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb);
      create or replace function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
    `)
    await db.exec(read('supabase/schema.sql'))
    for (const file of [
      '2026-09-02-customer-summary.sql',
      '2026-10-14-payment-reliability.sql',
      '2026-10-14-inventory-coupons.sql',
      '2026-10-14-subscription-safety.sql',
      '2026-11-06-pii-erasure-and-order-closing.sql',
      '2026-11-07-customer-identity.sql',
      '2026-11-08-admin-backoffice.sql',
      '2026-11-25-customer-directory-and-erasure.sql',
      '2026-12-14-welcome-coupons.sql',
      '2026-12-16-welcome-coupon-reclaim.sql',
      '2026-12-24-customer-acquisition-and-enquiries.sql',
      '2027-01-02-p0-optout-and-directory.sql',
    ]) {
      await db.exec(read(path.join('supabase/migrations', file)))
    }

    const email = 'optedout@example.com'
    const token = 'a'.repeat(64)
    await db.query(
      `insert into subscribers(email, source, status, verified) values ($1, 'welcome_popup', 'unsubscribed', false)`,
      [email],
    )
    await db.query(
      `insert into subscribers(email, source, status, verified) values ('pending@example.com', 'welcome_popup', 'pending', false)`,
    )

    // Unauthenticated re-subscribe attempt must NOT overwrite status='unsubscribed'
    const prep = (await db.query(
      'select prepare_subscription_email($1, $2, $3) as r',
      [email, 'welcome_popup', token],
    )).rows[0].r
    assert.equal(prep.verify_token, token)

    const beforeConfirm = (await db.query('select status, verified from subscribers where email = $1', [email])).rows[0]
    assert.deepEqual(beforeConfirm, { status: 'unsubscribed', verified: false })

    const dirBefore = Object.fromEntries((await db.query(
      `select email, subscribed from customer_directory where email in ($1, 'pending@example.com')`,
      [email],
    )).rows.map(r => [r.email, r.subscribed]))
    assert.equal(dirBefore[email], false)
    assert.equal(dirBefore['pending@example.com'], false)

    // Only after the recipient explicitly clicks the verification link does status flip to active
    const claimed = (await db.query('select claim_welcome_coupon($1) as r', [token])).rows[0].r
    assert.match(claimed.coupon_code, /^OSR-/)
    const afterConfirm = (await db.query('select status, verified from subscribers where email = $1', [email])).rows[0]
    assert.deepEqual(afterConfirm, { status: 'active', verified: true })

    const dirAfter = (await db.query('select subscribed from customer_directory where email = $1', [email])).rows[0]
    assert.equal(dirAfter.subscribed, true)

    // Verify privileges stay service_role-only
    const privs = (await db.query(`
      select
        has_function_privilege('anon', 'prepare_subscription_email(text,text,text)', 'execute') as anon_fn,
        has_function_privilege('authenticated', 'prepare_subscription_email(text,text,text)', 'execute') as auth_fn,
        has_function_privilege('service_role', 'prepare_subscription_email(text,text,text)', 'execute') as srv_fn,
        has_table_privilege('anon', 'customer_directory', 'select') as anon_dir,
        has_table_privilege('authenticated', 'customer_directory', 'select') as auth_dir,
        has_table_privilege('service_role', 'customer_directory', 'select') as srv_dir
    `)).rows[0]
    assert.deepEqual(privs, {
      anon_fn: false, auth_fn: false, srv_fn: true,
      anon_dir: false, auth_dir: false, srv_dir: true,
    })
  } finally {
    await db.close()
  }

  assert.match(
    read('admin/api/customers.js'),
    /subscribed:\s*!!subscriber && subscriber\.status !== 'unsubscribed' && \(subscriber\.verified === true \|\| subscriber\.status === 'active'\)/,
  )
})

test('P0-2: checkout draft isolates signed-in user PII from guests/other users and clears on signOut', () => {
  const localStorage = createStorage()
  const sessionStorage = createStorage()
  const ctx = vm.createContext({ localStorage, sessionStorage, Date, JSON })
  vm.runInContext(strip(read('lib/checkout-browser.js')), ctx)

  ctx.saveCheckoutDraft({ email: 'alice@example.com', firstName: 'Alice', line1: '10 Downing St' }, 'user-a')
  // Guest (explicit null) and User B must NEVER see User A's draft
  assert.equal(ctx.readCheckoutDraft(null), null)
  assert.equal(ctx.readCheckoutDraft('user-b'), null)
  // User A still restores their own draft
  assert.deepEqual(ctx.readCheckoutDraft('user-a'), { email: 'alice@example.com', firstName: 'Alice', line1: '10 Downing St' })
  // clearCheckoutDraft wipes storage
  ctx.clearCheckoutDraft()
  assert.equal(ctx.readCheckoutDraft('user-a'), null)

  // Guest draft (userId: null) still restores for guest or newly signed-in user
  ctx.saveCheckoutDraft({ email: 'guest@example.com' }, null)
  assert.deepEqual(ctx.readCheckoutDraft(null), { email: 'guest@example.com' })
  assert.deepEqual(ctx.readCheckoutDraft('user-a'), { email: 'guest@example.com' })

  // Verify checkout page waits for authLoading and passes explicit user?.id ?? null
  const checkoutSrc = read('app/checkout/page.jsx')
  assert.match(checkoutSrc, /const \{ user, loading: authLoading \} = useAuth\(\)/)
  assert.match(checkoutSrc, /if \(authLoading === true\) return/)
  assert.match(checkoutSrc, /const authKey = user\?\.id \?\? null/)
  assert.match(checkoutSrc, /readCheckoutDraft\(authKey\)/)

  // Verify AuthProvider.signOut clears the checkout draft key
  const authSrc = fs.readFileSync(path.resolve(root, '../../packages/core/lib/auth.js'), 'utf8')
  assert.match(authSrc, /sessionStorage\.removeItem\('osr-checkout-return-details'\)/)
})
