import { targets } from './languages.js'

export const REQUEST_LANG_HEADER = 'x-osr-lang'

// Localized storefront URLs start with an exact supported locale segment
// (/zh, /de/collections/fine-silk-ribbons, ...). Everything else is English.
export function localeFromPathname(pathname) {
  const segment = String(pathname || '').split('/')[1] || ''
  return targets.includes(segment) ? segment : ''
}
