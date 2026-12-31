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

const SHARED_GROUPS = ['导航与账户', '语言与地区']

const ROUTE_GROUP_RULES = {
  about: {
    groups: new Set([...SHARED_GROUPS, '关于工作室']),
    extraKeys: new Set(['Silk Ribbons', 'Silk Fabric by the Metre', 'Handcrafted Adornments', 'Studio Tools', 'Silk care guide']),
    includeProductNames: false,
  },
  faq: {
    groups: new Set([...SHARED_GROUPS, '常见问题']),
    extraKeys: new Set(),
    includeProductNames: false,
  },
  collectionsIndex: {
    groups: new Set([...SHARED_GROUPS, '首页与系列', '国际搜索与选购指南']),
    extraKeys: new Set(),
    includeProductNames: false,
  },
  home: {
    groups: new Set([...SHARED_GROUPS, '首页与系列', '国际搜索与选购指南']),
    extraKeys: new Set(),
    includeProductNames: true,
  },
  fabric: {
    groups: new Set([...SHARED_GROUPS, '首页与系列', '国际搜索与选购指南', '商品与购物车', '商品规格']),
    extraKeys: new Set(),
    includeProductNames: true,
  },
  collection: {
    groups: new Set([...SHARED_GROUPS, '首页与系列', '国际搜索与选购指南', '商品与购物车']),
    extraKeys: new Set(),
    includeProductNames: true,
  },
}

let catalogGroupsByKey = null
function getCatalogGroupsByKey() {
  if (catalogGroupsByKey) return catalogGroupsByKey
  const map = new Map()
  for (const [group, source] of catalog) {
    let groups = map.get(source)
    if (!groups) {
      groups = new Set()
      map.set(source, groups)
    }
    groups.add(group)
  }
  catalogGroupsByKey = map
  return map
}

function routeRuleFor(path) {
  if (path === '/about') return ROUTE_GROUP_RULES.about
  if (path === '/faq') return ROUTE_GROUP_RULES.faq
  if (path === '/collections' || path === '/collections/silk-ribbons') return ROUTE_GROUP_RULES.collectionsIndex
  if (path === '/') return ROUTE_GROUP_RULES.home
  if (path.startsWith('/collections/silk-fabric')) return ROUTE_GROUP_RULES.fabric
  return ROUTE_GROUP_RULES.collection
}

export function filterWordsForPath(allWords, path) {
  if (!allWords || typeof allWords !== 'object') return {}
  const rule = routeRuleFor(path)
  const groupsByKey = getCatalogGroupsByKey()
  const filtered = {}
  for (const [key, value] of Object.entries(allWords)) {
    if (key.startsWith('description:')) continue
    if (key.startsWith('name:')) {
      if (rule.includeProductNames) filtered[key] = value
      continue
    }
    if (rule.extraKeys.has(key)) {
      filtered[key] = value
      continue
    }
    const groups = groupsByKey.get(key)
    if (!groups) {
      filtered[key] = value
      continue
    }
    for (const group of groups) {
      if (rule.groups.has(group)) {
        filtered[key] = value
        break
      }
    }
  }
  return filtered
}

export const localizedPage = cache(async (lang, path) => {
  if (!targets.includes(lang) || !indexedPaths.includes(path)) notFound()
  let allWords
  try {
    ({ words: allWords } = await localizedDictionary(lang))
  } catch (error) {
    console.error('Unable to load localized page translations', { lang, error: error?.name || 'Error' })
    allWords = fallbackWords(lang)
  }
  const words = filterWordsForPath(allWords, path)
  return { words, t: (source, values) => translate(allWords, source, values), path: localPath(path, lang), tag: languageTag(lang) }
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
