import { targets } from './languages.js'
import { RIBBON_HOUSE_SLUGS, RIBBON_HUB_PATH } from './storefront-nav.js'

export const origin = 'https://onesilkribbon.com'
// Kept as literal strings so this client-shared module does not pull the
// fabric catalogue into the browser bundle; tests assert they match
// lib/fabric-seo.js fabricTypePages.
export const FABRIC_COLLECTION_PATH = '/collections/silk-fabric'
export const FABRIC_TYPE_PATHS = [
  '/collections/silk-fabric/types/chiffon',
  '/collections/silk-fabric/types/organza',
  '/collections/silk-fabric/types/habotai',
  '/collections/silk-fabric/types/crepe-de-chine',
  '/collections/silk-fabric/types/georgette',
  '/collections/silk-fabric/types/silk-twill',
  '/collections/silk-fabric/types/crepe-satin',
  '/collections/silk-fabric/types/stretch-satin',
]
export const indexedPaths = [
  '/',
  '/about',
  '/collections',
  '/faq',
  RIBBON_HUB_PATH,
  ...RIBBON_HOUSE_SLUGS.map(slug => '/collections/' + slug),
  '/collections/studio-tools',
  '/collections/handcrafted-adornments',
  FABRIC_COLLECTION_PATH,
  ...FABRIC_TYPE_PATHS,
]
export const languageTag = code => code === 'zh' ? 'zh-Hans' : code
export const ogLocaleByLang = { en: 'en_GB', zh: 'zh_CN', de: 'de_DE', fr: 'fr_FR', es: 'es_ES', it: 'it_IT', ja: 'ja_JP' }
export function ogAlternateLocales(path, lang = 'en') {
  if (!indexedPaths.includes(path)) return undefined
  const current = ogLocaleByLang[lang] || ogLocaleByLang.en
  return Object.values(ogLocaleByLang).filter(locale => locale !== current)
}
export function localPath(path, lang) {
  return targets.includes(lang) && indexedPaths.includes(path) ? '/' + lang + (path === '/' ? '' : path) : path
}

export function alternateLinks(path, lang = 'en') {
  const canonical = localPath(path,lang)
  if (!indexedPaths.includes(path)) return { canonical }
  const languages = Object.fromEntries(['en',...targets].map(code =>
    [languageTag(code), new URL(localPath(path,code),origin).href]))
  return { canonical, languages:{ ...languages,'x-default':languages.en } }
}

export const ribbonGuides = {
  'fine-silk-ribbons': 'Try a narrow ribbon for small stitches. For a fuller shape, test a wider ribbon on a scrap of the same fabric before starting.',
  'hand-frayed-silk-ribbons': 'Wrap a sample around the stems and tie the bow first. Measure the knot and both tails before choosing the length for your bouquet.',
  'vintage-inspired-ribbons': 'Tie a sample bow without pulling the folds flat. Compare the colour against your wrapping paper in daylight.',
}
export const hubDescription = 'Compare mulberry silk ribbons for embroidery, bridal bouquets and gifts. Choose fine, hand-frayed or vintage crinkle silk by width, colour and finish.'
export const homeTitle = 'Handmade Silk Ribbons & Mulberry Silk Fabric'
export const homeDescription = 'Shop handmade mulberry silk ribbons for embroidery and bouquets, and explore silk fabric by the metre.'
export const aboutTitle = 'About the Studio — Independent Mulberry Silk Ribbon & Fabric Studio'
export const aboutDescription = 'One Silk Ribbon is an independent one-person studio run by a fellow maker — offering Grade 6A mulberry silk ribbons, hand-torn edges, cut-to-order silk fabric by the metre, adornments and studio tools.'
export const collectionsTitle = 'Silk Ribbons, Silk Fabric & Studio Tools'
export const collectionsDescription = 'Shop mulberry silk ribbons for wedding bouquets & embroidery, silk fabric by the metre & yard, handmade bows, brooches and studio tools. Tracked delivery.'
export const faqTitle = 'Silk Ribbon FAQ: Orders, Delivery & Care'
export const faqDescription = 'Answers on ordering mulberry silk ribbons & fabric (metres to yards), tracked international delivery, hand-frayed lengths, silk care & 14-day returns.'
