'use client'
// 侧边栏和订单页共用的订单计数。只请求一次 countsOnly，避免每个页面各算一遍。
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { api } from '../lib/api'

const AdminCountsCtx = createContext({ counts: null, refresh: () => {} })
const CACHE_TTL = 30_000
const REFRESH_INTERVAL = 60_000
let cachedCounts = null
let cachedAt = 0

export function AdminCountsProvider({ children }) {
  const [counts, setCounts] = useState(cachedCounts)
  const controllerRef = useRef(null)

  const load = useCallback(async (force = false) => {
    if (!force && cachedCounts && Date.now() - cachedAt < CACHE_TTL) {
      setCounts(cachedCounts)
      return
    }
    // 强制刷新（订单变更后）必须重新请求，不能命中 30 秒旧缓存
    if (force) cachedAt = 0

    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    try {
      const data = await api('/api/admin/orders?countsOnly=1', { signal: controller.signal })
      if (!controller.signal.aborted) {
        cachedCounts = data.counts || {}
        cachedAt = Date.now()
        setCounts(cachedCounts)
      }
    } catch (err) {
      // 计数失败时保留上一次的数字，不把侧边栏角标清零
      if (!controller.signal.aborted && err.name !== 'AbortError') console.error('读取订单计数失败', err)
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null
    }
  }, [])

  useEffect(() => {
    load()
    const onVisibilityChange = () => { if (!document.hidden) load(true) }
    const timer = setInterval(() => { if (!document.hidden) load(true) }, REFRESH_INTERVAL)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      controllerRef.current?.abort()
      controllerRef.current = null
    }
  }, [load])

  const refresh = useCallback(() => load(true), [load])

  return <AdminCountsCtx.Provider value={{ counts, refresh }}>{children}</AdminCountsCtx.Provider>
}

export function useAdminCounts() {
  return useContext(AdminCountsCtx)
}

export function clearAdminCountsCache() {
  cachedCounts = null
  cachedAt = 0
}
