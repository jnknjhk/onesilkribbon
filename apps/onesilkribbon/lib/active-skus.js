// Read active sellable SKU rows in bounded product-id batches with an ID
// cursor so large catalogues are never truncated by the PostgREST row cap.
export async function readActiveSkuRows(db, productIds, errorMessage = 'Unable to load product SKUs.', { includeImages = false } = {}) {
  const byProduct = new Map()
  const batchSize = 200
  const pageSize = 500
  const columns = includeImages ? 'id, product_id, price_gbp, is_active, images' : 'id, product_id, price_gbp, is_active'
  for (let start = 0; start < productIds.length; start += batchSize) {
    const batch = productIds.slice(start, start + batchSize)
    let cursor
    for (;;) {
      let query = db.from('product_skus')
        .select(columns)
        .in('product_id', batch).eq('is_active', true)
        .order('id').limit(pageSize)
      if (cursor) query = query.gt('id', cursor)
      const { data, error } = await query
      if (error) throw new Error(errorMessage)
      const rows = data || []
      for (const sku of rows) {
        if (!sku?.product_id) continue
        if (!byProduct.has(sku.product_id)) byProduct.set(sku.product_id, [])
        byProduct.get(sku.product_id).push(sku)
      }
      if (rows.length < pageSize) break
      cursor = rows.at(-1).id
    }
  }
  return byProduct
}
