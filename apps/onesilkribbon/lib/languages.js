export const languages = { en: 'English', zh: '简体中文', de: 'Deutsch', fr: 'Français', es: 'Español', it: 'Italiano', ja: '日本語' }
export const targets = ['zh','de','fr','es','it','ja']
export function detectLanguage(saved, preferences) {
  if (Object.hasOwn(languages, saved)) return saved
  return preferences.map(value => value.toLowerCase().split('-')[0]).find(code => Object.hasOwn(languages, code)) || 'en'
}

export function translate(entries, source, values = {}) {
  const text = Object.hasOwn(entries, source) ? entries[source] : source
  return typeof text === 'string' ? text.replace(/\{(\w+)\}/g, (match, key) =>
    Object.hasOwn(values, key) ? String(values[key]) : match) : text
}

export function productTitle(entries, id, name, ignoreOverride = false) {
  const override = entries['name:' + id]
  if (!ignoreOverride && override) return override
  for (const type of ['Ultra-Fine Mulberry Silk Ribbon','Hand-Frayed Mulberry Silk Ribbon','10mm Vintage Crinkle Silk Ribbon']) {
    if (entries[type] && name?.endsWith(' ' + type)) {
      const colour = name.slice(0,-type.length-1)
      return entries[type] + ' · ' + translate(entries, colour)
    }
  }
  if (typeof name === 'string') {
    const fabricMatch = name.match(/^([^·]+?)\s*·\s*(\d+(?:\.\d+)?)\s*Momme\s*·\s*(\d+(?:\.\d+)?)\s*cm$/i)
    if (fabricMatch) {
      const [, weave, momme, width] = fabricMatch
      const trimmedWeave = weave.trim()
      const translatedWeave = Object.hasOwn(entries, 'Silk ' + trimmedWeave)
        ? entries['Silk ' + trimmedWeave]
        : translate(entries, trimmedWeave)
      const mommeUnit = entries.Momme || 'Momme'
      if (translatedWeave !== trimmedWeave || mommeUnit !== 'Momme') {
        return `${translatedWeave} · ${momme} ${mommeUnit} · ${width} cm`
      }
    }
    const spoolPrefix = 'Artisan Wooden Ribbon Spool – '
    if (name.startsWith(spoolPrefix) && entries['Artisan Wooden Ribbon Spool']) {
      return `${entries['Artisan Wooden Ribbon Spool']} – ${name.slice(spoolPrefix.length)}`
    }
  }
  // Catalog/override entries keyed by the full product name cover the other
  // collections (vintage, adornments, tools) without guessing word order.
  return translate(entries, name)
}

export function validTranslation(source, value, description = false) {
  const tokens = text => (text.match(/\{\w+\}/g) || []).sort().join()
  return typeof value === 'string' && !!value.trim() && value.length <= (description ? 12000 : 1600) &&
    !/[<>]/.test(value) && tokens(source) === tokens(value) &&
    !/[{}]/.test(value.replace(/\{\w+\}/g, ''))
}
