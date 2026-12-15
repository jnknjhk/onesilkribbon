const STOCK_STATUSES = new Set(['active', 'inactive', 'low', 'out', 'warning'])
const SORTS = new Set(['old', 'name', 'position'])

function queryString(keys, params) {
  const target = new URLSearchParams()
  for (const key of keys) {
    if (typeof params[key] === 'string' && params[key]) target.set(key, params[key])
  }
  const query = target.toString()
  return query ? '?' + query : ''
}

export function productsRedirect(params) {
  if (!params) return null
  if (params.view === 'cost') return '/admin/profit' + queryString(['q', 'collection'], params)
  const legacyStock = params.view === 'stock' || typeof params.stockSort === 'string' || typeof params.filter === 'string'
  if (!legacyStock) return null
  const target = new URLSearchParams()
  for (const key of ['q', 'collection', 'fabricType', 'productId']) {
    if (typeof params[key] === 'string' && params[key]) target.set(key, params[key])
  }
  let status = typeof params.status === 'string' ? params.status : ''
  if (!status && params.filter === 'low') status = 'warning'
  if (!status && params.filter === 'out') status = 'out'
  if (STOCK_STATUSES.has(status)) target.set('status', status)
  if (SORTS.has(params.sort)) target.set('sort', params.sort)
  const query = target.toString()
  return '/admin/products' + (query ? '?' + query : '')
}
