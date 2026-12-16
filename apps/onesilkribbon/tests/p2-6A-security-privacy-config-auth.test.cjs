const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')
const core = file => fs.readFileSync(path.resolve(root, '../../packages/core', file), 'utf8')
const strip = source => source
  .replace(/^'use client'\r?\n/, '')
  .replace(/^import .*$/gm, '')
  .replace(/^export (?=const |function |async function)/gm, '')

test('security headers include unsubscribe pages and proxy body buffering is bounded', () => {
  const source = read('next.config.js')
  assert.match(source, /proxyClientMaxBodySize:\s*'6mb'/)
  const list = source.slice(source.indexOf('...['), source.indexOf('].map(source'))
  assert.match(list, /'\/unsubscribe'/)
  assert.match(list, /'\/api\/unsubscribe'/)
  assert.match(source, /key:\s*'Referrer-Policy',\s*value:\s*'no-referrer'/)
})

test('Supabase browser client always passes a Secure production cookie option', () => {
  for (const [nodeEnv, expectedSecure] of [['production', true], ['development', false]]) {
    let args
    const source = strip(core('lib/supabase-browser.js'))
    const createSupabaseBrowserClient = new Function('process', 'createBrowserClient', source + ';return createSupabaseBrowserClient')(
      { env: { NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon', NODE_ENV: nodeEnv } },
      (...received) => { args = received; return {} }
    )
    createSupabaseBrowserClient()
    assert.equal(args[2].cookieOptions.path, '/')
    assert.equal(args[2].cookieOptions.sameSite, 'lax')
    assert.equal(args[2].cookieOptions.secure, expectedSecure)
  }
})

test('admin auth passes cookieOptions and rejects unconfirmed admin identities on the slow path', async () => {
  const source = strip(read('admin/auth.js'))
  async function verify(nodeEnv, user) {
    let options
    const mod = new Function('process', 'createServerClient', 'headers', 'cookies', source + ';return { verifyAdmin, isAdminUser }')(
      { env: { ADMIN_EMAILS: 'admin@example.test', NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon', NODE_ENV: nodeEnv } },
      (_url, _key, received) => {
        options = received
        return { auth: { getUser: async () => ({ data: { user }, error: null }) } }
      },
      async () => new Headers(),
      async () => ({ getAll: () => [], set: () => {} })
    )
    const result = await mod.verifyAdmin()
    return { result, options, mod }
  }
  const unconfirmed = await verify('production', { email: 'admin@example.test', email_confirmed_at: null })
  assert.equal(unconfirmed.result, null)
  assert.equal(unconfirmed.options.cookieOptions.secure, true)
  assert.equal(unconfirmed.options.cookieOptions.path, '/')
  assert.equal(unconfirmed.options.cookieOptions.sameSite, 'lax')
  assert.equal(unconfirmed.mod.isAdminUser({ email: 'admin@example.test', confirmed_at: '2026-01-01T00:00:00Z' }), true)
  assert.equal(unconfirmed.mod.isAdminUser({ email: 'buyer@example.test', confirmed_at: '2026-01-01T00:00:00Z' }), false)

  const confirmed = await verify('development', { email: 'admin@example.test', email_confirmed_at: '2026-01-01T00:00:00Z' })
  assert.equal(confirmed.result.email, 'admin@example.test')
  assert.equal(confirmed.options.cookieOptions.secure, false)
})

test('metadata strings are normalized before UI consumers and userInitial never throws', () => {
  const source = core('lib/auth.js')
  const initialModule = source.match(/export function userInitial\(user\) \{[\s\S]*?\n\}/)[0].replace(/^export /, '')
  const userInitial = new Function(initialModule + ';return userInitial')()
  assert.equal(userInitial({ name: 'ada', email: 'x@y.test' }), 'A')
  assert.equal(userInitial({ name: '', email: 'bob@example.test' }), 'B')
  assert.equal(userInitial({ name: 123, email: 'x@y.test' }), '1')
  assert.doesNotThrow(() => userInitial({ name: null, email: null }))
  assert.equal(userInitial({ name: null, email: null }), '?')

  const buildSource = source.match(/function buildUser\(session\) \{[\s\S]*?\n  \}/)[0]
  const buildUser = new Function(buildSource + ';return buildUser')()
  assert.equal(buildUser(null), null)
  const bad = buildUser({
    user: { id: 'u1', email: 'buyer@example.test', user_metadata: { full_name: 123, avatar_url: { x: 1 } } },
    access_token: 'token',
  })
  assert.deepEqual(bad, { id: 'u1', email: 'buyer@example.test', name: '', avatar: '', accessToken: 'token' })
  const good = buildUser({
    user: { id: 'u1', email: 'buyer@example.test', user_metadata: { full_name: 'Ada Lovelace', avatar_url: 'https://cdn.example/a.png' } },
    access_token: 'token',
  })
  assert.equal(good.name, 'Ada Lovelace')
  assert.equal(good.avatar, 'https://cdn.example/a.png')
})

test('subscribeEmail no longer reports the server-unreachable already flag', async () => {
  const source = strip(core('lib/client/subscribe.js'))
  const { subscribeEmail } = new Function('fetch', source + ';return { subscribeEmail }')(
    async () => ({ ok: true, json: async () => ({ ok: true, already: true }) })
  )
  const result = await subscribeEmail('buyer@example.test', 'footer')
  assert.deepEqual(result, { ok: true })
})
