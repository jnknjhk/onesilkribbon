'use client'
// 列表页统一的请求状态：加载中、错误、取消旧请求、手动刷新。
// url 变化会重新请求；reload() 用于保存/删除后重新取当前页。
import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from './api'

export function useListRequest(url, { keepDataOnReload = false, keepPreviousData = false } = {}) {
  const [result, setResult] = useState(null)
  const [reloadKey, setReloadKey] = useState(0)
  const resource = useMemo(() => ({ url }), [url])
  const request = useMemo(() => ({ resource, reloadKey }), [resource, reloadKey])
  const current = result?.request === request ? result : null
  const retained = keepPreviousData || (keepDataOnReload && result?.request.resource === resource) ? result?.data : null

  useEffect(() => {
    if (!resource.url) return
    const controller = new AbortController()
    api(resource.url, { signal: controller.signal })
      .then(data => {
        if (!controller.signal.aborted) setResult({ request, data, error: '' })
      })
      .catch(err => {
        if (!controller.signal.aborted) setResult(previous => ({
          request,
          data: keepDataOnReload && previous?.request.resource === resource ? previous.data : null,
          error: err.message,
        }))
      })
    return () => controller.abort()
  }, [request, resource, keepDataOnReload])

  // 只更新发起操作时的列表，避免库存保存返回时误改已切换的商品列表。
  const setData = useCallback(update => setResult(previous => {
    if (previous?.request !== request) return previous
    return { ...previous, data: typeof update === 'function' ? update(previous.data) : update }
  }), [request])
  const reload = useCallback(() => setReloadKey(key => key + 1), [])
  return { data: current?.data ?? retained, setData, loading: Boolean(url && !current), error: current?.error ?? '', reload }
}
