'use client'
// 商品图片保留上传文件，其他图片按需压缩，再通过 api() 提交 FormData。
// 这样登录过期会走统一的 401 跳转，错误信息也和其它后台接口一致。
import { api } from './api'
import { compressImage, friendlyUploadError, MAX_UPLOAD_BYTES } from './compress-image'

export async function uploadMedia(file, namespace = 'general') {
  const preserveOriginal = namespace === 'product'
  const uploadFile = preserveOriginal ? file : await compressImage(file)
  if (uploadFile.size > MAX_UPLOAD_BYTES) {
    throw new Error(preserveOriginal ? '商品图片不能超过 4 MiB，请选择较小的文件后重试' : '图片太大，请压缩后重试')
  }

  const form = new FormData()
  form.append('file', uploadFile)
  form.append('namespace', namespace)

  try {
    const data = await api('/api/admin/media', { method: 'POST', body: form })
    return data.media
  } catch (err) {
    throw new Error(friendlyUploadError(err))
  }
}
