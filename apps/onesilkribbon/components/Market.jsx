'use client'

import { T, LanguageSelect, useLanguage, translatedDelivery } from '@/components/Language'
import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import { CHECKOUT_COUNTRIES } from '@/lib/checkout-countries'
import { currencies, foreignCurrencies, deliveryFor, guessCountry, localPrice } from '@/lib/markets'
import { formatGBP, shippingDescription } from '@/lib/pricing'
import styles from './market.module.css'

const Context = createContext(null)
const key = 'osr-market-v1'

export function MarketProvider({ children }) {
  const pathname = usePathname()
  const admin = pathname.startsWith('/admin')
  const [state, setState] = useState({ country: 'GB', preference: '', data: null })
  useEffect(() => {
    if (admin) return
    const controller = new AbortController()
    fetch('/api/markets', { cache: 'no-store', signal: controller.signal })
      .then(res => res.ok ? res.json() : null).then(data => {
        if (!data || controller.signal.aborted) return
        let saved
        try { saved = JSON.parse(localStorage.getItem(key)) } catch {}
        const country = guessCountry(saved?.country, data.hint, Intl.DateTimeFormat().resolvedOptions().timeZone, navigator.language, data.rules)
        const preference = Object.values(currencies).includes(saved?.preference) ? saved.preference : ''
        setState({ country, preference, data })
      }).catch(() => {})
    return () => controller.abort()
  }, [admin])
  function choose(country, preference = state.preference) {
    try { localStorage.setItem(key, JSON.stringify({ country, preference })) } catch {}
    setState(prev => ({ ...prev, country, preference }))
  }
  return <Context.Provider value={{ ...state, choose }}>{children}</Context.Provider>
}

export function useMarket(destination) {
  const { country, preference, data, choose } = useContext(Context)
  const code = destination || country
  const wanted = preference || currencies[code]
  const rate = data?.rates[wanted]
  const currency = rate ? wanted : 'GBP'
  const money = rate ? amount => localPrice(amount, currency, rate) : formatGBP
  const available = CHECKOUT_COUNTRIES.filter(c => data?.rules[c.code]?.mode !== 'closed')
  const shipping = data && deliveryFor(data.base, data.rules, code)
  return { country: code, currency, money, available, shipping, data, choose, preference }
}

export function MarketPrice({ amount }) {
  const { money } = useMarket()
  return money(amount)
}

export function MarketDelivery({ fallback, destinations }) {
  const { data, shipping, available, country, money } = useMarket()
  const name = CHECKOUT_COUNTRIES.find(c => c.code === country)?.name
  return <>We ship from our workshop in China to {data ? available.map(c => c.name).join(', ') : destinations}.
    {' '}Shipping to {name} is {shipping ? shippingDescription(shipping, money) : fallback}.
    {' '}Final delivery charges depend on your shipping address and are billed in GBP.</>
}

export function MarketSelector() {
  const { country, currency, available, data, choose, preference } = useMarket()
  const { t, lang } = useLanguage()
  const dialog = useRef(null)
  const [target, setTarget] = useState('GB')
  const [unit, setUnit] = useState('')
  const pathname = usePathname()
  if (pathname.startsWith('/checkout')) return null
  const delivery = data && deliveryFor(data.base, data.rules, target)
  const local = unit || currencies[target]
  const rate = data?.rates[local]
  return <>
    <button type="button" className={styles.trigger} aria-haspopup="dialog" title="Language / Delivery / Currency" aria-label={'Delivery country and currency: ' + country + ' / ' + currency}
      onClick={() => { setTarget(country); setUnit(preference); dialog.current.showModal() }}>
      {lang.toUpperCase()}<span> · {country}</span> / {currency} <small aria-hidden="true">⌄</small>
    </button>
    <dialog className={styles.dialog} ref={dialog} aria-labelledby="market-title">
      <form onSubmit={e => { e.preventDefault(); choose(target, unit); dialog.current.close() }}>
        <button type="button" className={styles.close} aria-label="Close region settings" onClick={() => dialog.current.close()}>×</button>
        <p className={styles.kicker}>ONE SILK RIBBON</p>
        <h2 id="market-title"><T>Delivery &amp; currency</T></h2>
        <LanguageSelect />
        {data ? <>
          <label><T>Deliver to</T>
            <select value={target} onChange={e => { setTarget(e.target.value); setUnit('') }}>
              {available.map(c => <option key={c.code} value={c.code}>{lang === 'en' ? c.name : new Intl.DisplayNames([lang],{type:'region'}).of(c.code)}</option>)}
            </select>
          </label>
          <label><T>Display currency</T>
            <select value={unit} onChange={e => setUnit(e.target.value)}>
              <option value="">{t("Local currency")} ({currencies[target]})</option>
              {['GBP', ...foreignCurrencies.filter(c => data.rates[c])].map(c => <option key={c}>{c}</option>)}
            </select>
          </label>
          <p className={styles.quote}>{delivery ? lang === 'en' ? 'Delivery is ' + shippingDescription(delivery) + '.' : translatedDelivery(t,delivery,formatGBP) : 'Please choose another destination.'}
            {rate ? ' £1 ≈ ' + localPrice(1, local, rate) + '.' : local !== 'GBP' ? ' Local rate unavailable. Showing GBP.' : ''}</p>
          <p><T>Converted prices are estimates. You’ll pay in British pounds (GBP) at checkout.</T></p>
          <button type="submit" disabled={!delivery} className="btn-primary"><T>Apply preferences</T></button>
        </> : <p>Currency options are unavailable. You can still shop in GBP and select a destination at checkout.</p>}
      </form>
    </dialog>
  </>
}
