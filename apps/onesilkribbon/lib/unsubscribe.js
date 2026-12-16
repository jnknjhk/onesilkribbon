import crypto from 'node:crypto'
import { supabaseAdmin } from '@osr/core/lib/supabase'

const OPAQUE_TOKEN_PATTERN = /^[a-f0-9]{64}$/

// 旧退订链接用 HMAC 签名，保留 verify 逻辑兼容已发出的邮件。
// 密钥优先用 UNSUBSCRIBE_SECRET，未配置时回退到服务端密钥；两者都只在服务端可见。
function secret() {
  return process.env.UNSUBSCRIBE_SECRET || process.env.SUPABASE_SERVICE_KEY ||
    (process.env.NODE_ENV === 'production' ? '' : 'onesilkribbon-dev-unsubscribe')
}

export function normalizeEmail(email) {
  return typeof email === 'string' ? email.trim().toLowerCase() : ''
}

export function unsubscribeToken(email) {
  const key = secret()
  // 生产环境两个密钥都没配时宁可不发链接，也不要用公开常量签发可伪造的 token。
  if (!key) return ''
  return crypto.createHmac('sha256', key).update(normalizeEmail(email)).digest('hex').slice(0, 40)
}

export function verifyUnsubscribeToken(email, token) {
  // 先校验格式：非十六进制/多字节字符会让 timingSafeEqual 因字节长度不同而抛错。
  if (typeof token !== 'string' || !/^[a-f0-9]{40}$/i.test(token)) return false
  const expected = unsubscribeToken(email)
  if (!/^[a-f0-9]{40}$/.test(expected)) return false
  return crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(token.toLowerCase(), 'hex'))
}

export function isValidUnsubscribeToken(token) {
  return typeof token === 'string' && OPAQUE_TOKEN_PATTERN.test(token)
}

// 新链接只携带 256-bit 随机不透明 token，URL 中不再出现邮箱等 PII。
// 数据库 unsubscribe_tokens 表保存 token -> 规范化邮箱的映射。
export async function createUnsubscribeToken(email) {
  const normalized = normalizeEmail(email)
  if (!normalized) throw new Error('Invalid unsubscribe email')
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = crypto.randomBytes(32).toString('hex')
    const { error } = await supabaseAdmin.from('unsubscribe_tokens').insert({ token, email: normalized })
    if (!error) return token
    if (error.code !== '23505') throw new Error('Unsubscribe token creation unavailable')
  }
  throw new Error('Unsubscribe token creation unavailable')
}

export async function lookupUnsubscribeToken(token) {
  if (!isValidUnsubscribeToken(token)) return ''
  const { data, error } = await supabaseAdmin.from('unsubscribe_tokens')
    .select('email').eq('token', token).maybeSingle()
  if (error) throw new Error('Unsubscribe lookup unavailable')
  return data?.email ? normalizeEmail(data.email) : ''
}

// 兼容旧邮件中的 email + 40 位 HMAC token；新链接只按不透明 token 查库。
// 查询失败向上抛出，由调用方返回 503/失败页而不是误报“链接无效”。
export async function resolveUnsubscribeEmail(token, legacyEmail) {
  const value = typeof token === 'string' ? token : ''
  if (isValidUnsubscribeToken(value)) return lookupUnsubscribeToken(value)
  const email = normalizeEmail(legacyEmail)
  if (!email || !verifyUnsubscribeToken(email, value)) return ''
  return email
}

function siteBase(siteUrl) {
  return (siteUrl || process.env.NEXT_PUBLIC_SITE_URL || 'https://onesilkribbon.com').replace(/\/+$/, '')
}

export async function prepareUnsubscribeLinks(email, siteUrl) {
  const normalized = normalizeEmail(email)
  const token = await createUnsubscribeToken(normalized)
  const base = siteBase(siteUrl)
  const pageUrl = `${base}/unsubscribe?token=${token}`
  const apiUrl = `${base}/api/unsubscribe?token=${token}`
  return {
    token,
    pageUrl,
    apiUrl,
    headers: {
      'List-Unsubscribe': `<${apiUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  }
}

// 以下异步包装保留旧导出名，方便单测/其他调用方；同一封邮件请优先使用
// prepareUnsubscribeLinks 复用同一个 token，避免重复写库。
export async function unsubscribePageUrl(email, siteUrl) {
  return (await prepareUnsubscribeLinks(email, siteUrl)).pageUrl
}

export async function unsubscribeApiUrl(email, siteUrl) {
  return (await prepareUnsubscribeLinks(email, siteUrl)).apiUrl
}

export async function unsubscribeHeaders(email, siteUrl) {
  return (await prepareUnsubscribeLinks(email, siteUrl)).headers
}
