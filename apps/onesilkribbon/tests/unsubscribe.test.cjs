const { test } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')

// lib/unsubscribe.js 是 ESM；测试沿用项目里的做法：去掉 import/export 后注入依赖执行。
function loadUnsubscribe(db = {}) {
  const source = read('lib/unsubscribe.js')
    .replace(/^import .*$/gm, '')
    .replace(/^export (?=const |function |async function)/gm, '')
  return new Function('crypto', 'supabaseAdmin', source + `;return {
    normalizeEmail, unsubscribeToken, verifyUnsubscribeToken,
    isValidUnsubscribeToken, createUnsubscribeToken, lookupUnsubscribeToken, resolveUnsubscribeEmail,
    prepareUnsubscribeLinks, unsubscribePageUrl, unsubscribeApiUrl, unsubscribeHeaders
  }`)(crypto, db)
}

const u = loadUnsubscribe()

test('email normalisation is trim + lowercase', () => {
  assert.equal(u.normalizeEmail('  Buyer@Example.COM '), 'buyer@example.com')
  assert.equal(u.normalizeEmail(null), '')
  assert.equal(u.normalizeEmail(123), '')
})

test('legacy HMAC token remains deterministic, per-email and tamper-evident', () => {
  process.env.UNSUBSCRIBE_SECRET = 'test-secret'
  const a = u.unsubscribeToken('Buyer@Example.com')
  assert.match(a, /^[a-f0-9]{40}$/)
  assert.equal(a, u.unsubscribeToken('  buyer@example.com '))
  assert.notEqual(a, u.unsubscribeToken('other@example.com'))

  assert.equal(u.verifyUnsubscribeToken('buyer@example.com', a), true)
  assert.equal(u.verifyUnsubscribeToken('buyer@example.com', a.replace(/.$/, '0')), false)
  assert.equal(u.verifyUnsubscribeToken('buyer@example.com', ''), false)
  assert.equal(u.verifyUnsubscribeToken('buyer@example.com', a.slice(0, 20)), false)

  // 换密钥后旧链接失效（部署时轮换 UNSUBSCRIBE_SECRET 的预期行为）。
  process.env.UNSUBSCRIBE_SECRET = 'different-secret'
  assert.equal(u.verifyUnsubscribeToken('buyer@example.com', a), false)
  process.env.UNSUBSCRIBE_SECRET = 'test-secret'
})

test('links point at the human page and the one-click API, with only an opaque token', async () => {
  const inserts = []
  const db = {
    from: table => ({
      insert: async row => { inserts.push({ table, row }); return { error: null } },
    }),
  }
  const lib = loadUnsubscribe(db)
  const links = await lib.prepareUnsubscribeLinks('Buyer+Tag@Example.com', 'https://onesilkribbon.com/')
  assert.match(links.token, /^[a-f0-9]{64}$/)
  assert.equal(inserts.length, 1)
  assert.deepEqual(inserts[0], { table: 'unsubscribe_tokens', row: { token: links.token, email: 'buyer+tag@example.com' } })
  assert.equal(links.pageUrl, `https://onesilkribbon.com/unsubscribe?token=${links.token}`)
  assert.equal(links.apiUrl, `https://onesilkribbon.com/api/unsubscribe?token=${links.token}`)
  for (const url of [links.pageUrl, links.apiUrl]) {
    const parsed = new URL(url)
    assert.deepEqual([...parsed.searchParams.keys()], ['token'])
    assert.ok(!url.includes('buyer'))
    assert.ok(!url.includes('example.com'))
    assert.ok(!url.includes('email='))
  }
  assert.equal(links.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click')
  assert.equal(links.headers['List-Unsubscribe'], `<${links.apiUrl}>`)

  const a = await lib.unsubscribePageUrl('buyer@example.com', 'https://onesilkribbon.com')
  const b = await lib.unsubscribePageUrl('buyer@example.com', 'https://onesilkribbon.com')
  assert.notEqual(a, b, 'each issued link uses a fresh random token')
  const api = await lib.unsubscribeApiUrl('buyer@example.com', 'https://onesilkribbon.com')
  assert.match(api, /^https:\/\/onesilkribbon\.com\/api\/unsubscribe\?token=[a-f0-9]{64}$/)
  const headers = await lib.unsubscribeHeaders('buyer@example.com', 'https://onesilkribbon.com')
  assert.equal(headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click')
  assert.match(headers['List-Unsubscribe'], /^<https:\/\/onesilkribbon\.com\/api\/unsubscribe\?token=[a-f0-9]{64}>$/)
})

test('opaque tokens resolve to the stored email and reject malformed or unknown tokens', async () => {
  const token = 'a'.repeat(64)
  const db = {
    from: table => ({
      select: () => ({
        eq: (column, value) => ({
          maybeSingle: async () => {
            assert.equal(table, 'unsubscribe_tokens')
            assert.equal(column, 'token')
            return { data: value === token ? { email: 'Buyer@Example.com' } : null, error: null }
          },
        }),
      }),
    }),
  }
  const lib = loadUnsubscribe(db)
  assert.equal(lib.isValidUnsubscribeToken(token), true)
  assert.equal(lib.isValidUnsubscribeToken('z'.repeat(64)), false)
  assert.equal(await lib.lookupUnsubscribeToken(token), 'buyer@example.com')
  assert.equal(await lib.lookupUnsubscribeToken('b'.repeat(64)), '')
  assert.equal(await lib.lookupUnsubscribeToken('a'.repeat(63)), '')
  assert.equal(await lib.resolveUnsubscribeEmail(token, 'attacker@example.com'), 'buyer@example.com',
    'opaque token ignores any supplied email')
  assert.equal(await lib.resolveUnsubscribeEmail(token, ''), 'buyer@example.com')

  const failing = loadUnsubscribe({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: { code: 'XX000' } }) }) }) }),
  })
  await assert.rejects(() => failing.resolveUnsubscribeEmail(token), /lookup unavailable/)
})

