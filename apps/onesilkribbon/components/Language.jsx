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
  return <Context.Provider value={{ ...state, lang, entries:words }}>
    <div lang={languageTag(lang)}>{children}</div>
  </Context.Provider>
}

export function LanguageProvider({ children }) {
  const pathname = usePathname()
  const router = useRouter()
  const admin = pathname.startsWith('/admin')
  const param = useParams().lang
  const route = targets.includes(param) ? param : ''
  const path = route ? pathname.slice(route.length+1) || '/' : pathname
  const [choice, setChoice] = useState(null)
  const [loaded, setLoaded] = useState(null)
  useEffect(() => {
    if (route) {
      try { localStorage.setItem(key,route) } catch {}
    }
  }, [route])
  useEffect(() => {
    if (admin) return
    let saved
    try { saved = localStorage.getItem(key) } catch {}
    const code = route || detectLanguage(saved || choice?.code, navigator.languages || [navigator.language])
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
        if (active) setLoaded({ lang:code, entries })
      } catch {
        if (active) setLoaded({ lang:'en', entries:{}, failed:true })
      }
    }
    load().finally(() => clearTimeout(timeout))
    return () => { active = false; clearTimeout(timeout); controller.abort() }
  }, [admin, choice, route])
  const lang = admin ? 'zh' : route || loaded?.lang || 'en'
  useEffect(() => {
    document.documentElement.lang = lang === 'en' ? 'en-GB' : lang === 'zh' ? 'zh-Hans' : lang
  }, [lang])
  function choose(code) {
    if (!Object.hasOwn(languages,code)) return
    try { localStorage.setItem(key,code) } catch {}
    setChoice({ code })
    const destination = localPath(path,code)
    if (indexedPaths.includes(path) && destination !== pathname) {
      router.replace(destination + window.location.search + window.location.hash, { scroll:false })
    }
  }
  return <Context.Provider value={{ lang, entries:loaded?.lang === lang ? loaded.entries : {}, choose, failed:loaded?.failed }}>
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
  const { entries } = useLanguage()
  return productTitle(entries,id,name)
}

export function ProductDescription({ id, children }) {
  const { entries } = useLanguage()
  const text = entries['description:' + id] || ''
  return text ? <div style={{ whiteSpace:'pre-line', overflowWrap:'anywhere' }}>{text}</div> : children
}

export function LanguageSelect() {
  const { t, lang, choose, failed } = useLanguage()
  return <label style={{ display:'grid',gap:5,fontSize:13 }}>
    {t('Language')}
    <select aria-label="Language" value={lang} onChange={e => choose(e.target.value)}
      style={{ background:'white',color:'#382f28',border:'1px solid #d9cdbd',padding:10,maxWidth:'100%' }}>
      {Object.entries(languages).map(([code,name]) => <option key={code} value={code} lang={code}>{name}</option>)}
    </select>
    {failed && <span role="status">Translations unavailable. Showing English. <button type="button" onClick={() => window.location.reload()}>Retry</button></span>}
  </label>
}

export function translatedDelivery(t,settings,money) {
  const { shippingRate,freeShippingEnabled,freeShippingThreshold } = settings
  if (Number(shippingRate) === 0 || (freeShippingEnabled && Number(freeShippingThreshold) === 0)) return t('Free delivery')
  return t(freeShippingEnabled ? 'Free delivery from {threshold}, otherwise {amount} per order.' : 'Delivery costs {amount} per order.',
    { threshold:money(freeShippingThreshold), amount:money(shippingRate) })
}
