'use client'
// 列表页的页签 / 搜索 / 页码放在网址里：刷新不丢、能收藏、能把链接发给别人，
// 浏览器"返回"也能回到刚才那一页。
import { useCallback, useEffect, useState } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'

export function useUrlState(defaults = {}) {
  const params = useSearchParams()
  const pathname = usePathname()

  const get = useCallback(key => params.get(key) ?? defaults[key] ?? '', [params, defaults])

  const set = useCallback((patch, { replace = true } = {}) => {
    const url = new URL(window.location.href)
    if (url.pathname !== pathname) return
    const next = url.searchParams
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined || v === null || v === '' || String(v) === String(defaults[k] ?? '')) next.delete(k)
      else next.set(k, String(v))
    }
    // 这些参数只由客户端组件读取。Next 会同步 useSearchParams，避免重新请求页面和鉴权。
    const target = `${url.pathname}${url.search}${url.hash}`
    if (target === `${window.location.pathname}${window.location.search}${window.location.hash}`) return
    if (replace) window.history.replaceState(null, '', target)
    else window.history.pushState(null, '', target)
  }, [pathname, defaults])

  return [get, set]
}

// 搜索框输入停顿后才更新网址，返回或切换列表时则从网址同步输入框。
export function useDebouncedQuery(q, set) {
  const [search, setSearch] = useState(q)
  useEffect(() => { setSearch(q) }, [q])
  useEffect(() => {
    if (search === q) return
    const timer = setTimeout(() => set({ q: search, page: 1 }), 300)
    return () => clearTimeout(timer)
  }, [search]) // eslint-disable-line react-hooks/exhaustive-deps
  return [search, setSearch]
}
