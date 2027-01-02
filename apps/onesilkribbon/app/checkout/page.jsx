'use client'
import { T, ProductName, LanguageSelect, useLanguage } from '@/components/Language'
import { useMarket } from '@/components/Market'
import { storefrontCopy } from '@/lib/storefront-copy'
import { useState, useEffect, useRef, Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import Link from 'next/link'
import Image from 'next/image'
import { useCart } from '@/lib/cart'
import { fabricCartItemDescription } from '@/lib/fabric'
import { useAuth } from '@osr/core/lib/auth'
import { formatGBP, calculateTotals, lineSubtotalPence, penceToGBP, gbpToPence } from '@/lib/pricing'
import { calculateSettlementTotals, decimalToMinor, formatMinorCurrency, isUkVatIncluded } from '@/lib/markets'
import { fetchShippingSettings } from '@/lib/shipping-settings-request'
import { accountRequest } from '@/lib/account-request'
import { mergeCheckoutAutofill } from '@/lib/checkout-autofill'
import { formatCheckoutPhone, hasCheckoutTrunkZero, splitCheckoutPhone } from '@/lib/checkout-phone'
import {
  CHECKOUT_COUNTRIES as COUNTRIES, CONTINENTS, checkoutCountry as getCountry, isCheckoutCountry,
  CHECKOUT_DIAL_CODES as DIAL_CODES, checkoutDialCodes as dialCodes, checkoutPostcodeError, checkoutAdminAreaError,
} from '@/lib/checkout-countries'
import { checkoutRequestKey, readCheckoutDraft, saveCheckoutDraft } from '@/lib/checkout-browser'
import { languageTag } from '@/lib/locale-paths'
import { readAttribution } from '@/lib/attribution'

const PAYMENT_ERROR_MESSAGES = {
  paypal_declined: 'PayPal declined this payment. You can try again or choose card payment.',
  not_completed: 'Your PayPal payment was not completed. You have not been charged — please try again.',
  session_missing: 'We could not find your order session. If you were charged, please contact us with your PayPal receipt.',
  order_save_failed: 'Your payment may have gone through, but we could not save your order. Please contact us before trying again.',
  exception: 'Something went wrong while confirming your PayPal payment. Please try again or contact us.',
  missing_params: 'We could not confirm your PayPal payment. Please try again.',
  // 下面三种都是校验没通过就拒绝建单的情况。钱可能已经从 PayPal 扣掉了，
  // 所以措辞上必须请客户联系我们核对，绝不能只说"请重试"——重试会变成付两次。
  token_mismatch: 'This payment does not match the order it was started from, so we have not completed it. If you have been charged, please contact us with your PayPal receipt and we will sort it out.',
  amount_mismatch: 'The amount received does not match your order total, so we have not completed it. If you have been charged, please contact us with your PayPal receipt and we will sort it out.',
  amount_unreadable: 'We could not verify the amount of your PayPal payment. Please contact us with your PayPal receipt before trying again.',
  cancelled: 'Your payment was cancelled. Your basket is still saved — you can try again when ready.',
  already_paid: 'This payment was already completed. Please check your email for the order confirmation before trying again.',
  cancel_failed: 'We could not confirm the cancellation. Please do not pay again; contact us if you were charged.',
}

// The PayPal merchant account is permanently limited, so checkout currently
// offers card payment (Stripe) only. Set this back to true to restore PayPal.
const PAYPAL_ENABLED = false
const PAYMENT_OPTIONS = [
  ...(PAYPAL_ENABLED ? [{ id: 'paypal', label: 'PayPal', sub: 'Pay with your PayPal account or card', icon: '🅿' }] : []),
  { id: 'stripe', label: 'Pay by Card', sub: 'Visa, Mastercard, Amex, Apple Pay, Google Pay, Link & local methods', icon: '💳' },
]
const DEFAULT_PAYMENT_METHOD = PAYPAL_ENABLED ? 'paypal' : 'stripe'

const validEmail = v => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/.test(v.trim())

const deliveryFields = [
  { id: 'email', label: 'Email Address', type: 'email', autoComplete: 'email' },
  { id: 'firstName', label: 'First Name', half: true, autoComplete: 'given-name' },
  { id: 'lastName', label: 'Last Name', half: true, autoComplete: 'family-name' },
  { id: 'line1', label: 'Address Line 1', autoComplete: 'address-line1' },
  { id: 'line2', label: 'Address Line 2 (optional)', autoComplete: 'address-line2' },
  { id: 'city', label: 'City / Town', half: true, autoComplete: 'address-level2' },
]

function DeliveryInput({ id, type = 'text', delivery, disabled, opacity, placeholder = '', autoComplete, required = false }) {
  const { form, errors, touched, onChange, onBlur } = delivery
  const error = errors[id]
  return (
    <>
      <input id={`checkout-${id}`} name={id} type={type} value={form[id]} autoComplete={autoComplete} placeholder={placeholder} className="input"
        aria-invalid={!!error} aria-describedby={error ? `checkout-${id}-error` : undefined}
        aria-required={required || undefined} required={required}
        onChange={e => onChange(id, e.target.value)} onBlur={() => onBlur(id)} disabled={disabled}
        style={{ borderColor: error ? '#C0392B' : touched[id] ? '#5a8a5a' : undefined, opacity }} />
      {error && <p id={`checkout-${id}-error`} role="alert" style={{ fontSize:11, color:'#C0392B', marginTop:4 }}>{error}</p>}
    </>
  )
}

function CheckoutContent() {
  const searchParams = useSearchParams()
  const paymentError = searchParams.get('payment_error')
  const paymentMessage = paymentError && (Object.hasOwn(PAYMENT_ERROR_MESSAGES, paymentError)
    ? PAYMENT_ERROR_MESSAGES[paymentError] : PAYMENT_ERROR_MESSAGES.exception)
  const items = useCart(state => state.items)
  const toggleCart = useCart(state => state.toggleCart)
  const hasItems = items.length > 0
  const getSubtotal = useCart(state => state.getSubtotal)
  const { user, loading: authLoading } = useAuth()
  const subtotalValue = getSubtotal ? getSubtotal() : 0

  // ── 所有 state 必须在 useEffect 之前定义 ──────────────────────────────────
  const { t, lang } = useLanguage()
  const gbpMoney = amount => formatGBP(amount, languageTag(lang))
  const market = useMarket()
  const [form, setForm] = useState({
    email:'', firstName:'', lastName:'',
    line1:'', line2:'', city:'', adminArea1:'', postcode:'', country:market.country,
    dialCode:getCountry(market.country).dialCode, phone:'',
  })
  const [touched, setTouched] = useState({})
  const [errors, setErrors] = useState({})
  const [step, setStep] = useState('details')
  const [loading, setLoading] = useState(false)
  const [paymentMethod, setPaymentMethod] = useState(DEFAULT_PAYMENT_METHOD)
  const [couponCode, setCouponCode] = useState('')
  const [coupon, setCoupon] = useState(null)
  const [couponError, setCouponError] = useState('')
  const [couponLoading, setCouponLoading] = useState(false)
  const [deliveryQuote, setDeliveryQuote] = useState(null)
  const { currency, rate, ready: marketReady } = useMarket(form.country)
  const locale = languageTag(lang)
  const closed = market.data?.rules[form.country]?.mode === 'closed'
  const shippingSettings = !closed && deliveryQuote?.country === form.country ? deliveryQuote.settings : null
  const pricingReady = Boolean(marketReady && shippingSettings)
  const savedAddress = useRef(false)
  const restoredDraftFor = useRef(undefined)
  const [shippingError, setShippingError] = useState('')
  const [shippingRetry, setShippingRetry] = useState(0)
  const [hydrated, setHydrated] = useState(false)
  const [paymentRequestError, setPaymentRequestError] = useState('')
  const prefilledUser = useRef(null)
  const editedFields = useRef(new Set())
  const stepHeading = useRef(null)
  const manualCoupon = useRef(false)
  const appliedCouponItems = useRef(null)
  const previousStep = useRef(step)
  const submittingRef = useRef(false)
  const fallbackRequest = useRef(null)
  const [continuing, setContinuing] = useState(false)
  const [stockError, setStockError] = useState('')
  const [updatedQuote, setUpdatedQuote] = useState(null)

  // The cart store rehydrates after mount; wait for it before deciding the
  // basket is empty or loading delivery/coupon data for it.
  useEffect(() => {
    const persist = useCart.persist
    if (!persist?.hasHydrated || persist.hasHydrated()) { setHydrated(true); return }
    const finish = () => setHydrated(true)
    const unsubscribe = persist.onFinishHydration?.(finish)
    // Defensive fallback: if storage access fails before firing the hydration
    // event, unblock checkout instead of leaving it on an endless spinner.
    const fallback = setTimeout(finish, 1500)
    return () => { clearTimeout(fallback); if (typeof unsubscribe === 'function') unsubscribe() }
  }, [])

  useEffect(() => {
    if (!hydrated || !items.length || manualCoupon.current) return
    let code
    try { code = sessionStorage.getItem('osr-welcome-code') } catch { return }
    if (!code || closed) return
    const controller = new AbortController()
    setCouponCode(code)
    setCouponLoading(true)
    fetch('/api/coupon', { method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ code, country: form.country, items }), signal: controller.signal })
      .then(async res => ({ status: res.status, data: await res.json().catch(() => ({})) }))
      .then(({ status, data }) => {
        if (controller.signal.aborted || manualCoupon.current) return
        if (data.valid) { setCoupon(data); appliedCouponItems.current = items; setCouponError('') }
        else if (status === 400) { clearWelcomeCode(); setCoupon(null); appliedCouponItems.current = null; setCouponError(data.error || 'Invalid promo code') }
        else { setCouponError(data.error || 'Could not verify code') }
      })
      .catch(() => { if (!controller.signal.aborted) setCouponError('Could not verify code') })
      .finally(() => { if (!controller.signal.aborted) setCouponLoading(false) })
    return () => controller.abort()
  }, [items, form.country, hydrated, closed])

  // An applied discount belongs to the basket it was calculated for. When the
  // basket changes, drop the stale discount and ask the customer to apply again.
  useEffect(() => {
    if (!coupon) return
    if (appliedCouponItems.current === items) return
    appliedCouponItems.current = null
    setCoupon(null)
    setUpdatedQuote(null)
    setCouponError('Your basket changed. Please apply the promo code again.')
  }, [items, coupon])

  useEffect(() => {
    if (previousStep.current === step) return
    previousStep.current = step
    stepHeading.current?.focus({ preventScroll: true })
    stepHeading.current?.scrollIntoView({ block: 'start', behavior: 'instant' })
  }, [step])

  useEffect(() => {
    if (!market.data || step !== 'details' || savedAddress.current || paymentError) return
    setForm(prev => mergeCheckoutAutofill(prev, {
      country: market.country, dialCode: getCountry(market.country).dialCode,
    }, editedFields.current))
  }, [market.data, market.country, paymentError, step])

  // ── 加载运费设置 ──────────────────────────────────────────────────────────
  useEffect(() => {
    if (!hydrated || !hasItems || closed) return
    const controller = new AbortController()
    let active = true
    const timeout = setTimeout(() => controller.abort(), 15000)
    setShippingError('')
    fetchShippingSettings(controller.signal, form.country)
      .then(settings => { if (active && !controller.signal.aborted) setDeliveryQuote({ country: form.country, settings }) })
      .catch(() => { if (active) { setDeliveryQuote(null); setShippingError('We could not load delivery charges. Please check your delivery country or try again before paying.') } })
      .finally(() => clearTimeout(timeout))
    return () => { active = false; clearTimeout(timeout); controller.abort() }
  }, [form.country, shippingRetry, hydrated, hasItems, closed])

  // Clear stuck loading state when restored from browser bfcache (Back button).
  useEffect(() => {
    const onPageShow = event => {
      if (event?.persisted) {
        setLoading(false)
        submittingRef.current = false
      }
    }
    window.addEventListener('pageshow', onPageShow)
    return () => window.removeEventListener('pageshow', onPageShow)
  }, [])

  // Restore saved checkout draft only after auth resolves, passing explicit
  // user?.id ?? null so another signed-in user's PII can never leak to a guest
  // or a different account on a shared device/tab.
  useEffect(() => {
    if (authLoading === true) return
    const authKey = user?.id ?? null
    if (restoredDraftFor.current === authKey) return
    restoredDraftFor.current = authKey
    try {
      const draft = readCheckoutDraft(authKey)
      if (draft) {
        for (const field of Object.keys(draft)) editedFields.current.add(field)
        setForm(prev => ({ ...prev, ...draft }))
      }
    } catch {}
  }, [authLoading, user?.id, paymentError])

  // ── 登录用户自动预填默认地址与个人资料 ────────────────────────────────────
  useEffect(() => {
    if (!user || prefilledUser.current === user.id) return
    const controller = new AbortController()
    const marketInfo = typeof market === 'undefined' ? null : market
    setForm(prev => mergeCheckoutAutofill(prev, { email: user.email }, editedFields.current))
    accountRequest('/api/user/addresses', user, { signal: controller.signal })
      .then(data => {
        if (controller.signal.aborted) return
        prefilledUser.current = user.id
        const def = data.addresses?.find(a => a.is_default) || data.addresses?.[0]
        const rawCountry = def?.country ? String(def.country).toUpperCase() : ''
        const savedCountry = rawCountry && isCheckoutCountry(rawCountry) && marketInfo?.data?.rules?.[rawCountry]?.mode !== 'closed'
          ? rawCountry : ''
        if (def && savedCountry) {
          const phone = def.phone
            ? splitCheckoutPhone(def.phone, getCountry(savedCountry).dialCode, dialCodes)
            : { dialCode: getCountry(savedCountry).dialCode }
          savedAddress.current = true
          const hasEditedAddress = ['line1', 'line2', 'city', 'adminArea1', 'postcode', 'country'].some(field => editedFields.current.has(field))
          if (!hasEditedAddress && savedCountry !== marketInfo?.country && typeof marketInfo?.choose === 'function') {
            marketInfo.choose(savedCountry)
          }
          setForm(prev => mergeCheckoutAutofill(prev, {
            email: user.email,
            firstName: def.first_name, lastName: def.last_name,
            line1: def.line1, line2: def.line2, city: def.city,
            adminArea1: def?.admin_area1 || '', postcode: def.postcode, country: savedCountry,
            ...phone,
          }, editedFields.current))
        }
        if (!def || !def.first_name || !def.last_name || !def.phone) {
          return accountRequest('/api/user/profile', user, { signal: controller.signal })
            .then(pData => {
              if (controller.signal.aborted || !pData?.profile) return
              const profile = pData.profile
              const fallbackCountry = savedCountry || marketInfo?.country || 'GB'
              const phoneParts = !def?.phone && profile.phone
                ? splitCheckoutPhone(profile.phone, getCountry(fallbackCountry).dialCode, dialCodes)
                : {}
              setForm(prev => mergeCheckoutAutofill(prev, {
                email: user.email,
                ...(!def?.first_name && profile.first_name ? { firstName: profile.first_name } : {}),
                ...(!def?.last_name && profile.last_name ? { lastName: profile.last_name } : {}),
                ...phoneParts,
              }, editedFields.current))
            })
            .catch(() => {})
        }
      })
      .catch(() => {})
    return () => controller.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user])

  if (items.length === 0) {
    if (!hydrated) return <div style={{ paddingTop:160, textAlign:'center', minHeight:'70vh' }} aria-busy="true" />
    return (
      <div style={{ paddingTop:160, textAlign:'center', minHeight:'70vh' }}>
        {paymentMessage && <p role="alert" style={{ background:'#FEF2F2', border:'1px solid #FCA5A5', padding:'14px 16px', maxWidth:520, margin:'0 auto 20px', color:'#B91C1C', fontSize:13, lineHeight:1.6 }}>{paymentMessage}</p>}
        <h1 style={{ fontFamily:'var(--font-display)', fontSize:32, fontStyle:'italic', color:'var(--taupe)', marginBottom:32 }}><T>Your basket is empty</T></h1>
        <Link href="/collections" className="btn-primary" style={{ display:'inline-flex', width:'auto', padding:'16px 48px' }}><T>Continue Shopping</T></Link>
      </div>
    )
  }

  const retryShipping = () => setShippingRetry(value => value + 1)

  const handleCountryChange = code => {
    for (const field of ['country', 'dialCode', 'postcode', 'adminArea1']) editedFields.current.add(field)
    setUpdatedQuote(null)
    market.choose(code)
    const c = getCountry(code)
    setForm(p => ({ ...p, country:code, dialCode:c.dialCode, adminArea1:'', postcode:'' }))
    setErrors(p => ({ ...p, postcode:'', adminArea1:'', phone:'' }))
  }

  const handleChange = (field, value) => {
    editedFields.current.add(field)
    let v = value
    if (field === 'postcode') { const c = getCountry(form.country); if (['GB','IE'].includes(c.code)) v = value.toUpperCase() }
    setForm(p => ({ ...p, [field]: v }))
  }

  const handleBlur = (field) => { setTouched(p => ({ ...p, [field]: true })); validateField(field, form[field]) }

  const validateField = (field, value) => {
    const c = getCountry(form.country)
    let err = ''
    if (field === 'email') { if (!value.trim()) err = 'Email is required'; else if (!validEmail(value)) err = 'Please enter a valid email address' }
    if (field === 'firstName' && !value.trim()) err = 'Required'
    if (field === 'lastName' && !value.trim()) err = 'Required'
    if (field === 'line1' && !value.trim()) err = 'Required'
    if (field === 'city' && !value.trim()) err = 'Required'
    if (field === 'adminArea1') err = checkoutAdminAreaError(c.code, value)
    if (field === 'postcode') err = checkoutPostcodeError(c.code, value)
    if (field === 'phone') {
      const { dialCode, phone } = splitCheckoutPhone(value, form.dialCode, dialCodes)
      const region = c.dialCode === dialCode ? c : DIAL_CODES.find(country => country.dialCode === dialCode)
      if (!value.trim()) err = 'Phone number is required'
      else if (!region || !(region.phoneReg.test(phone) || (hasCheckoutTrunkZero(dialCode) && region.phoneReg.test('0' + phone)))) err = 'Invalid phone number'
    }
    setErrors(p => ({ ...p, [field]: err }))
    return !err
  }

  const validate = () => {
    const fields = [
      'email','firstName','lastName','line1','city','postcode',
      ...(getCountry(form.country).adminAreaRequired ? ['adminArea1'] : []),
      'phone',
    ]
    setTouched(Object.fromEntries(fields.map(f => [f, true])))
    const results = fields.map(f => validateField(f, form[f]))
    const firstInvalid = fields.find((field, index) => !results[index])
    if (firstInvalid) {
      const input = document.getElementById(`checkout-${firstInvalid}`)
      input?.focus({ preventScroll: true })
      input?.scrollIntoView({ block: 'center', behavior: 'instant' })
    }
    return results.every(Boolean)
  }

  const applyCoupon = async () => {
    if (!couponCode.trim() || couponLoading) return
    manualCoupon.current = true
    clearWelcomeCode()
    setCouponLoading(true); setCouponError('')
    try {
      const res = await fetch('/api/coupon', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ code:couponCode, country: form.country, items }) })
      const data = await res.json()
      if (data.valid) { setCoupon(data); appliedCouponItems.current = items; setCouponError('') }
      else { setCouponError(data.error || 'Invalid promo code'); setCoupon(null); appliedCouponItems.current = null }
    } catch { setCouponError('Could not verify code') }
    setCouponLoading(false)
  }

  const discountAmount = coupon ? coupon.discountAmount : 0
  const quote = updatedQuote?.country === form.country && updatedQuote.basket === items && updatedQuote.couponCode === (coupon?.code || '') && (!updatedQuote.paymentMethod || updatedQuote.paymentMethod === paymentMethod) ? updatedQuote : null
  const baseTotals = quote?.totals || {
    ...calculateTotals(subtotalValue, shippingSettings, discountAmount),
    discount: discountAmount.toFixed(2),
    couponCode: coupon?.code || '',
  }
  const checkoutLinePences = items.map(item => lineSubtotalPence({
    price: quote?.lineItems.find(line => line.skuId === item.skuId)?.price ?? item.price, qty: item.qty,
  }))
  const settlement = calculateSettlementTotals({
    linePenceList: checkoutLinePences,
    subtotalGbp: baseTotals.subtotal,
    discountGbp: baseTotals.discount,
    shippingSettings,
    currency: quote?.totals?.settlementCurrency || currency,
    rate: quote?.totals?.fxRate || rate,
    provider: paymentMethod,
  })
  const settledCurrency = settlement.settlementCurrency
  const fmtSettled = minor => formatMinorCurrency(minor, settledCurrency, locale, paymentMethod)
  const quoteMinor = value => {
    try { return decimalToMinor(value, settledCurrency, paymentMethod) } catch { return null }
  }
  const effectiveSubtotalMinor = quote?.totals?.settlementSubtotal != null ? (quoteMinor(quote.totals.settlementSubtotal) ?? settlement.subtotalMinor) : settlement.subtotalMinor
  const effectiveDiscountMinor = quote?.totals?.settlementDiscount != null ? (quoteMinor(quote.totals.settlementDiscount) ?? settlement.discountMinor) : settlement.discountMinor
  const effectiveFreeShipping = quote?.totals?.freeShipping != null ? Boolean(quote.totals.freeShipping) : settlement.freeShipping
  const effectiveAmountToFreeShippingMinor = quote?.totals?.settlementAmountToFreeShipping != null
    ? (quoteMinor(quote.totals.settlementAmountToFreeShipping) ?? settlement.amountToFreeShippingMinor)
    : settlement.amountToFreeShippingMinor
  const effectiveShippingMinor = effectiveFreeShipping
    ? 0
    : (quote?.totals?.settlementShipping != null ? (quoteMinor(quote.totals.settlementShipping) ?? settlement.shippingMinor) : settlement.shippingMinor)
  const effectiveTotalMinor = quote?.totals?.settlementTotal != null ? (quoteMinor(quote.totals.settlementTotal) ?? settlement.totalMinor) : settlement.totalMinor
  const alignedGbpShippingPence = effectiveFreeShipping ? 0 : gbpToPence(shippingSettings?.shippingRate ?? 3.95)
  const alignedGbpNetPence = Math.max(0, gbpToPence(baseTotals.subtotal) - gbpToPence(baseTotals.discount || 0))
  const totals = {
    ...baseTotals,
    freeShipping: effectiveFreeShipping,
    shipping: quote?.totals ? baseTotals.shipping : penceToGBP(alignedGbpShippingPence),
    total: quote?.totals ? baseTotals.total : penceToGBP(alignedGbpNetPence + alignedGbpShippingPence),
    settlementCurrency: settledCurrency,
    settlementSubtotal: quote?.totals?.settlementSubtotal ?? settlement.settlementSubtotal,
    settlementDiscount: quote?.totals?.settlementDiscount ?? settlement.settlementDiscount,
    settlementShipping: quote?.totals?.settlementShipping ?? settlement.settlementShipping,
    settlementTotal: quote?.totals?.settlementTotal ?? settlement.settlementTotal,
  }
  const displayTotal = settledCurrency === 'GBP'
    ? gbpMoney(totals.total)
    : fmtSettled(effectiveTotalMinor)
  const ukVatIncluded = isUkVatIncluded(form.country, baseTotals.subtotal)
  const shippingFailed = !shippingSettings && !!shippingError

  const handleContinue = async () => {
    if (!pricingReady || couponLoading) return
    if (!validate()) return
    setContinuing(true)
    // 重新验证优惠码，等待结果后再跳转，避免价格闪变
    if (coupon) {
      try {
        const res = await fetch('/api/coupon', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ code:coupon.code, country: form.country, items }) })
        const data = await res.json().catch(() => ({}))
        if (res.status === 400 && !data.valid) {
          clearWelcomeCode()
          setCoupon(null)
          appliedCouponItems.current = null
          const reason = data.error || 'Promo code is no longer valid'
          setCouponError(reason)
          setPaymentRequestError(reason)
        } else if (res.ok && data.valid) {
          setCoupon(data) // 用最新折扣金额更新
          appliedCouponItems.current = items
        }
      } catch {}
    }
    setContinuing(false)
    setStep('payment')
  }

  const showNewQuote = (data, couponCode = coupon?.code || '') => {
    if (!data?.totals || !Array.isArray(data?.lineItems)) {
      setUpdatedQuote(null)
      setPaymentRequestError(data?.error || 'Your prices or delivery charges changed. Please review the updated total, then place your order again.')
      return
    }
    setUpdatedQuote({ country: form.country, basket: items, couponCode, paymentMethod, totals: data.totals, lineItems: data.lineItems })
    setPaymentRequestError(data.error)
  }

  // Removing an applied promo must recalculate discount, shipping threshold and
  // total locally; the Place Order button then shows the new amount and the
  // customer has to press it again to confirm.
  const removeCoupon = () => {
    manualCoupon.current = true
    clearWelcomeCode()
    appliedCouponItems.current = null
    setCoupon(null)
    setCouponCode('')
    setCouponError('')
    setUpdatedQuote(null)
    setPaymentRequestError('')
  }

  const handlePricingConflict = data => {
    if (data.code === 'checkout_price_changed') { showNewQuote(data); return true }
    if (data.code === 'coupon_unavailable') {
      clearWelcomeCode()
      setCoupon(null)
      appliedCouponItems.current = null
      setCouponError(data.error || 'This promo code is no longer valid.')
      showNewQuote(data, '')
      return true
    }
    return false
  }

  const preparePaymentRequest = async () => {
    const contact = splitCheckoutPhone(form.phone, form.dialCode, dialCodes)
    const reqCurrency = totals.settlementCurrency || currency
    const data = {
      items,
      form: { ...form, ...contact },
      totals: {
        ...totals,
        displayCurrency: reqCurrency,
        settlementCurrency: reqCurrency,
        ...(totals.settlementTotal != null ? { settlementTotal: totals.settlementTotal } : {}),
      },
      coupon,
    }
    const material = JSON.stringify([paymentMethod, user?.id, data])
    let attempt
    try { attempt = await checkoutRequestKey(material) }
    catch {
      if (fallbackRequest.current?.material !== material) {
        fallbackRequest.current = { material, requestKey: crypto.randomUUID() }
      }
      attempt = { requestKey: fallbackRequest.current.requestKey }
    }
    const attribution = typeof readAttribution === 'function' ? readAttribution() : null
    const payload = attribution ? { ...data, requestKey: attempt.requestKey, attribution } : { ...data, requestKey: attempt.requestKey }
    return { body: JSON.stringify(payload), attempt }
  }

  const handlePayment = async () => {
    const isStripe = paymentMethod === 'stripe'
    const endpoint = isStripe ? '/api/stripe/create-checkout-session' : '/api/paypal/create-order'
    setLoading(true)
    setStockError('')
    setPaymentRequestError('')
    try {
      const headers = { 'Content-Type': 'application/json' }
      const { body, attempt } = await preparePaymentRequest()
      if (user?.accessToken) headers.Authorization = `Bearer ${user.accessToken}`
      const res = await fetch(endpoint, { method: 'POST', headers, body })
      if (res.status === 400 || res.status === 409 || res.status === 429) {
        const data = await res.json().catch(() => ({}))
        if (res.status === 429) {
          setPaymentRequestError(data.error || 'Too many checkout attempts. Please wait a few minutes and try again.')
        } else if (!handlePricingConflict(data)) {
          if (res.status === 400 || data.code?.startsWith('checkout_')) setPaymentRequestError(data.error)
          else setStockError(data.error || 'Some items are no longer available.')
        }
        setLoading(false)
        return
      }
      if (!res.ok) throw new Error('Checkout unavailable')

      const data = await res.json()
      const url = isStripe ? data.url : data.approvalUrl
      if (!url) throw new Error('Checkout link unavailable')
      try { saveCheckoutDraft(form, user?.id) } catch {}
      try {
        const reference = isStripe
          ? { sessionId: data.sessionId || new URL(url).pathname.split('/').pop() }
          : { token: data.checkoutToken || new URL(url).searchParams.get('token') }
        sessionStorage.setItem('osr-checkout-basket', JSON.stringify({ items, attempt, couponCode: coupon?.code, ...reference }))
      } catch {}
      window.location.href = url
    } catch {
      setPaymentRequestError(`We could not open ${isStripe ? 'card' : 'PayPal'} checkout. Please try again or contact us.`)
      setLoading(false)
    }
  }

  const handleSubmit = () => {
    // loading 是异步 state，快速双击可能在重渲染前进入两次；用 ref 同步挡住第二次提交。
    if (submittingRef.current || loading || couponLoading || !pricingReady || !validate()) return
    submittingRef.current = true
    const request = handlePayment()
    Promise.resolve(request).finally(() => { submittingRef.current = false })
  }

  const country = getCountry(form.country)
  const delivery = { form, errors, touched, onChange: handleChange, onBlur: handleBlur }

  return (
    <div className="checkout-page" style={{ paddingTop:100, background:'var(--cream)', minHeight:'100vh' }}>
      <div style={{ maxWidth:1200, margin:'0 auto', padding:'40px 60px 100px', display:'grid', gridTemplateColumns:'1fr 400px', gap:80, alignItems:'start' }} className="checkout-grid">

        {/* Left */}
        <div>
          <h1 className="checkout-title"><T>Checkout</T></h1>
          <div style={{maxWidth:210,marginBottom:18}}><LanguageSelect /></div>
          {paymentMessage && (
            <div role="alert" style={{ background:'#FEF2F2', border:'1px solid #FCA5A5', padding:'14px 16px', marginBottom:24, fontSize:13, color:'#B91C1C', lineHeight:1.6 }}>
              {paymentMessage}
            </div>
          )}
          <details className="checkout-mobile-summary">
            <summary style={{ padding: '14px 16px', cursor: 'pointer', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, color: 'var(--ink)' }}>
              <span><T>Order Summary</T> ({items.length})</span>
              <strong style={{ fontWeight: 500 }}>{pricingReady ? displayTotal : t('Calculating…')}</strong>
            </summary>
            <div style={{ padding: '0 16px 16px', borderTop: '1px solid var(--sand)' }}>
              {items.map((item, idx) => (
                <div key={item.skuId} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '10px 0', borderBottom: '1px solid var(--mist)', fontSize: 12 }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ color: 'var(--ink)' }}><ProductName id={item.productId} name={storefrontCopy(item.name)} /></div>
                    <div style={{ fontSize: 11, color: 'var(--osr-muted)' }}>{fabricCartItemDescription(item)} × {item.qty}{item.unit === 'm' ? 'm' : ''}</div>
                  </div>
                  <span style={{ color: 'var(--ink)', flexShrink: 0 }}>{!marketReady ? '…' : fmtSettled(settlement.lineSettlementMinors[idx])}</span>
                </div>
              ))}
              <div style={{ display: 'flex', justifyContent: 'space-between', paddingTop: 10, fontSize: 11 }}>
                <a href="#checkout-summary" className="checkout-text-link"><T>Promo code &amp; full breakdown</T></a>
                <button type="button" onClick={toggleCart} className="checkout-text-link" style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontSize: 11 }}><T>Edit basket</T></button>
              </div>
            </div>
          </details>
          <div className="checkout-steps" style={{ display:'flex', gap:32, marginBottom:48, borderBottom:'1px solid var(--sand)', paddingBottom:24 }}>
            {[['details','1. Your Details'],['payment','2. Payment']].map(([id, label]) => (
              <button type="button" key={id} disabled={step!=='payment' || id!=='details'} aria-current={step===id ? 'step' : undefined} onClick={() => { if (step==='payment' && id==='details') setStep('details') }}
                style={{ background:'none', border:0, borderBottom: step===id ? '1px solid currentColor' : '1px solid transparent', padding:0, minHeight:44, textAlign:'left', fontSize:11, letterSpacing:'0.2em', textTransform:'uppercase', color: step===id ? 'var(--ink)' : 'var(--deep)', cursor: step==='payment' && id==='details' ? 'pointer' : 'default' }}>
                <T>{label}</T>
              </button>
            ))}
          </div>

          {step === 'details' && (
            <>
              <h2 ref={stepHeading} tabIndex={-1} className="checkout-step-heading" style={{ fontFamily:'var(--font-display)', fontSize:28, fontWeight:300, marginBottom:32, color:'var(--ink)' }}><T>Contact & Delivery</T></h2>

              {/* 未登录提示 */}
              {!user && (
                <div className="checkout-signin" style={{ background:'var(--mist)', padding:'14px 18px', marginBottom:24, fontSize:12, color:'var(--taupe)', display:'flex', justifyContent:'space-between', alignItems:'center', gap:12, flexWrap:'wrap' }}>
                  <span><T>Have an account? Sign in to auto-fill your details.</T></span>
                  <Link href={`/login?next=/checkout`} className="checkout-text-link" style={{ fontSize:12, letterSpacing:'.06em' }}><T>Sign In</T></Link>
                </div>
              )}

              <div className="checkout-fields" style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:16, marginBottom:40 }}>
                {deliveryFields.map(({ id, label, half, ...attributes }) => (
                  <div key={id} style={{ gridColumn: half ? 'span 1' : 'span 2' }}>
                    <label htmlFor={`checkout-${id}`} className="input-label"><T>{label}</T></label>
                    <DeliveryInput id={id} delivery={delivery} {...attributes} />
                    {!errors[id] && touched[id] && <p style={{ fontSize:11, color:'#5a8a5a', marginTop:4 }}>✓</p>}
                  </div>
                ))}

                <div style={{ gridColumn:'span 1' }}>
                  <label htmlFor="checkout-postcode" className="input-label">{country.noPostcode ? 'Postcode (not required)' : t('Postcode — e.g. {example}',{ example:country.postcodeTip })}</label>
                  <DeliveryInput id="postcode" delivery={delivery} autoComplete="postal-code" disabled={country.noPostcode}
                    placeholder={country.noPostcode ? 'N/A' : country.postcodeTip} opacity={country.noPostcode ? 0.5 : 1} />
                </div>

                {country.adminAreaRequired && (
                  <div style={{ gridColumn:'span 2' }}>
                    <label htmlFor="checkout-adminArea1" className="input-label">
                      <T>{country.adminAreaLabel}</T> <span aria-hidden="true">*</span>
                    </label>
                    <DeliveryInput id="adminArea1" delivery={delivery} autoComplete="address-level1" required
                      placeholder={t('e.g. {example}', { example:country.adminAreaTip })} />
                  </div>
                )}

                <div style={{ gridColumn:'span 2' }}>
                  <label htmlFor="checkout-country" className="input-label"><T>Country</T></label>
                  <select id="checkout-country" name="country" autoComplete="country" className="input" value={form.country} onChange={e => handleCountryChange(e.target.value)}>
                    {closed && <option disabled value={form.country}>Choose another destination</option>}
                    {CONTINENTS.map(cont => (
                      <optgroup key={cont} label={cont}>
                        {COUNTRIES.filter(c => c.continent === cont && market.data?.rules[c.code]?.mode !== 'closed').map(c => <option key={c.code} value={c.code}>{lang === 'en' ? c.name : new Intl.DisplayNames([lang],{ type:'region' }).of(c.code)}</option>)}
                      </optgroup>
                    ))}
                  </select>
                </div>

                <div style={{ gridColumn:'span 2' }}>
                  <label htmlFor="checkout-phone" className="input-label"><T>Phone Number</T></label>
                  <div style={{ display:'flex', gap:8 }}>
                    <select aria-label="Telephone country calling code" name="dialCode" autoComplete="tel-country-code" value={form.dialCode} onChange={e => { handleChange('dialCode', e.target.value); setErrors(p => ({ ...p, phone: '' })) }}
                      style={{ width:150, padding:'12px 10px', background:'var(--cream)', border:'1px solid var(--warm)', fontFamily:'var(--font-body)', fontSize:13, color:'var(--ink)', minHeight:48, flexShrink:0 }}>
                      {DIAL_CODES.map(c => <option key={c.dialCode} value={c.dialCode}>{c.dialLabel || `${c.dialCode} ${c.name}`}</option>)}
                    </select>
                    <div style={{ flex:1, minWidth:0 }}>
                      <DeliveryInput id="phone" delivery={delivery} type="tel" placeholder={country.code === 'GB' ? 'e.g. 07700900123' : 'Phone number'} autoComplete="tel-national" required />
                    </div>
                  </div>
                  <p style={{ fontSize:11, color:'var(--osr-muted)', marginTop:6 }}><T>For courier delivery updates</T></p>
                </div>
              </div>
              {closed && <p role="alert">Delivery is unavailable to this address. Please select another country.</p>}
              {shippingFailed && !closed && <p role="alert" style={{ background:'#FEF2F2', border:'1px solid #FCA5A5', padding:'12px 14px', color:'#B91C1C', fontSize:12, lineHeight:1.6, marginBottom:12 }}>{shippingError}</p>}
              {shippingFailed && !closed ? (
                <button type="button" className="btn-primary" onClick={retryShipping}><T>Retry delivery charges</T></button>
              ) : (
                <button type="button" className="btn-primary" onClick={handleContinue} disabled={closed || couponLoading || continuing || !pricingReady} aria-busy={continuing}>{closed ? 'Delivery unavailable' : continuing ? 'Verifying…' : !pricingReady ? 'Loading delivery charges…' : t('Continue to Payment')}</button>
              )}
            </>
          )}

          {step === 'payment' && (
            <>
              <h2 ref={stepHeading} tabIndex={-1} className="checkout-step-heading" style={{ fontFamily:'var(--font-display)', fontSize:28, fontWeight:300, marginBottom:32, color:'var(--ink)' }}><T>Payment Method</T></h2>
              <div className="checkout-delivery-summary" style={{ background:'var(--mist)', padding:28, marginBottom:36, fontSize:13, color:'var(--deep)', lineHeight:1.7, borderRadius:0, boxShadow:'none' }}>
                <p style={{ fontSize:10, letterSpacing:'0.2em', textTransform:'uppercase', color:'var(--taupe)', marginBottom:8 }}><T>Delivering to</T></p>
                <p><strong style={{ fontWeight:400 }}>{form.firstName} {form.lastName}</strong></p>
                <p>{form.line1}{form.line2 ? `, ${form.line2}` : ''}, {form.city}{form.adminArea1 ? `, ${form.adminArea1}` : ''}{form.postcode ? `, ${form.postcode}` : ''}</p>
                <p>{country.name}</p>
                <p>{form.email} · {formatCheckoutPhone(splitCheckoutPhone(form.phone, form.dialCode, dialCodes)) || `${form.dialCode} ${form.phone}`}</p>
                <button type="button" className="checkout-edit" onClick={() => { setStockError(''); setPaymentRequestError(''); setStep('details') }} style={{ background:'none', border:'none', fontSize:11, color:'var(--gold)', letterSpacing:'0.12em', marginTop:8, cursor:'pointer' }}>Edit details</button>
              </div>

              <div style={{ display:'flex', flexDirection:'column', gap:12, marginBottom:36 }}>
                {PAYMENT_OPTIONS.map(opt => (
                  <label key={opt.id} className="checkout-payment-option" style={{ display:'flex', alignItems:'center', gap:16, border:`1px solid ${paymentMethod===opt.id ? 'var(--gold)' : 'var(--warm)'}`, background: paymentMethod===opt.id ? 'var(--mist)' : 'transparent', cursor:'pointer' }}>
                    <input type="radio" name="payment" value={opt.id} checked={paymentMethod===opt.id} onChange={() => setPaymentMethod(opt.id)} style={{ accentColor:'var(--gold)' }} />
                    <span style={{ fontSize:20 }}>{opt.icon}</span>
                    <div>
                      <p style={{ fontSize:13, color:'var(--ink)', marginBottom:3 }}><T>{opt.label}</T></p>
                      <p style={{ fontSize:11, color:'var(--taupe)' }}><T>{opt.sub}</T></p>
                    </div>
                  </label>
                ))}
              </div>

              {stockError && (
                <div role="alert" style={{ background:'#FEF2F2', border:'1px solid #FCA5A5', padding:'14px 16px', marginBottom:20, fontSize:13, color:'#B91C1C', lineHeight:1.6 }}>
                  <p style={{ marginBottom: 10 }}>{stockError} Please return to your basket and adjust before continuing.</p>
                  <button
                    type="button"
                    onClick={toggleCart}
                    style={{ background: 'none', border: '1px solid #B91C1C', color: '#B91C1C', padding: '8px 16px', minHeight: 40, fontSize: 11, letterSpacing: '.12em', textTransform: 'uppercase', cursor: 'pointer', fontFamily: 'var(--font-body)' }}
                  >
                    <T>Edit Basket</T>
                  </button>
                </div>
              )}
              {paymentRequestError && <p role="alert" style={{ background:'#FEF2F2', border:'1px solid #FCA5A5', padding:'14px 16px', color:'#B91C1C', fontSize:13, lineHeight:1.6, marginBottom:16 }}>{paymentRequestError}</p>}
              {pricingReady && settledCurrency !== 'GBP' && <p style={{ marginBottom: 12 }}>{t('You’ll be charged {amount} at checkout.', { amount: displayTotal })}</p>}
              {shippingFailed && !closed && <p role="alert" style={{ background:'#FEF2F2', border:'1px solid #FCA5A5', padding:'12px 14px', color:'#B91C1C', fontSize:12, lineHeight:1.6, marginBottom:12 }}>{shippingError}</p>}
              {shippingFailed && !closed ? (
                <button type="button" className="btn-primary" onClick={retryShipping}><T>Retry delivery charges</T></button>
              ) : (
                <button type="button" className="btn-primary" onClick={handleSubmit} disabled={couponLoading || loading || !pricingReady} aria-busy={loading}>
                  {loading ? 'Processing…' : !pricingReady ? 'Loading delivery charges…' : t('Place Order · {amount}',{ amount:displayTotal })}
                </button>
              )}
              <p style={{ fontSize:11, color:'var(--taupe)', textAlign:'center', marginTop:16, lineHeight:1.8 }}>
                <T>By placing your order you agree to our</T>{' '}
                <Link href="/terms" className="checkout-text-link"><T>Terms of Service</T></Link>{' '}<T>and</T>{' '}
                <Link href="/privacy" className="checkout-text-link"><T>Privacy Policy</T></Link>.
              </p>
            </>
          )}
        </div>

        {/* Right: Order Summary */}
        <div id="checkout-summary" className="checkout-summary" style={{ position:'sticky', top:120 }}>
          <div style={{ background:'var(--sand)', padding:28, borderRadius:0, boxShadow:'none' }}>
            <h3 style={{ fontFamily:'var(--font-display)', fontSize:22, fontWeight:300, marginBottom:24, color:'var(--ink)' }}><T>Order Summary</T></h3>
            <div style={{ display:'flex', flexDirection:'column', gap:16, marginBottom:24, paddingBottom:24, borderBottom:'1px solid var(--warm)' }}>
              {items.map((item, idx) => (
                <div key={item.skuId} style={{ display:'flex', gap:14 }}>
                  <div className="cart-item-img" style={{ width:52, height:52, background: item.colourHex || 'var(--warm)', position: 'relative' }}>
                    {item.image && <Image src={item.image} alt={storefrontCopy(item.name) || ''} fill sizes="52px" style={{ objectFit:'cover' }} />}
                    <span className="cart-badge">{item.qty}{item.unit || ''}</span>
                  </div>
                  <div style={{ flex:1 }}>
                    <p style={{ fontSize:13, color:'var(--ink)', marginBottom:4, fontFamily:'var(--font-display)', fontWeight:400 }}><ProductName id={item.productId} name={storefrontCopy(item.name)} /></p>
                    <p style={{ fontSize:11, color:'var(--deep)' }}>{fabricCartItemDescription(item)}</p>
                  </div>
                  <p style={{ fontFamily:'var(--font-display)', fontSize:16, color:'var(--deep)', flexShrink:0, whiteSpace:'nowrap' }}>{!marketReady ? '…' : fmtSettled(settlement.lineSettlementMinors[idx])}</p>
                </div>
              ))}
            </div>

            <div style={{ marginBottom:24 }}>
              <div style={{ display:'flex', gap:8 }}>
                <input type="text" id="checkout-coupon" translate="no" className="notranslate" disabled={couponLoading || continuing || loading} aria-label="Promo code" name="coupon" value={couponCode}
                  aria-invalid={!!couponError} aria-describedby={couponError ? 'checkout-coupon-error' : undefined}
                  onChange={e => { manualCoupon.current = true; clearWelcomeCode(); setCouponCode(e.target.value); setCouponError(''); setCoupon(null) }}
                  onKeyDown={e => e.key === 'Enter' && applyCoupon()}
                  placeholder={t("Promo code")}
                  style={{ flex:1, minWidth:0, minHeight:48, padding:'10px 12px', background:'var(--cream)', border:'1px solid var(--warm)', borderColor: couponError ? '#C0392B' : 'var(--warm)', fontSize:12, fontFamily:'var(--font-body)', color:'var(--ink)' }} />
                <button type="button" onClick={applyCoupon} disabled={couponLoading || continuing || loading} className="checkout-coupon-apply" aria-busy={couponLoading}
                  style={{ minHeight:48, minWidth:76, padding:'10px 16px', background:'var(--ink)', border:'none', color:'#fff', fontSize:11, letterSpacing:'.1em', cursor:'pointer', whiteSpace:'nowrap' }}>
                  {couponLoading ? '…' : t('Apply')}
                </button>
              </div>
              {couponError && <p id="checkout-coupon-error" role="alert" style={{ background:'#FEF2F2', border:'1px solid #FCA5A5', padding:'14px 16px', fontSize:11, color:'#B91C1C', marginTop:8, lineHeight:1.6 }}>{couponError}</p>}
              {coupon && (
                <p style={{ fontSize:11, color:'#1B5E20', marginTop:6 }}>
                  ✓ <bdi translate="no" className="notranslate" style={{overflowWrap:"anywhere"}}>{coupon.code}</bdi> applied{' '}
                  <button type="button" disabled={couponLoading || continuing || loading} onClick={removeCoupon}
                    style={{ background:'none', border:0, padding:0, color:'var(--gold)', fontSize:11, textDecoration:'underline', cursor:'pointer' }}>
                    <T>Remove</T>
                  </button>
                </p>
              )}
            </div>

            <div style={{ display:'flex', flexDirection:'column', gap:12 }}>
              <SummaryRow label={ukVatIncluded ? 'Subtotal (UK VAT included)' : 'Subtotal'} value={!marketReady ? '…' : fmtSettled(effectiveSubtotalMinor)} />
              {coupon && <SummaryRow label={<span translate="no" className="notranslate" style={{overflowWrap:"anywhere"}}>Promo: {coupon.code}</span>} value={!marketReady ? '…' : `-${fmtSettled(effectiveDiscountMinor)}`} highlight />}
              <SummaryRow
                label="Shipping"
                value={!pricingReady ? '—' : effectiveFreeShipping ? t('Free') : fmtSettled(effectiveShippingMinor)}
              />
              <div style={{ height:1, background:'var(--warm)', margin:'8px 0' }} />
              <SummaryRow label="Total" value={!pricingReady ? 'Calculating…' : displayTotal} bold />
              {pricingReady && (
                <p style={{ fontSize: 12, color: 'var(--osr-muted)', lineHeight: 1.6 }}>
                  {ukVatIncluded
                    ? (settledCurrency !== 'GBP'
                      ? t('UK VAT included · Charged in {currency}', { currency: settledCurrency })
                      : t('Includes 20% UK VAT'))
                    : (settledCurrency !== 'GBP'
                      ? t('Charged in {currency} · Local import duties or VAT may apply on delivery', { currency: settledCurrency })
                      : t('Local import duties or VAT may apply on delivery'))}
                </p>
              )}
              {shippingError && <p role="alert" style={{ background:'#FEF2F2', border:'1px solid #FCA5A5', padding:'14px 16px', color:'#B91C1C', fontSize:12, lineHeight:1.6 }}>{shippingError}</p>}
            </div>

            {!effectiveFreeShipping && shippingSettings?.freeShippingEnabled && effectiveAmountToFreeShippingMinor > 0 && (
              <div style={{ marginTop:20, padding:'12px 16px', background:'var(--cream)', fontSize:11, color:'var(--deep)' }}>
                {t('Add {amount} more for free shipping',{ amount:fmtSettled(effectiveAmountToFreeShippingMinor) })}
              </div>
            )}
          </div>
          <div style={{ display:'flex', justifyContent:'center', gap:32, marginTop:20 }}>
            {['🔒 Secure','↩ Returns policy applies'].map(t => (
              <span key={t} style={{ fontSize:10, color:'var(--deep)', letterSpacing:'0.08em' }}>{t}</span>
            ))}
          </div>
        </div>
      </div>

    </div>
  )
}

export default function CheckoutPage() {
  return (
    <Suspense fallback={<div style={{ paddingTop:160, textAlign:'center', minHeight:'70vh' }} />}>
      <CheckoutContent />
    </Suspense>
  )
}

function clearWelcomeCode() {
  try { sessionStorage.removeItem('osr-welcome-code') } catch {}
}

function SummaryRow({ label, value, bold, highlight }) {
  return (
    <div style={{ display:'flex', justifyContent:'space-between', gap:12, fontSize: bold ? 14 : 12, color: highlight ? '#2E7D32' : bold ? 'var(--ink)' : 'var(--taupe)' }}>
      <span style={{ letterSpacing:'0.04em', minWidth:0 }}>{typeof label === 'string' ? <T>{label}</T> : label}</span>
      <span style={{ flexShrink:0, fontFamily: bold ? 'var(--font-display)' : 'inherit', fontSize: bold ? 20 : 12 }}>{value}</span>
    </div>
  )
}
