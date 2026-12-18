import { cache } from 'react'
import { notFound } from 'next/navigation'
import { targets, translate } from './languages.js'
import { dictionary, publicEntries } from './translations-server.js'
import { chromeEntries } from './chrome-translations.js'
import { alternateLinks, languageTag, localPath, indexedPaths } from './locale-paths.js'
import { pageMetadata } from './page-metadata.js'
import { catalog } from './translation-catalog.js'

function fallbackWords(lang) {
  const index = targets.indexOf(lang)
  if (index < 0) return {}
  return Object.fromEntries(catalog.map(([, source, ...values]) => [source, values[index]]))
}

// One cached dictionary + publicEntries computation per request so the root
// layout chrome and localizedPage share the same database work.
const localizedDictionary = cache(async lang => {
  const { entries } = await dictionary(lang)
  // Localized pages render cards only. Keep full product descriptions out of the payload.
  const words = await publicEntries(Object.fromEntries(Object.entries(entries).filter(([key]) => !key.startsWith('description:'))))
  return { entries, words, chrome: chromeEntries(entries) }
})

export const localizedPage = cache(async (lang, path) => {
  if (!targets.includes(lang) || !indexedPaths.includes(path)) notFound()
  let words
  try {
    ({ words } = await localizedDictionary(lang))
  } catch (error) {
    console.error('Unable to load localized page translations', { lang, error: error?.name || 'Error' })
    words = fallbackWords(lang)
  }
  return { words, t:source => translate(words,source), path:localPath(path,lang), tag:languageTag(lang) }
})

export const localizedChromeEntries = cache(async lang => {
  if (!targets.includes(lang)) return {}
  try {
    const { chrome } = await localizedDictionary(lang)
    return chrome && typeof chrome === 'object' ? chrome : {}
  } catch (error) {
    console.error('Unable to load localized chrome translations', error)
    return {}
  }
})

const OG_LOCALE_BY_LANG = { en: 'en_GB', zh: 'zh_CN', de: 'de_DE', fr: 'fr_FR', es: 'es_ES', it: 'it_IT', ja: 'ja_JP' }

export async function localizedMetadata(lang,path,title,description,image) {
  const page = await localizedPage(lang,path)
  const meta = pageMetadata({ title:page.t(title),description:page.t(description),path:page.path,
    image:image ? {url:image,alt:page.t(title)} : undefined })
  meta.alternates = alternateLinks(path,lang)
  const locale = OG_LOCALE_BY_LANG[lang]
  meta.openGraph.locale = locale
  if (locale && indexedPaths.includes(path)) {
    meta.openGraph.alternateLocale = Object.values(OG_LOCALE_BY_LANG).filter(code => code !== locale)
  }
  return meta
}
