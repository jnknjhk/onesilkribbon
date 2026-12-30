'use client'

import { createContext, useContext, useEffect, useState } from 'react'
import { indexedPaths, languageTag, localPath } from '@/lib/locale-paths'
import { useParams, usePathname, useRouter } from 'next/navigation'
import { targets, languages, detectLanguage, translate, productTitle } from '@/lib/languages'

const key = 'osr-language-v1'
const Context = createContext({ lang:'en', entries:{} })

export function StoreDocument({ children, className }) {
  const { lang } = useParams()
  return <html lang={targets.includes(lang) ? languageTag(lang) : 'en-GB'} data-scroll-behavior="smooth" className={className}>{children}</html>
}

export function LocalizedContent({ children, lang, words }) {
  const state = useContext(Context)
  const entries = words && Object.keys(words).length ? words : state.lang === lang ? state.entries : {}
  return <Context.Provider value={{ ...state, lang, entries }}>
    <div lang={languageTag(lang)}>{children}</div>
  </Context.Provider>
}

export function LanguageProvider({ children, initialLang = '', initialEntries = null, skipOnLocalizedRoute = false }) {
  const pathname = usePathname()
  const router = useRouter()
  const admin = pathname.startsWith('/admin')
  const param = useParams().lang
  const route = targets.includes(param) ? param : ''
  const delegatedToLocalizedLayout = Boolean(skipOnLocalizedRoute && route && !initialLang)
  const path = route ? pathname.slice(route.length+1) || '/' : pathname
  // Only these routes have localized URLs (and hreflang alternates), so only
  // they advertise a non-English document language. Static English-only pages
  // (About, policies, etc.) must keep html lang en-GB.
  const hasLocalizedUrl = indexedPaths.includes(path)
  // Some single-URL storefront routes still translate client-side (about,
  // product detail, checkout, FAQ, login, fabric types); they load translations
  // and change language in place without a localized URL redirect.
  const contentPath = path.length > 1 ? path.replace(/\/+$/, '') || '/' : path
  const translatesContent = hasLocalizedUrl || contentPath === '/about' ||
    contentPath === '/checkout' ||
    contentPath === '/faq' ||
    contentPath === '/login' ||
    contentPath === '/collections' ||
    /^\/collections\/[^/]+$/.test(contentPath) ||
    /^\/collections\/[^/]+\/[^/]+$/.test(contentPath) ||
    /^\/collections\/silk-fabric\/types\/[^/]+$/.test(contentPath)
  const [choice, setChoice] = useState(null)
  const [retryCount, setRetryCount] = useState(0)
  // Freeze the server-provided entries into state so prop identity changes
  // across parent re-renders cannot retrigger the loading effect.
  const initialServerEntries = targets.includes(initialLang) && initialEntries &&
    typeof initialEntries === 'object' && Object.keys(initialEntries).length > 0
    ? initialEntries
    : null
  const [serverEntries] = useState(initialServerEntries)
  const hasServerEntries = Boolean(serverEntries)
  const [loaded, setLoaded] = useState(hasServerEntries ? { lang: initialLang, entries: serverEntries } : null)
  useEffect(() => {
    if (route && !delegatedToLocalizedLayout) {
      try { localStorage.setItem(key,route) } catch {}
    }
  }, [route, delegatedToLocalizedLayout])
  // Clear any previous in-place choice once a localized /[lang] layout takes over,
  // so navigating back from /[lang] to / reads the latest saved localStorage choice.
  useEffect(() => {
    if (!delegatedToLocalizedLayout) return
    const timer = setTimeout(() => setChoice(null), 0)
    return () => clearTimeout(timer)
  }, [delegatedToLocalizedLayout])
  useEffect(() => {
    if (admin || delegatedToLocalizedLayout) return
    if (!translatesContent) {
      setLoaded({ lang:'en', entries:{} })
      return
    }
    const canReuseServer = Boolean(route && hasServerEntries && route === initialLang && !choice && retryCount === 0)
    if (canReuseServer) {
      setLoaded(previous => previous && previous.lang === initialLang && previous.entries === serverEntries
        ? previous
        : { lang: initialLang, entries: serverEntries })
      return
    }
    let saved
    try { saved = localStorage.getItem(key) } catch {}
    let urlLang = ''
    if (!route && !choice && typeof window !== 'undefined' && window.location?.search) {
      try {
        const searchParams = new URLSearchParams(window.location.search)
        const explicit = String(searchParams.get('lang') || '').trim().toLowerCase()
        const marketCode = String(searchParams.get('market') || '').trim().toUpperCase()
        const marketLangMap = { DE: 'de', AT: 'de', CH: 'de', FR: 'fr', BE: 'fr', IT: 'it', ES: 'es', JP: 'ja', CN: 'zh', HK: 'zh' }
        const candidate = (explicit === 'en' || targets.includes(explicit)) ? explicit : (marketLangMap[marketCode] || '')
        if (candidate && (candidate === 'en' || targets.includes(candidate))) {
          urlLang = candidate
          try { localStorage.setItem(key, candidate) } catch {}
        }
      } catch {}
    }
    const code = route || urlLang || detectLanguage(choice?.code || saved, navigator.languages || [navigator.language])
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 10000)
    let active = true
    async function load() {
      let entries = {}
      try {
        if (code !== 'en') {
          const response = await fetch('/api/translations?lang=' + code, { cache:'no-store', signal:controller.signal })
          if (!response.ok) throw new Error()
          entries = await response.json()
        }
        if (active) setLoaded({
          lang: code,
          entries: hasServerEntries && code === initialLang
            ? { ...serverEntries, ...(entries && typeof entries === 'object' ? entries : {}) }
            : entries,
        })
      } catch {
        if (active) {
          setLoaded(previous => {
            if (previous && previous.lang === code && previous.entries &&
              Object.keys(previous.entries).length) return previous
            if (hasServerEntries && code === initialLang) return { lang: code, entries: serverEntries }
            return { lang:'en', entries:{}, failed:true }
          })
        }
      }
    }
    load().finally(() => clearTimeout(timeout))
    return () => { active = false; clearTimeout(timeout); controller.abort() }
  }, [admin, choice, delegatedToLocalizedLayout, retryCount, route, translatesContent, hasServerEntries, initialLang, serverEntries])
  const lang = admin ? 'zh' : !translatesContent ? 'en' : route || loaded?.lang || 'en'
  useEffect(() => {
    if (delegatedToLocalizedLayout) return
    if (admin) {
      document.documentElement.lang = 'zh-Hans'
      return
    }
    // Only actual /[lang] routes advertise a non-English document language.
    // Translations loaded on English URLs (home, collections, product detail,
    // checkout) must keep html lang en-GB for canonical SEO; mark their
    // translated subtree with body lang instead.
    document.documentElement.lang = route ? languageTag(lang) : 'en-GB'
    if (document.body) {
      document.body.lang = translatesContent && lang !== 'en' ? languageTag(lang) : 'en-GB'
    }
  }, [admin, delegatedToLocalizedLayout, lang, route, translatesContent])
  function choose(code) {
    if (!Object.hasOwn(languages,code)) return
    if (!translatesContent) {
      if (targets.includes(code)) {
        const destination = localPath('/', code)
        if (destination !== pathname) router.replace(destination, { scroll:false })
      }
      return
    }
    try { localStorage.setItem(key,code) } catch {}
    const destination = hasLocalizedUrl ? localPath(path,code) : null
    const navigates = Boolean(destination && destination !== pathname)
    setChoice(navigates ? null : { code })
    if (navigates) {
      router.replace(destination + window.location.search + window.location.hash, { scroll:false })
    }
  }
  function retry() {
    setRetryCount(count => count + 1)
  }
  return <Context.Provider value={{ lang, entries:loaded?.lang === lang ? loaded.entries : {}, choose, failed:loaded?.failed, retry }}>
    {children}
  </Context.Provider>
}

