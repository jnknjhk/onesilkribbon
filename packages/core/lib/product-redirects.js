// 后台事务保存旧 slug 到商品 id 的映射，前台用它解析旧商品网址。
const KEY = 'product_slug_redirects'
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

async function readMap(supabase) {
  const { data, error } = await supabase.from('settings').select('value').eq('key', KEY).maybeSingle()
  if (error) throw new Error('Unable to load product redirects. Please try again.')
  try {
    const map = JSON.parse(data?.value || '{}')
    if (!map || typeof map !== 'object' || Array.isArray(map)) {
      console.error('[product-redirects] redirect map is not an object')
      return {}
    }
    return map
  } catch (parseError) {
    console.error('[product-redirects] invalid redirect map', parseError)
    return {}
  }
}

// 返回 { id, slug, collection }，找不到或商品已下架时返回 null
export async function findRenamedProduct(supabase, slug) {
  const map = await readMap(supabase)
  const id = typeof slug === 'string' && Object.hasOwn(map, slug) ? map[slug] : null
  if (typeof id !== 'string' || !UUID.test(id)) return null
  const { data, error } = await supabase.from('products').select('id, slug, collection, is_active').eq('id', id).maybeSingle()
  if (error) throw new Error('Unable to resolve renamed product. Please try again.')
  return data && data.is_active !== false && data.slug !== slug ? data : null
}
