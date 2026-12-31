'use client'

import { T, LanguageSelect, useLanguage, translatedDelivery } from '@/components/Language'
import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import { CHECKOUT_COUNTRIES } from '@/lib/checkout-countries'
import { languageTag } from '@/lib/locale-paths'
import {
  currencies, foreignCurrencies, deliveryFor, guessCountry, localPrice, marketCountryFromSearch,
  convertShippingRateMinor, convertFreeThresholdMinor, formatMinorCurrency, localizedShippingDescription,
} from '@/lib/markets'
import { formatGBP } from '@/lib/pricing'
import styles from './market.module.css'

const Context = createContext(null)
const key = 'osr-market-v1'
const pendingPrice = () => '…'

export function MarketProvider({ children }) {
  const pathname = usePathname()
  const admin = pathname.startsWith('/admin')
  const [state, setState] = useState({ country: 'GB', preference: '', data: null, ready: false })
  useEffect(() => {
    if (admin) return
    const controller = new AbortController()
    fetch('/api/markets', { cache: 'no-store', signal: controller.signal })
      .then(res => res.ok ? res.json() : null).then(data => {
        if (controller.signal.aborted) return
        if (!data) {
          setState(prev => ({ ...prev, ready: true }))
          return
        }
        let saved
        try { saved = JSON.parse(localStorage.getItem(key)) } catch {}
        const urlCountry = typeof window !== 'undefined'
          ? marketCountryFromSearch(window.location.search, data.rules)
          : null
        if (urlCountry) {
          try { localStorage.setItem(key, JSON.stringify({ country: urlCountry, preference: '' })) } catch {}
          setState({ country: urlCountry, preference: '', data, ready: true })
          return
        }
        const country = guessCountry(saved?.country, data.hint, Intl.DateTimeFormat().resolvedOptions().timeZone, navigator.language, data.rules)
        const preference = Object.values(currencies).includes(saved?.preference) ? saved.preference : ''
        setState({ country, preference, data, ready: true })
      }).catch(() => {
        if (!controller.signal.aborted) setState(prev => ({ ...prev, ready: true }))
      })
    return () => controller.abort()
  }, [admin])
  function choose(country, preference = state.preference) {
    try { localStorage.setItem(key, JSON.stringify({ country, preference })) } catch {}
    setState(prev => ({ ...prev, country, preference }))
  }
  return <Context.Provider value={{ ...state, ready: admin || state.ready, choose }}>{children}</Context.Provider>
}

export function useMarket(destination) {
  const { country, preference, data, choose, ready } = useContext(Context)
  const { lang } = useLanguage()
  const locale = languageTag(lang)
  const code = destination || country
  const wanted = preference || currencies[code]
  const rate = data?.rates[wanted]
  const currency = rate ? wanted : 'GBP'
  // Keep prices hidden behind a neutral placeholder until the first market
  // response arrives, so non-GBP visitors never see a page of GBP followed by
  // a currency swap. If the request fails, fall back to GBP as before.
  const effectiveRate = rate || 1
  const money = !ready ? pendingPrice : rate ? amount => localPrice(amount, currency, rate, locale) : amount => formatGBP(amount, locale)
  const shippingMoney = !ready ? pendingPrice : amount => formatMinorCurrency(convertShippingRateMinor(amount, currency, effectiveRate), currency, locale)
  const thresholdMoney = !ready ? pendingPrice : amount => formatMinorCurrency(convertFreeThresholdMinor(amount, currency, effectiveRate), currency, locale)
  const formatSettled = minor => !ready ? pendingPrice() : formatMinorCurrency(minor, currency, locale)
  const available = CHECKOUT_COUNTRIES.filter(c => data?.rules[c.code]?.mode !== 'closed')
  const shipping = data && deliveryFor(data.base, data.rules, code)
  const fallbackName = CHECKOUT_COUNTRIES.find(c => c.code === code)?.name || code
  let countryName = fallbackName
  if (lang && lang !== 'en') {
    try { countryName = new Intl.DisplayNames([lang], { type: 'region' }).of(code) || fallbackName } catch {}
  }
  return { country: code, countryName, currency, rate: effectiveRate, money, shippingMoney, thresholdMoney, formatSettled, available, shipping, data, choose, preference, ready }
}

export function MarketPrice({ amount }) {
  const { money, ready } = useMarket()
  if (!ready) return <span aria-hidden="true" style={{ display: 'inline-block', minWidth: '3.5em', verticalAlign: 'baseline' }} />
  return money(amount)
}

