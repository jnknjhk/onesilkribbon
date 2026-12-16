// Client IP policy: only trust the rightmost valid x-forwarded-for hop appended
// by our Caddy reverse proxy. Client-spoofable cf-connecting-ip / x-real-ip /
// x-vercel-forwarded-for headers are ignored.
//
// Requests may carry an arbitrarily large client-supplied XFF prefix, so this
// parser never rejects on total header length and never splits the whole
// header. It scans hop boundaries from the right, caps both the candidate
// length (45 chars = max IPv6 textual length) and the number of candidates
// examined, and validates each candidate as IPv4/IPv6.

const MAX_IP_LENGTH = 45
const MAX_XFF_CANDIDATES = 32
export const UNKNOWN_CLIENT_KEY = 'unknown'

export function isValidIpv4(value) {
  const octets = value.split('.')
  if (octets.length !== 4) return false
  return octets.every(octet => /^(?:0|[1-9]\d{0,2})$/.test(octet) && Number(octet) <= 255)
}

export function isValidIpv6(value) {
  if (!/^[0-9a-fA-F:]{2,45}$/.test(value) || value.includes(':::')) return false
  const parts = value.split('::')
  if (parts.length > 2) return false
  const head = parts[0] ? parts[0].split(':') : []
  const tail = parts.length === 2 && parts[1] ? parts[1].split(':') : []
  if (parts.length === 1 && head.length !== 8) return false
  if (parts.length === 2 && head.length + tail.length >= 8) return false
  return [...head, ...tail].every(group => /^[0-9a-fA-F]{1,4}$/.test(group))
}

export function isValidIp(value) {
  if (typeof value !== 'string' || !value || value.length > MAX_IP_LENGTH) return false
  if (value.toLowerCase().startsWith('::ffff:') && isValidIpv4(value.slice(7))) return true
  return isValidIpv4(value) || isValidIpv6(value)
}

export function trustedClientIp(req) {
  const headers = req?.headers
  if (!headers || typeof headers.get !== 'function') return null
  let forwarded
  try {
    forwarded = headers.get('x-forwarded-for')
  } catch {
    return null
  }
  if (typeof forwarded !== 'string' || !forwarded) return null

  let end = forwarded.length
  for (let examined = 0; examined < MAX_XFF_CANDIDATES && end > 0; examined++) {
    const comma = forwarded.lastIndexOf(',', end - 1)
    const start = comma + 1
    let from = start
    let to = end
    while (from < to && forwarded.charCodeAt(from) <= 32) from++
    while (to > from && forwarded.charCodeAt(to - 1) <= 32) to--
    if (to > from && to - from <= MAX_IP_LENGTH) {
      const candidate = forwarded.slice(from, to)
      if (isValidIp(candidate)) return candidate
    }
    if (comma < 0) break
    end = comma
  }
  return null
}

// Missing or malformed proxy headers use a fixed shared bucket: fail closed
// instead of minting a fresh per-request key that would bypass every limit.
export function clientIpKey(req) {
  return trustedClientIp(req) || UNKNOWN_CLIENT_KEY
}
