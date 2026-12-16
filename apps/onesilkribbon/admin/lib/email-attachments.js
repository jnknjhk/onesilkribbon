export const MAX_EMAIL_ATTACHMENTS = 5
export const MAX_EMAIL_ATTACHMENT_MB = 28
export const MAX_EMAIL_ATTACHMENT_BYTES = MAX_EMAIL_ATTACHMENT_MB * 1024 * 1024
export const EMAIL_ATTACHMENT_BUCKET = 'admin-email-attachments'
export const EMAIL_ATTACHMENT_ACCEPT = '.pdf,.jpg,.jpeg,.png,.gif,.webp,.docx,.xlsx,.txt,.csv'

const extensions = new Set(EMAIL_ATTACHMENT_ACCEPT.split(','))
const textExtensions = new Set(['.txt', '.csv'])

export function validateEmailAttachments(files) {
  if (!files.every(file => file instanceof File)) return '附件必须是文件'
  return validateEmailAttachmentDetails(files)
}

export function validateEmailAttachmentDetails(files) {
  if (!Array.isArray(files) || files.length > MAX_EMAIL_ATTACHMENTS) return '每封邮件最多添加 5 个附件'

  let total = 0
  for (const file of files) {
    if (!file || typeof file.name !== 'string' || !Number.isSafeInteger(file.size) || file.size < 0) return '附件信息无效'
    const { name, size } = file
    if (name.length > 180 || /[\u0000-\u001f\u007f/\\\u202a-\u202e\u2066-\u2069]/u.test(name)) {
      return '附件文件名过长或包含不支持的字符'
    }
    const dot = name.lastIndexOf('.')
    if (dot <= 0 || !extensions.has(name.slice(dot).toLowerCase())) return `不支持此附件格式：${name}`
    if (size === 0) return `附件为空：${name}`
    total += size
  }
  if (total > MAX_EMAIL_ATTACHMENT_BYTES) return `附件合计不能超过 ${MAX_EMAIL_ATTACHMENT_MB} MB`
  return ''
}

function toBuffer(content) {
  if (Buffer.isBuffer(content)) return content
  if (content instanceof Uint8Array) return Buffer.from(content.buffer, content.byteOffset, content.byteLength)
  if (content instanceof ArrayBuffer) return Buffer.from(content)
  return null
}

function startsWith(buffer, signature, offset = 0) {
  if (buffer.length < offset + signature.length) return false
  return signature.every((byte, index) => buffer[offset + index] === byte)
}

function isOoxml(buffer) {
  return startsWith(buffer, [0x50, 0x4b, 0x03, 0x04]) && buffer.includes(Buffer.from('[Content_Types].xml'))
}

const signatures = {
  '.pdf': buffer => startsWith(buffer, [0x25, 0x50, 0x44, 0x46, 0x2d]), // %PDF-
  '.jpg': buffer => startsWith(buffer, [0xff, 0xd8, 0xff]),
  '.jpeg': buffer => startsWith(buffer, [0xff, 0xd8, 0xff]),
  '.png': buffer => startsWith(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  '.gif': buffer => startsWith(buffer, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) || startsWith(buffer, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61]),
  '.webp': buffer => startsWith(buffer, [0x52, 0x49, 0x46, 0x46]) && startsWith(buffer, [0x57, 0x45, 0x42, 0x50], 8),
  '.docx': isOoxml,
  '.xlsx': isOoxml,
}

function isUnsafeText(buffer) {
  if (startsWith(buffer, [0x4d, 0x5a]) || startsWith(buffer, [0x7f, 0x45, 0x4c, 0x46]) || startsWith(buffer, [0xd0, 0xcf, 0x11, 0xe0])) return true
  const text = buffer.toString('utf8')
  return /<\s*(?:script|html|svg|iframe|object|embed)\b|<!doctype\s+html|<\?xml/i.test(text)
}

// 服务端读取实际字节后调用：校验文件签名/魔数，防止把可执行文件或 HTML 改名成 .pdf/.txt 发出去。
export function validateEmailAttachmentContents(files) {
  if (!Array.isArray(files)) return '附件信息无效'
  for (const file of files) {
    const name = typeof file?.name === 'string' ? file.name : ''
    const buffer = toBuffer(file?.content)
    if (!buffer || !buffer.length) return `附件内容无效：${name}`
    const dot = name.lastIndexOf('.')
    const extension = dot > 0 ? name.slice(dot).toLowerCase() : ''
    if (!extensions.has(extension)) return `不支持此附件格式：${name}`
    if (textExtensions.has(extension)) {
      if (isUnsafeText(buffer)) return `附件内容不安全：${name}`
      continue
    }
    const check = signatures[extension]
    if (!check || !check(buffer)) return `附件内容与格式不符：${name}`
  }
  return ''
}
