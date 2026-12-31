import { formatMajorCurrency, formatMinorCurrency } from '../../lib/markets.js'

// 后台通用的金额 / 日期格式化
export function money(n) {
  const v = Number(n)
  return `£${(Number.isFinite(v) ? v : 0).toFixed(2)}`
}

export function orderCurrency(order) {
  const code = String(order?.settlement_currency || 'GBP').trim().toUpperCase()
  return code || 'GBP'
}

export function hasForeignSettlement(order) {
  return orderCurrency(order) !== 'GBP'
    && order?.settlement_total != null
    && Number.isFinite(Number(order.settlement_total))
}

export function orderProvider(order) {
  return order?.payment_method === 'paypal' || order?.provider === 'paypal' ? 'paypal' : 'stripe'
}

export function currencyMoney(amount, currency = 'GBP', provider = 'stripe') {
  const code = String(currency || 'GBP').trim().toUpperCase() || 'GBP'
  if (code === 'GBP') return money(amount)
  return formatMajorCurrency(amount, code, 'en-GB', provider)
}

export function minorCurrencyMoney(minor, currency = 'GBP', provider = 'stripe') {
  const code = String(currency || 'GBP').trim().toUpperCase() || 'GBP'
  return formatMinorCurrency(minor, code, 'en-GB', provider)
}

export function orderSettledMoney(order, field = 'total') {
  if (!order) return money(0)
  const settlementKey = `settlement_${field}`
  const gbpKey = `${field}_gbp`
  if (hasForeignSettlement(order) && order[settlementKey] != null && Number.isFinite(Number(order[settlementKey]))) {
    return currencyMoney(order[settlementKey], orderCurrency(order), orderProvider(order))
  }
  return money(order[gbpKey])
}

export function orderDualMoney(order, field = 'total') {
  if (!order) return money(0)
  const gbp = money(order[`${field}_gbp`])
  if (!hasForeignSettlement(order)) return gbp
  const settlementKey = `settlement_${field}`
  if (order[settlementKey] == null || !Number.isFinite(Number(order[settlementKey]))) return gbp
  return `${currencyMoney(order[settlementKey], orderCurrency(order), orderProvider(order))} (${gbp})`
}

export function fxRateLabel(order) {
  if (!hasForeignSettlement(order)) return ''
  const rate = Number(order?.fx_rate_snapshot)
  if (!Number.isFinite(rate) || rate <= 0) return ''
  const formatted = rate.toFixed(4).replace(/0+$/, '').replace(/\.$/, '')
  return `1 GBP = ${formatted} ${orderCurrency(order)}`
}

export function date(s) {
  if (!s) return '—'
  const d = new Date(s)
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('zh-CN')
}

export function dateTime(s) {
  if (!s) return '—'
  const d = new Date(s)
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

// "今天 / 昨天 / 3 天前"——列表里看"这单等了多久"比看具体日期快
export function ago(s) {
  if (!s) return '—'
  const days = Math.floor((Date.now() - new Date(s).getTime()) / 86400000)
  if (days <= 0) return '今天'
  if (days === 1) return '昨天'
  if (days < 30) return `${days} 天前`
  return date(s)
}

export function daysSince(s) {
  if (!s) return 0
  return Math.floor((Date.now() - new Date(s).getTime()) / 86400000)
}

export function slugify(t) {
  return String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')
}

// 转义 CSV 字段并防公式注入（= + - @，含前导空白/控制符），供订单、商品和订阅者导出共用。
export function csvField(value) {
  let str = value == null ? '' : String(value)
  str = str.replace(/[\u0000-\u001f\u007f]/g, ' ')
  if (/^\s*[=+\-@]/.test(str)) str = "'" + str
  return /[",\r\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str
}
