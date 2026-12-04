// 后台事务保存旧 slug 到商品 id 的映射，前台用它解析旧商品网址。
const KEY = 'product_slug_redirects'

async function readMap(supabase) {
  const { data } = await supabase.from('settings').select('value').eq('key', KEY).maybeSingle()
  try {
    const map = JSON.parse(data?.value || '{}')
    return map && typeof map === 'object' ? map : {}
  } catch {
    return {}
  }
}

// 返回 { id, slug, collection }，找不到或商品已下架时返回 null
export async function findRenamedProduct(supabase, slug) {
  const map = await readMap(supabase)
  const id = map[slug]
  if (!id) return null
  const { data } = await supabase.from('products').select('id, slug, collection, is_active').eq('id', id).maybeSingle()
  return data && data.is_active !== false && data.slug !== slug ? data : null
}
