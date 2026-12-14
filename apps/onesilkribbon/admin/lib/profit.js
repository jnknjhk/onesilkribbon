import { calculateTotals, gbpToPence, lineSubtotalPence } from '../../lib/pricing.js'

export const initialProfit = {
  rate: '', packaging: '', fee: '', fixed: '', target: '',
  delivery: '80', usLow: '120', usHigh: '150', costs: {},
}

export function validCost(value) {
  return typeof value === 'string' && /^\d{1,7}(?:\.\d{1,2})?$/.test(value)
}

// 只补齐当前筛选范围中已保存、启用且没有成本的规格。
export function bulkCostTargets(rows, costs) {
  const targets = rows.filter(row => row.id && row.is_active !== false && costs[row.id] == null)
  const units = new Set(targets.map(row => row.products.collection === 'silk-fabric' ? '米' : '件'))
  return { targets, mixedUnits: units.size > 1 }
}

export function profitError(model) {
  if (!model || typeof model !== 'object' || Object.keys(model).some(k => !Object.hasOwn(initialProfit, k))) return '无效的试算设置'
  const { costs, rate, packaging, fee, fixed, target, delivery, usLow, usHigh } = model
  if (!costs || typeof costs !== 'object' || Array.isArray(costs) ||
    Object.entries(costs).some(([id, v]) => !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id) || !validCost(v))) return '规格成本需为非负数，最多两位小数'
  if (rate !== '' && !(typeof rate === 'string' && /^\d{1,3}(?:\.\d{1,6})?$/.test(rate) && Number(rate) > 0)) return '汇率应大于 0，最多六位小数'
  if ([fee, target].some(v => v !== '' && (!validCost(v) || Number(v) > 100))) return '百分比应在 0 到 100 之间'
  if (![delivery, usLow, usHigh].every(validCost) || [packaging, fixed].some(v => v !== '' && !validCost(v))) return '费用需为非负数，最多两位小数'
  if (Number(usLow) > Number(usHigh)) return '美国物流下限不能高于上限'
  return ''
}

// 按一笔同规格、无折扣的订单试算。英镑先按结账规则算运费，再转换为人民币分。
export function estimateProfit(sku, model, shipping, usa, quantity) {
  const cost = model.costs[sku.id]
  const fabric = sku.products?.collection === 'silk-fabric'
  if (!validCost(cost) || !model.rate || !Number.isInteger(quantity * (fabric ? 10 : 1)) || quantity <= 0 || quantity > 999) return null
  const goods = lineSubtotalPence({ price: sku.price_gbp, qty: quantity })
  const goodsCny = Math.round(goods * Number(model.rate))
  if (!goodsCny) return null
  const purchase = lineSubtotalPence({ price: cost, qty: quantity })
  const gross = 100 * (goodsCny - purchase) / goodsCny
  if ([model.packaging, model.fee, model.fixed].includes('')) return { gross }
  const totals = calculateTotals((goods / 100).toFixed(2), shipping)
  return { gross, shipping: Number(totals.shipping), ...orderRange(totals.total, purchase, model, usa) }
}

function orderRange(total, purchase, model, usa, actual) {
  const revenue = Math.round(gbpToPence(total) * Number(model.rate))
  if (revenue <= 0) return null
  const fees = actual?.actual_fee != null ? Math.round(actual.actual_fee * 100) :
    Math.round(model.fixed * 100) + Math.round(revenue * model.fee / 100)
  const base = revenue - purchase - Math.round(model.packaging * 100) - fees
  const low = base - Math.round((actual?.actual_shipping ?? (usa ? model.usHigh : model.delivery)) * 100)
  const high = base - Math.round((actual?.actual_shipping ?? (usa ? model.usLow : model.delivery)) * 100)
  return { low: low / 100, high: high / 100,
    minMargin: low * 100 / revenue, maxMargin: high * 100 / revenue }
}

// 已成交订单直接用折后含运费的订单总额，不重新套用当前免邮规则。
export function estimateOrder(order, items, model, actual) {
  if (!['paid', 'shipped', 'delivered'].includes(order.status) || !(Number(order.total_gbp) > 0)) return { error: '此订单无法试算' }
  const country = order.shipping_country?.trim()
  if (!country || !items.length) return { error: '缺少配送地区或商品明细' }
  const missing = items.filter(item => !validCost(model.costs[item.sku_id]))
  if (missing.length) return { error: '还有 ' + missing.length + ' 项商品缺少成本，请先补齐' }
  if (!model.rate || model.packaging === '' || (actual?.actual_fee == null && [model.fee, model.fixed].includes(''))) return { error: '请先补齐汇率、包装和支付费用' }
  if (items.some(item => !(Number(item.quantity) > 0))) return { error: '商品数量无效' }
  const purchase = items.reduce((sum, item) => sum + lineSubtotalPence({ price: model.costs[item.sku_id], qty: item.quantity }), 0)
  const usa = /^(US|USA|United States( of America)?|美国)$/i.test(country)
  const result = orderRange(order.total_gbp, purchase, model, usa, actual)
  return result ? { ...result, usa, purchase: purchase / 100 } : { error: '订单金额过小' }
}

export function matchesProfitSearch(label, query, sku) {
  const text = label.toLowerCase()
  const measure = query.match(/^(\d+(?:\.\d+)?)\s*(mm|cm|m)$/)
  if (!measure) return text.includes(query)
  const [, amount, unit] = measure
  const attrs = Object.values(sku?.attributes || {}).join(' ').toLowerCase()
  if (!attrs.trim() && unit === 'mm' && sku?.width_mm > 0) return Number(sku.width_mm) === Number(amount)
  if (!attrs.trim() && unit === 'm' && sku?.length_m > 0) return Number(sku.length_m) === Number(amount)
  const source = [...attrs.matchAll(/(\d+(?:\.\d+)?)\s*(mm|cm|m)\b/g)].some(m => m[2] === unit) ? attrs : text
  return [...source.matchAll(/(\d+(?:\.\d+)?)\s*(mm|cm|m)\b/g)]
    .some(([, n, unit]) => Number(n) === Number(measure[1]) && unit === measure[2])
}

export function orderCostReport(order, items, current, captured) {
  if (!captured) return { ...estimateOrder(order, items, current), basis: '无付款快照 · 按当前参数估算' }
  const snap = captured.snapshot
  const costs = Object.fromEntries(snap.items.map(i => [i.sku_id, i.cost]))
  const model = { ...initialProfit, ...snap.model, costs }
  const report = estimateOrder({ ...order, ...snap }, snap.items, model, captured)
  if (report.error) return { ...estimateOrder(order, items, current, captured), basis: '付款时资料不全 · 按当前参数估算' }
  return { ...report, basis: '按付款时快照计算' }
}
