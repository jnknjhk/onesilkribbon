'use client'

import { useListRequest } from './use-list-request'
import { uploadMedia } from './upload-media'

export function useMedia(page, search, open = true) {
  const params = new URLSearchParams({ page: String(page) })
  if (search) params.set('search', search)
  return useListRequest(open ? '/api/admin/media?' + params : null)
}

export async function uploadImages(files, namespace, onError) {
  const done = []
  for (const file of files) {
    try {
      const media = await uploadMedia(file, namespace)
      if (media) done.push(media)
    } catch (err) { onError(file.name + ' · ' + err.message) }
  }
  return done
}