export function useLanguage() {
  const state = useContext(Context)
  return { ...state, t:(source,values) => translate(state.entries,source,values) }
}

export function T({ children, values, fallback }) {
  const { t, lang } = useLanguage()
  return lang === 'en' && fallback ? fallback : t(children,values)
}

export function ProductName({ id, name }) {
  const { entries, lang } = useLanguage()
  const title = productTitle(entries,id,name)
  return lang !== 'en' && title === name && typeof name === 'string' && /[A-Za-z]/.test(name)
    ? <span lang="en">{title}</span>
    : title
}

export function ProductDescription({ id, children }) {
  const { entries } = useLanguage()
  const text = entries['description:' + id] || ''
  return text ? <div style={{ whiteSpace:'pre-line', overflowWrap:'anywhere' }}>{text}</div> : children
}

export function LanguageSelect({ value, onChange, id, name = 'language' } = {}) {
  const { t, lang, choose, failed, retry } = useLanguage()
  const current = value ?? lang
  const handleChange = onChange ?? choose
  return <label style={{ display:'grid',gap:5,fontSize:13 }}>
    {t('Language')}
    <select aria-label={t('Language')} id={id} name={name} value={current} onChange={e => handleChange(e.target.value)}
      style={{ background:'white',color:'#382f28',border:'1px solid #d9cdbd',padding:10,maxWidth:'100%' }}>
      {Object.entries(languages).map(([code,label]) => <option key={code} value={code} lang={code}>{label}</option>)}
    </select>
    {failed && <span role="status"><T>Translations unavailable. Showing English.</T> <button type="button" onClick={retry}><T>Retry</T></button></span>}
  </label>
}

export function translatedDelivery(t,settings,money,shippingMoney = money,thresholdMoney = money) {
  const { shippingRate,freeShippingEnabled,freeShippingThreshold } = settings
  if (Number(shippingRate) === 0 || (freeShippingEnabled && Number(freeShippingThreshold) === 0)) return t('Free delivery')
  return t(freeShippingEnabled ? 'Free delivery from {threshold}, otherwise {amount} per order.' : 'Delivery costs {amount} per order.',
    { threshold:thresholdMoney(freeShippingThreshold), amount:shippingMoney(shippingRate) })
}