test('legacy email+HMAC tokens still resolve and malformed tokens are rejected without throwing', async () => {
  process.env.UNSUBSCRIBE_SECRET = 'test-secret'
  const legacy = u.unsubscribeToken('buyer@example.com')
  assert.equal(await u.resolveUnsubscribeEmail(legacy, ' Buyer@Example.com '), 'buyer@example.com')
  assert.equal(await u.resolveUnsubscribeEmail(legacy, 'other@example.com'), '')
  assert.equal(await u.resolveUnsubscribeEmail('é'.repeat(40), 'buyer@example.com'), '')
  assert.equal(await u.resolveUnsubscribeEmail('z'.repeat(40), 'buyer@example.com'), '')
  assert.equal(await u.resolveUnsubscribeEmail('a'.repeat(39), 'buyer@example.com'), '')
  assert.equal(u.verifyUnsubscribeToken('buyer@example.com', 'é'.repeat(40)), false)
  assert.doesNotThrow(() => u.verifyUnsubscribeToken('buyer@example.com', 'é'.repeat(40)))
})

test('production without a signing secret fails closed for legacy links instead of using a public fallback', () => {
  const previous = {
    secret: process.env.UNSUBSCRIBE_SECRET,
    service: process.env.SUPABASE_SERVICE_KEY,
    env: process.env.NODE_ENV,
  }
  delete process.env.UNSUBSCRIBE_SECRET
  delete process.env.SUPABASE_SERVICE_KEY
  process.env.NODE_ENV = 'production'
  try {
    assert.equal(u.unsubscribeToken('buyer@example.com'), '')
    assert.equal(u.verifyUnsubscribeToken('buyer@example.com', 'a'.repeat(40)), false)
  } finally {
    if (previous.secret === undefined) delete process.env.UNSUBSCRIBE_SECRET
    else process.env.UNSUBSCRIBE_SECRET = previous.secret
    if (previous.service === undefined) delete process.env.SUPABASE_SERVICE_KEY
    else process.env.SUPABASE_SERVICE_KEY = previous.service
    if (previous.env === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = previous.env
  }
})

test('marketing mail and unsubscribe route are wired together', () => {
  const sendEmail = read('app/api/admin/send-email/route.js')
  assert.match(sendEmail, /unsubscribeFooter/)
  assert.match(sendEmail, /prepareUnsubscribeLinks/)
  assert.match(sendEmail, /recordAdminAction\(admin, 'email\.send'/)
  assert.match(sendEmail, /subjectLength/)
  assert.doesNotMatch(sendEmail, /detail: \{ subject,/)

  const verify = read('app/api/verify-email/route.js')
  assert.match(verify, /prepareUnsubscribeLinks/)
  const page = read('app/unsubscribe/page.jsx')
  assert.match(page, /resolveUnsubscribeEmail/)
  assert.match(page, /<input type="hidden" name="token" value=\{token\} \/>/)
  assert.match(page, /\{legacy && <input type="hidden" name="email" value=\{email\} \/>\}/)

  const route = read('app/api/unsubscribe/route.js')
  assert.match(route, /export async function POST/)
  assert.match(route, /status: 'unsubscribed'/)
  assert.match(route, /resolveUnsubscribeEmail/)
  // 没有订阅记录的人也要落一条退订，并清掉旧订阅表
  assert.match(route, /insert\(\{ email: normalized, status: 'unsubscribed'/)
  assert.match(route, /newsletter_subscribers/)

  const emailLib = read('lib/email.js')
  assert.match(emailLib, /\.\.\.\(headers && Object\.keys\(headers\)\.length \? \{ headers \} : \{\}\)/)
})