export function MarketDelivery({ fallback, destinations }) {
  const { data, shipping, available, country, currency, rate } = useMarket()
  const { lang } = useLanguage()
  const name = CHECKOUT_COUNTRIES.find(c => c.code === country)?.name
  const locale = languageTag(lang)
  return <>We ship from our workshop in China to {data ? available.map(c => c.name).join(', ') : destinations}.
    {' '}Shipping to {name} is {shipping ? localizedShippingDescription(shipping, currency, rate, locale) : fallback}.
    {' '}Final delivery charges depend on your shipping address and are billed in {currency}.</>
}

export function MarketSelector() {
  const { country, currency, available, data, choose, preference } = useMarket()
  const { t, lang, choose: chooseLang } = useLanguage()
  const dialog = useRef(null)
  const [target, setTarget] = useState('GB')
  const [unit, setUnit] = useState('')
  const [pendingLang, setPendingLang] = useState(lang)
  const pathname = usePathname()
  if (pathname.startsWith('/checkout')) return null
  const delivery = data && deliveryFor(data.base, data.rules, target)
  const local = unit || currencies[target]
  const rate = data?.rates[local]
  const locale = languageTag(lang)
  const quoteCurrency = rate && local !== 'GBP' ? local : 'GBP'
  const quoteRate = quoteCurrency === 'GBP' ? 1 : rate
  const quoteMoney = quoteCurrency !== 'GBP' ? amount => localPrice(amount, quoteCurrency, quoteRate, locale) : amount => formatGBP(amount, locale)
  const quoteShippingMoney = amount => formatMinorCurrency(convertShippingRateMinor(amount, quoteCurrency, quoteRate), quoteCurrency, locale)
  const quoteThresholdMoney = amount => formatMinorCurrency(convertFreeThresholdMinor(amount, quoteCurrency, quoteRate), quoteCurrency, locale)
  const regionLabel = c => {
    if (lang === 'en') return c.name
    try { return new Intl.DisplayNames([lang], { type: 'region' }).of(c.code) || c.name } catch { return c.name }
  }
  return <>
    <button type="button" className={styles.trigger} aria-haspopup="dialog" title={t('Language / Delivery / Currency')} aria-label={t('Delivery country and currency: {value}', { value: country + ' / ' + currency })}
      onClick={() => { setTarget(country); setUnit(preference); setPendingLang(lang); dialog.current.showModal() }}>
      {lang.toUpperCase()}<span> · {country}</span> / {currency} <small aria-hidden="true">⌄</small>
    </button>
    <dialog className={styles.dialog} ref={dialog} aria-labelledby="market-title">
      <form onSubmit={e => {
        e.preventDefault()
        if (data) choose(target, unit)
        dialog.current.close()
        if (pendingLang && pendingLang !== lang && typeof chooseLang === 'function') {
          chooseLang(pendingLang)
        }
      }}>
        <button type="button" className={styles.close} aria-label={t('Close region settings')} onClick={() => dialog.current.close()}>×</button>
        <p className={styles.kicker}>ONE SILK RIBBON</p>
        <h2 id="market-title"><T>Delivery &amp; currency</T></h2>
        <LanguageSelect id="market-language" name="marketLanguage" value={pendingLang} onChange={setPendingLang} />
        {data ? <>
          <label htmlFor="market-country"><T>Deliver to</T>
            <select id="market-country" name="country" value={target} onChange={e => { setTarget(e.target.value); setUnit('') }}>
              {available.map(c => <option key={c.code} value={c.code}>{regionLabel(c)}</option>)}
            </select>
          </label>
          <label htmlFor="market-currency"><T>Display currency</T>
            <select id="market-currency" name="currency" value={unit} onChange={e => setUnit(e.target.value)}>
              <option value="">{t("Local currency")} ({currencies[target]})</option>
              {['GBP', ...foreignCurrencies.filter(c => data.rates[c])].map(c => <option key={c}>{c}</option>)}
            </select>
          </label>
          <p className={styles.quote}>
            {delivery
              ? lang === 'en'
                ? 'Delivery is ' + localizedShippingDescription(delivery, quoteCurrency, quoteRate, locale) + '.'
                : translatedDelivery(t, delivery, quoteMoney, quoteShippingMoney, quoteThresholdMoney)
              : <T>Please choose another destination.</T>}
            {rate
              ? ' ' + t('£1 ≈ {rate}.', { rate: localPrice(1, local, rate, locale) })
              : local !== 'GBP'
                ? ' ' + t('Local rate unavailable. Showing GBP.')
                : ''}
          </p>
          <p><T>Prices are charged in your selected currency at checkout (shipping rounds up to .90, free-shipping thresholds round up to 9).</T></p>
          <button type="submit" disabled={!delivery} className="btn-primary"><T>Apply preferences</T></button>
        </> : <>
          <p><T>Currency options are unavailable. You can still shop in GBP and select a destination at checkout.</T></p>
          <button type="submit" className="btn-primary"><T>Apply preferences</T></button>
        </>}
      </form>
    </dialog>
  </>
}
