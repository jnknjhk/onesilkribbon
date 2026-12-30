// 后台接口共用的服务端工具（只在 route handler 里用，不要在浏览器端引用）

// 新 RPC 还没在数据库里创建时的错误码：PostgREST 找不到函数 / Postgres 未定义函数。
// 后台用它判断是“迁移还没执行”还是真正的查询错误；前者走旧逻辑回退。
export function isMissingRpc(error) {
  return error?.code === 'PGRST202' || error?.code === '42883'
}

// 表还没创建时的错误码（审计日志等可选功能）
export function isMissingRelation(error) {
  return error?.code === 'PGRST205' || error?.code === '42P01'
}

// 迁移 55 之前的库没有生成的搜索列（products.search_text /
// product_skus.colour_search / product_skus.search_text）。识别这些“列不存在”
// 错误，让接口在迁移尚未执行时退回旧列查询，而不是直接 500。
export function isMissingColumnError(error) {
  if (!error) return false
  const code = String(error.code || '')
  if (code === '42703' || code === 'PGRST204' || code === 'PGRST205') return true
  const message = `${error.message || ''} ${error.details || ''} ${error.hint || ''}`
  return /(?:search_text|colour_search)/i.test(message) &&
    /(?:does not exist|not find|unknown column|schema cache)/i.test(message)
}

// 把一条查询分页取完。Supabase（PostgREST）每次请求最多返回 1000 行（项目设置里的 Max rows），
// 超出的部分会被**静默截断**——之前仪表盘、订单列表、SKU 列表都踩在这个坑上：数据一多，
// 统计数字会悄悄算少。这里一直取到返回空页为止，不依赖服务器的上限具体是多少。
//
// makeQuery 每次调用都要返回一条新的、带稳定排序（含唯一列做兜底）的查询。
export async function fetchAll(makeQuery, { pageSize = 1000, maxPages = 500 } = {}) {
  const out = []
  let from = 0
  for (let i = 0; i < maxPages; i++) {
    const { data, error } = await makeQuery().range(from, from + pageSize - 1)
    if (error) return { data: out, error }
    if (!Array.isArray(data)) return { data: out, error: new Error('Invalid paginated response') }
    if (data.length === 0) return { data: out, error: null }
    out.push(...data)
    from += data.length
  }
  return { data: out, error: new Error('Pagination safety limit reached; result is incomplete') }
}

// 后台搜索词的“原始可读”版本：去掉会破坏 PostgREST .or() 语法的字符，
// 以及会被 PostgREST 当成通配符的 *，但保留下划线和 %（邮箱 john_doe@example.com
// 等按字面搜索）。JS 端子串匹配用这个结果。
export function sanitizeSearch(q) {
  return String(q || '')
    .replace(/[\r\n\t]/g, ' ')
    .replace(/[,()"\\*]/g, ' ')
    .trim()
    .slice(0, 100)
}

// 把搜索词拼进 PostgREST 的 ILIKE 过滤串（%term% 或 or(...)）之前，去掉会破坏
// 语法的字符，并转义 SQL LIKE 通配符（% _），让搜索词按字面匹配。下划线会被转义
// 成 \_，所以已存在的 cleanSearch() 调用方（customers/orders/emails）无需修改
// 也能继续按字面匹配 john_doe@example.com。
export function cleanSearch(q) {
  return escapeLike(sanitizeSearch(q))
}

// 用 .ilike() 做“大小写不敏感的精确匹配”时，必须转义所有通配符：
// SQL 的 % 和 _，以及 PostgREST 自己映射成 % 的 *。
// 否则 a_b@example.com / a*b@example.com 会匹配到 axb、ab 等别的邮箱。
export function escapeLike(value) {
  return String(value || '').replace(/\\/g, '\\\\').replace(/([%_*])/g, '\\$1')
}

// 列表接口统一的分页参数。默认每页 30 条，最多 100 条；页码有上限，避免构造巨大 offset。
export function pageRange(searchParams, { defaultSize = 30, maxSize = 100, maxPage = 10000 } = {}) {
  const page = Math.min(maxPage, Math.max(1, parseInt(searchParams.get('page'), 10) || 1))
  const pageSize = Math.min(maxSize, Math.max(1, parseInt(searchParams.get('pageSize'), 10) || defaultSize))
  return { page, pageSize, from: (page - 1) * pageSize, to: page * pageSize - 1 }
}

export async function readSettings(supabase, keys) {
  let q = supabase.from('settings').select('key, value')
  if (keys) q = q.in('key', keys)
  const { data, error } = await q
  if (error) throw error
  if (!Array.isArray(data)) throw new Error('Invalid settings response')
  return Object.fromEntries(data.map(r => [r.key, r.value]))
}

// 后台图片地址白名单：允许站内 /storage/、/images/ 相对路径或干净的 https:// 地址。
export function isAllowedImageUrl(value) {
  if (typeof value !== 'string' || !value || value.length > 2000 || /[\s\u0000-\u001F\u007F]/.test(value)) return false
  if (value.startsWith('/storage/') || value.startsWith('/images/')) return !value.startsWith('//') && !value.includes('\\')
  try {
    const url = new URL(value)
    return url.protocol === 'https:'
  } catch {
    return false
  }
}
