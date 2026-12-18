'use client'

import { useListRequest } from './use-list-request'
import { uploadMedia } from './upload-media'

export const MEDIA_NAMESPACES = [
  { value: '', label: '全部' },
  { value: 'site', label: '网站' },
  { value: 'product', label: '商品' },
  { value: 'journal', label: '文章' },
  { value: 'general', label: '通用' },
]

export const MEDIA_NAMESPACE_LABELS = {
  site: '网站',
  product: '商品',
  journal: '文章',
  general: '通用',
}

export function formatFileSize(bytes) {
  const n = Number(bytes)
  if (!Number.isFinite(n) || n <= 0) return ''
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

export function useMedia(page, search, open = true, options = {}) {
  const { namespace = '', usage = '', includeUsage = false } = options || {}
  const params = new URLSearchParams({ page: String(page) })
  if (search) params.set('search', search)
  if (namespace) params.set('namespace', namespace)
  if (usage) params.set('usage', usage)
  if (includeUsage) params.set('includeUsage', '1')
  return useListRequest(open ? '/api/admin/media?' + params : null)
}

export async function uploadImages(files, namespace, onError, onProgress) {
  const list = Array.from(files || [])
  const done = []
  for (let i = 0; i < list.length; i++) {
    const file = list[i]
    onProgress?.({ current: i + 1, total: list.length, filename: file.name })
    try {
      const media = await uploadMedia(file, namespace)
      if (media) done.push(media)
    } catch (err) { onError(file.name + ' · ' + err.message) }
  }
  onProgress?.(null)
  return done
}
