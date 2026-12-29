// Helpers to localize structured product specification values and care text
// using the storefront translation catalog without altering raw English data.

export function translateSpecValue(t, raw) {
  if (raw === null || raw === undefined) return ''
  const text = String(raw).trim()
  if (!text || typeof t !== 'function') return text

  const direct = t(text)
  if (direct !== text) return direct

  // e.g. "14 momme", "19 Momme", "5.5 momme"
  const mommeMatch = text.match(/^(\d+(?:\.\d+)?)\s+momme$/i)
  if (mommeMatch) {
    const localized = t('{value} momme', { value: mommeMatch[1] })
    if (localized !== '{value} momme') return localized
  }

  // e.g. "140 cm wide"
  const wideMatch = text.match(/^(\d+(?:\.\d+)?\s*cm)\s+wide$/i)
  if (wideMatch) {
    const localized = t('{width} wide', { width: wideMatch[1] })
    if (localized !== '{width} wide') return localized
  }

  // Compound lists such as fabric uses ("Dresses · Blouses · Scarves" or "Dresses, Blouses, Scarves")
  for (const separator of [' · ', ', ']) {
    if (!text.includes(separator)) continue
    const parts = text.split(separator).map(part => part.trim()).filter(Boolean)
    if (parts.length < 2) continue
    const translated = parts.map(part => t(part))
    if (translated.some((item, index) => item !== parts[index])) {
      return translated.join(separator)
    }
  }

  return text
}

export function translateMultilineText(t, raw) {
  if (typeof raw !== 'string' || !raw.trim() || typeof t !== 'function') return ''
  const trimmed = raw.trim()
  const direct = t(trimmed)
  if (direct !== trimmed) return direct

  const paragraphs = trimmed.split(/\r?\n\s*\r?\n/).map(p => p.trim()).filter(Boolean)
  if (paragraphs.length < 2) return trimmed
  const translated = paragraphs.map(p => t(p))
  return translated.some((item, index) => item !== paragraphs[index])
    ? translated.join('\n\n')
    : trimmed
}
