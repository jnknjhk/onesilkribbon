'use client'
import { useState, useEffect, useRef, Suspense } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import Image from 'next/image'
import { useCart } from '@/lib/cart'
import { fabricCartItemDescription } from '@/lib/fabric'
import { useAuth } from '@osr/core/lib/auth'
import { formatGBP, calculateTotals, lineSubtotalPence, penceToGBP, shippingSettingsFromApi } from '@/lib/pricing'
import { accountRequest } from '@/lib/account-request'
import { mergeCheckoutAutofill } from '@/lib/checkout-autofill'
import { hasCheckoutTrunkZero, splitCheckoutPhone } from '@/lib/checkout-phone'
import { checkoutRequestKey, saveCheckoutDraft, takeCheckoutDraft } from '@/lib/checkout-browser'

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

// ─── Country Data ────────────────────────────────────────────────────────────
const COUNTRIES = [
  { code:'GB', name:'United Kingdom',  dialCode:'+44',  continent:'Popular',      postcodeReg:/^[A-Z]{1,2}[0-9][0-9A-Z]?\s*[0-9][A-Z]{2}$/i, postcodeTip:'SW1A 2AA',   phoneReg:/^[0-9]{10,11}$/, noPostcode:false },
  { code:'US', name:'United States',   dialCode:'+1',   continent:'Popular',      postcodeReg:/^[0-9]{5}(-[0-9]{4})?$/,                       postcodeTip:'10001',      phoneReg:/^[0-9]{10}$/,    noPostcode:false },
  { code:'CA', name:'Canada',          dialCode:'+1',   continent:'Popular',      postcodeReg:/^[A-Z][0-9][A-Z]\s*[0-9][A-Z][0-9]$/i,         postcodeTip:'K1A 0B1',    phoneReg:/^[0-9]{10}$/,    noPostcode:false },
  { code:'AU', name:'Australia',       dialCode:'+61',  continent:'Popular',      postcodeReg:/^[0-9]{4}$/,                                   postcodeTip:'2000',       phoneReg:/^[0-9]{9,10}$/,  noPostcode:false },
  { code:'DE', name:'Germany',         dialCode:'+49',  continent:'Europe',       postcodeReg:/^[0-9]{5}$/,                                   postcodeTip:'10115',      phoneReg:/^[0-9]{10,11}$/, noPostcode:false },
  { code:'FR', name:'France',          dialCode:'+33',  continent:'Europe',       postcodeReg:/^[0-9]{5}$/,                                   postcodeTip:'75001',      phoneReg:/^[0-9]{9,10}$/,  noPostcode:false },
  { code:'NL', name:'Netherlands',     dialCode:'+31',  continent:'Europe',       postcodeReg:/^[0-9]{4}\s*[A-Z]{2}$/i,                       postcodeTip:'1011 AB',    phoneReg:/^[0-9]{9,10}$/,  noPostcode:false },
  { code:'IT', name:'Italy',           dialCode:'+39',  continent:'Europe',       postcodeReg:/^[0-9]{5}$/,                                   postcodeTip:'00118',      phoneReg:/^[0-9]{9,11}$/,  noPostcode:false },
  { code:'ES', name:'Spain',           dialCode:'+34',  continent:'Europe',       postcodeReg:/^[0-9]{5}$/,                                   postcodeTip:'28001',      phoneReg:/^[0-9]{9}$/,     noPostcode:false },
  { code:'SE', name:'Sweden',          dialCode:'+46',  continent:'Europe',       postcodeReg:/^[0-9]{3}\s*[0-9]{2}$/,                        postcodeTip:'111 22',     phoneReg:/^[0-9]{9,10}$/,  noPostcode:false },
  { code:'BE', name:'Belgium',         dialCode:'+32',  continent:'Europe',       postcodeReg:/^[0-9]{4}$/,                                   postcodeTip:'1000',       phoneReg:/^[0-9]{8,10}$/,  noPostcode:false },
  { code:'AT', name:'Austria',         dialCode:'+43',  continent:'Europe',       postcodeReg:/^[0-9]{4}$/,                                   postcodeTip:'1010',       phoneReg:/^[0-9]{7,13}$/,  noPostcode:false },
  { code:'DK', name:'Denmark',         dialCode:'+45',  continent:'Europe',       postcodeReg:/^[0-9]{4}$/,                                   postcodeTip:'1050',       phoneReg:/^[0-9]{8}$/,     noPostcode:false },
  { code:'IE', name:'Ireland',         dialCode:'+353', continent:'Europe',       postcodeReg:/^(?:[A-Z][0-9]{2}|D6W)\s*[A-Z0-9]{4}$/i,               postcodeTip:'D01 F5P2',   phoneReg:/^[0-9]{9,10}$/,  noPostcode:false },
  { code:'CH', name:'Switzerland',     dialCode:'+41',  continent:'Europe',       postcodeReg:/^[0-9]{4}$/,                                   postcodeTip:'8001',       phoneReg:/^[0-9]{9,10}$/,  noPostcode:false },
  { code:'CN', name:'China',           dialCode:'+86',  continent:'Asia Pacific', postcodeReg:/^[0-9]{6}$/,                                   postcodeTip:'100000',     phoneReg:/^1[3-9][0-9]{9}$/,noPostcode:false },
  { code:'HK', name:'Hong Kong',       dialCode:'+852', continent:'Asia Pacific', postcodeReg:/^.*$/,                                         postcodeTip:'(none)',     phoneReg:/^[0-9]{8}$/,     noPostcode:true  },
  { code:'JP', name:'Japan',           dialCode:'+81',  continent:'Asia Pacific', postcodeReg:/^[0-9]{3}-[0-9]{4}$/,                          postcodeTip:'100-0001',   phoneReg:/^0[0-9]{9,10}$/, noPostcode:false },
  { code:'SG', name:'Singapore',       dialCode:'+65',  continent:'Asia Pacific', postcodeReg:/^[0-9]{6}$/,                                   postcodeTip:'018956',     phoneReg:/^[0-9]{8}$/,     noPostcode:false },
  { code:'AE', name:'UAE',             dialCode:'+971', continent:'Middle East',  postcodeReg:/^.*$/,                                         postcodeTip:'(none)',     phoneReg:/^0[0-9]{8,9}$/,  noPostcode:true  },
]
const CONTINENTS = ['Popular','Europe','Asia Pacific','Middle East']
const getCountry = code => COUNTRIES.find(c => c.code === code) || COUNTRIES[0]
const DIAL_CODES = [...new Map(COUNTRIES.map(c => [c.dialCode, c])).values()]
const dialCodes = DIAL_CODES.map(c => c.dialCode)
const validEmail = v => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim())

function Field({ id, label, type='text', half=false, autoComplete, value, error, touch, onChange, onBlur }) {
  return (
    <div style={{ gridColumn: half ? 'span 1' : 'span 2' }}>
      <label htmlFor={`checkout-${id}`} className="input-label">{label}</label>
      <input id={`checkout-${id}`} name={id} type={type} value={value} autoComplete={autoComplete} placeholder="" className="input"
        aria-invalid={!!error} aria-describedby={error ? `checkout-${id}-error` : undefined}
        onChange={e => onChange(id, e.target.value)} onBlur={() => onBlur(id)}
        style={{ borderColor: error ? '#C0392B' : touch && !error ? '#5a8a5a' : undefined }} />
      {error && <p id={`checkout-${id}-error`} role="alert" style={{ fontSize:11, color:'#C0392B', marginTop:4 }}>{error}</p>}
      {!error && touch && <p style={{ fontSize:11, color:'#5a8a5a', marginTop:4 }}>✓</p>}
    </div>
  )
}

function CheckoutContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const paymentError = searchParams.get('payment_error')
  const paymentMessage = paymentError && (Object.hasOwn(PAYMENT_ERROR_MESSAGES, paymentError)
    ? PAYMENT_ERROR_MESSAGES[paymentError] : PAYMENT_ERROR_MESSAGES.exception)
  const { items, getSubtotal, clearCart } = useCart()
  const { user } = useAuth()
  const subtotalValue = getSubtotal ? getSubtotal() : 0

  // ── 所有 state 必须在 useEffect 之前定义 ──────────────────────────────────
  const [form, setForm] = useState({
    email:'', firstName:'', lastName:'',
    line1:'', line2:'', city:'', postcode:'', country:'GB',
    dialCode:'+44', phone:'',
  })
  const [touched, setTouched] = useState({})
  const [errors, setErrors] = useState({})
  const [step, setStep] = useState('details')
  const [loading, setLoading] = useState(false)
  const [paymentMethod, setPaymentMethod] = useState('paypal')
  const [couponCode, setCouponCode] = useState('')
  const [coupon, setCoupon] = useState(null)
  const [couponError, setCouponError] = useState('')
  const [couponLoading, setCouponLoading] = useState(false)
  const [shippingSettings, setShippingSettings] = useState(null)
  const [shippingError, setShippingError] = useState('')
  const [paymentRequestError, setPaymentRequestError] = useState('')
  const prefilledUser = useRef(null)
  const editedFields = useRef(new Set())
  const stepHeading = useRef(null)
  const previousStep = useRef(step)
  const submittingRef = useRef(false)
  const fallbackRequest = useRef(null)
  const [continuing, setContinuing] = useState(false)
  const [stockError, setStockError] = useState('')
  const [updatedQuote, setUpdatedQuote] = useState(null)

  useEffect(() => {
    if (previousStep.current === step) return
    previousStep.current = step
    stepHeading.current?.focus({ preventScroll: true })
    stepHeading.current?.scrollIntoView({ block: 'start', behavior: 'instant' })
  }, [step])

  // ── 加载运费设置 ──────────────────────────────────────────────────────────
  useEffect(() => {
    const controller = new AbortController()
    let active = true
    const timeout = setTimeout(() => controller.abort(), 15000)
    fetch('/api/settings', { signal: controller.signal, cache: 'no-store' })
      .then(r => { if (!r.ok) throw new Error('Settings unavailable'); return r.json() })
      .then(data => { if (!controller.signal.aborted) setShippingSettings(shippingSettingsFromApi(data)) })
      .catch(() => { if (active) setShippingError('We could not load delivery charges. Please refresh this page before paying.') })
      .finally(() => clearTimeout(timeout))
    return () => { active = false; clearTimeout(timeout); controller.abort() }
  }, [])

  useEffect(() => {
    if (!paymentError) return
    try {
      const draft = takeCheckoutDraft()
      if (!draft) return
      for (const field of Object.keys(draft)) editedFields.current.add(field)
      setForm(prev => ({ ...prev, ...draft }))
    } catch {}
  }, [paymentError])

  // ── 登录用户自动预填默认地址 ──────────────────────────────────────────────
  useEffect(() => {
    if (!user || prefilledUser.current === user.id) return
    const controller = new AbortController()
    setForm(prev => mergeCheckoutAutofill(prev, { email: user.email }, editedFields.current))
    accountRequest('/api/user/addresses', user, { signal: controller.signal })
      .then(data => {
        if (controller.signal.aborted) return
        const addrs = data.addresses || []
        const def = addrs.find(a => a.is_default) || addrs[0]
        setForm(prev => mergeCheckoutAutofill(prev, {
          email: user.email, firstName: def?.first_name, lastName: def?.last_name,
          line1: def?.line1, line2: def?.line2, city: def?.city,
          postcode: def?.postcode, country: def?.country,
          ...(def?.phone ? splitCheckoutPhone(def.phone, getCountry(def.country).dialCode, dialCodes)
            : { dialCode: def?.country ? getCountry(def.country).dialCode : undefined }),
        }, editedFields.current))
      })
      .catch(() => {}) // Email is already filled; manual details remain usable.
      .finally(() => { if (!controller.signal.aborted) prefilledUser.current = user.id })
    return () => controller.abort()
  }, [user])

  if (items.length === 0) {
    return (
      <div style={{ paddingTop:160, textAlign:'center', minHeight:'70vh' }}>
        {paymentMessage && <p role="alert" style={{ color:'#B91C1C', marginBottom:20 }}>{paymentMessage}</p>}
        <h1 style={{ fontFamily:'var(--font-display)', fontSize:32, fontStyle:'italic', color:'var(--taupe)', marginBottom:32 }}>Your basket is empty</h1>
        <Link href="/collections" className="btn-primary" style={{ display:'inline-flex', width:'auto', padding:'16px 48px' }}>Continue Shopping</Link>
      </div>
    )
  }

  const handleCountryChange = code => {
    for (const field of ['country', 'dialCode', 'postcode']) editedFields.current.add(field)
    const c = getCountry(code)
    setForm(p => ({ ...p, country:code, dialCode:c.dialCode, postcode:'' }))
    setErrors(p => ({ ...p, postcode:'', phone:'' }))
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
    if (field === 'postcode') {
      if (c.noPostcode) err = ''
      else if (!value.trim()) err = 'Required'
      else if (!c.postcodeReg.test(value.trim())) err = `Invalid postcode — e.g. ${c.postcodeTip}`
    }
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
    const fields = ['email','firstName','lastName','line1','city','postcode','phone']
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
    if (!couponCode.trim()) return
    setCouponLoading(true); setCouponError('')
    try {
      const res = await fetch('/api/coupon', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ code:couponCode, items }) })
      const data = await res.json()
      if (data.valid) { setCoupon(data); setCouponError('') }
      else { setCouponError(data.error || 'Invalid promo code'); setCoupon(null) }
    } catch { setCouponError('Could not verify code') }
    setCouponLoading(false)
  }

  const discountAmount = coupon ? coupon.discountAmount : 0
  const quote = updatedQuote?.basket === items && updatedQuote.couponCode === (coupon?.code || '') ? updatedQuote : null
  const totals = quote?.totals || {
    ...calculateTotals(subtotalValue, shippingSettings, discountAmount),
    discount: discountAmount.toFixed(2),
    couponCode: coupon?.code || '',
  }

  const handleContinue = async () => {
    if (!shippingSettings) return
    if (!validate()) return
    setContinuing(true)
    // 重新验证优惠码，等待结果后再跳转，避免价格闪变
    if (coupon) {
      try {
        const res = await fetch('/api/coupon', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ code:coupon.code, items }) })
        const data = await res.json()
        if (!data.valid) {
          setCoupon(null)
          setCouponError('Promo code is no longer valid')
        } else {
          setCoupon(data) // 用最新折扣金额更新
        }
      } catch {}
    }
    setContinuing(false)
    setStep('payment')
  }

  const showNewQuote = data => {
    setUpdatedQuote({ basket: items, couponCode: coupon?.code || '', totals: data.totals, lineItems: data.lineItems })
    setPaymentRequestError(data.error)
  }

  const preparePaymentRequest = async () => {
    const contact = splitCheckoutPhone(form.phone, form.dialCode, dialCodes)
    const data = { items, form: { ...form, ...contact }, totals, coupon }
    const material = JSON.stringify([paymentMethod, user?.id, data])
    let attempt
    try { attempt = await checkoutRequestKey(material) }
    catch {
      if (fallbackRequest.current?.material !== material) {
        fallbackRequest.current = { material, requestKey: crypto.randomUUID() }
      }
      attempt = { requestKey: fallbackRequest.current.requestKey }
    }
    return { body: JSON.stringify({ ...data, requestKey: attempt.requestKey }), attempt }
  }

  const handlePayPalPayment = async () => {
    setLoading(true); setStockError(''); setPaymentRequestError('')
    try {
      const headers = { 'Content-Type':'application/json' }
      const { body, attempt } = await preparePaymentRequest()
      if (user?.accessToken) headers.Authorization = `Bearer ${user.accessToken}`
      const res = await fetch('/api/paypal/create-order', { method:'POST', headers, body })
      if (res.status === 400 || res.status === 409) {
        const data = await res.json()
        if (data.code === 'checkout_price_changed') showNewQuote(data)
        else if (res.status === 400 || data.code?.startsWith('checkout_')) setPaymentRequestError(data.error)
        else setStockError(data.error || 'Some items are no longer available.')
        setLoading(false)
        return
      }
      if (!res.ok) throw new Error('Checkout unavailable')
      const { approvalUrl, checkoutToken } = await res.json()
      if (approvalUrl) {
        try { saveCheckoutDraft(form) } catch {}
        try { sessionStorage.setItem('osr-checkout-basket', JSON.stringify({ items, attempt, token: checkoutToken || new URL(approvalUrl).searchParams.get('token') })) } catch {}
        window.location.href = approvalUrl
      }
      else throw new Error('Checkout link unavailable')
    } catch {
      setPaymentRequestError('We could not open PayPal checkout. Please try again or contact us.')
      setLoading(false)
    }
  }

  const handleStripePayment = async () => {
    setLoading(true); setStockError(''); setPaymentRequestError('')
    try {
      const headers = { 'Content-Type':'application/json' }
      const { body, attempt } = await preparePaymentRequest()
      if (user?.accessToken) headers.Authorization = `Bearer ${user.accessToken}`
      const res = await fetch('/api/stripe/create-checkout-session', { method:'POST', headers, body })
      if (res.status === 400 || res.status === 409) {
        const data = await res.json()
        if (data.code === 'checkout_price_changed') showNewQuote(data)
        else if (res.status === 400 || data.code?.startsWith('checkout_')) setPaymentRequestError(data.error)
        else setStockError(data.error || 'Some items are no longer available.')
        setLoading(false)
        return
      }
      if (!res.ok) throw new Error('Checkout unavailable')
      const { url, sessionId } = await res.json()
      if (url) {
        try { saveCheckoutDraft(form) } catch {}
        try { sessionStorage.setItem('osr-checkout-basket', JSON.stringify({ items, attempt, sessionId: sessionId || new URL(url).pathname.split('/').pop() })) } catch {}
        window.location.href = url
      }
      else throw new Error('Checkout link unavailable')
    } catch {
      setPaymentRequestError('We could not open card checkout. Please try again or contact us.')
      setLoading(false)
    }
  }

  const handleSubmit = () => {
    // loading 是异步 state，快速双击可能在重渲染前进入两次；用 ref 同步挡住第二次提交。
    if (submittingRef.current || loading || !shippingSettings || !validate()) return
    submittingRef.current = true
    const request = paymentMethod === 'stripe' ? handleStripePayment() : handlePayPalPayment()
    Promise.resolve(request).finally(() => { submittingRef.current = false })
  }

  const country = getCountry(form.country)

  return (
    <div className="checkout-page" style={{ paddingTop:100, background:'var(--cream)', minHeight:'100vh' }}>
      <div style={{ maxWidth:1200, margin:'0 auto', padding:'40px 60px 100px', display:'grid', gridTemplateColumns:'1fr 400px', gap:80, alignItems:'start' }} className="checkout-grid">

        {/* Left */}
        <div>
          <h1 className="checkout-title">Checkout</h1>
          {paymentMessage && (
            <div role="alert" style={{ background:'#FEF2F2', border:'1px solid #FCA5A5', padding:'14px 16px', marginBottom:24, fontSize:13, color:'#B91C1C', lineHeight:1.6 }}>
              {paymentMessage}
            </div>
          )}
          <a className="checkout-summary-link" href="#checkout-summary">View order summary · {shippingSettings ? formatGBP(totals.total) : 'Calculating…'}</a>
          <div className="checkout-steps" style={{ display:'flex', gap:32, marginBottom:48, borderBottom:'1px solid var(--sand)', paddingBottom:24 }}>
            {[['details','1. Your Details'],['payment','2. Payment']].map(([id, label]) => (
              <button type="button" key={id} disabled={step!=='payment' || id!=='details'} aria-current={step===id ? 'step' : undefined} onClick={() => { if (step==='payment' && id==='details') setStep('details') }}
                style={{ background:'none', border:0, padding:0, minHeight:44, textAlign:'left', fontSize:11, letterSpacing:'0.2em', textTransform:'uppercase', color: step===id ? 'var(--ink)' : 'var(--taupe)', cursor: step==='payment' && id==='details' ? 'pointer' : 'default' }}>
                {label}
              </button>
            ))}
          </div>

          {step === 'details' && (
            <>
              <h2 ref={stepHeading} tabIndex={-1} className="checkout-step-heading" style={{ fontFamily:'var(--font-display)', fontSize:28, fontWeight:300, marginBottom:32, color:'var(--ink)' }}>Contact & Delivery</h2>

              {/* 未登录提示 */}
              {!user && (
                <div className="checkout-signin" style={{ background:'var(--mist)', padding:'14px 18px', marginBottom:24, fontSize:12, color:'var(--taupe)', display:'flex', justifyContent:'space-between', alignItems:'center', gap:12, flexWrap:'wrap' }}>
                  <span>Have an account? Sign in to auto-fill your details.</span>
                  <Link href={`/login?next=/checkout`} style={{ color:'var(--gold)', fontSize:12, letterSpacing:'.06em' }}>Sign In</Link>
                </div>
              )}

              <div className="checkout-fields" style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:16, marginBottom:40 }}>
                <Field id="email" label="Email Address" type="email" autoComplete="email" value={form.email} error={errors.email} touch={touched.email} onChange={handleChange} onBlur={handleBlur} />
                <Field id="firstName" label="First Name" half autoComplete="given-name" value={form.firstName} error={errors.firstName} touch={touched.firstName} onChange={handleChange} onBlur={handleBlur} />
                <Field id="lastName" label="Last Name" half autoComplete="family-name" value={form.lastName} error={errors.lastName} touch={touched.lastName} onChange={handleChange} onBlur={handleBlur} />
                <Field id="line1" label="Address Line 1" autoComplete="address-line1" value={form.line1} error={errors.line1} touch={touched.line1} onChange={handleChange} onBlur={handleBlur} />
                <Field id="line2" label="Address Line 2 (optional)" autoComplete="address-line2" value={form.line2} error={errors.line2} touch={touched.line2} onChange={handleChange} onBlur={handleBlur} />
                <Field id="city" label="City / Town" half autoComplete="address-level2" value={form.city} error={errors.city} touch={touched.city} onChange={handleChange} onBlur={handleBlur} />

                <div style={{ gridColumn:'span 1' }}>
                  <label htmlFor="checkout-postcode" className="input-label">{country.noPostcode ? 'Postcode (not required)' : `Postcode — e.g. ${country.postcodeTip}`}</label>
                  <input id="checkout-postcode" name="postcode" autoComplete="postal-code" aria-invalid={!!errors.postcode} aria-describedby={errors.postcode ? 'checkout-postcode-error' : undefined} type="text" value={form.postcode} className="input" disabled={country.noPostcode}
                    placeholder={country.noPostcode ? 'N/A' : country.postcodeTip}
                    onChange={e => handleChange('postcode', e.target.value)} onBlur={() => handleBlur('postcode')}
                    style={{ borderColor: errors.postcode ? '#C0392B' : touched.postcode && !errors.postcode ? '#5a8a5a' : undefined, opacity: country.noPostcode ? 0.5 : 1 }} />
                  {errors.postcode && <p id="checkout-postcode-error" role="alert" style={{ fontSize:11, color:'#C0392B', marginTop:4 }}>{errors.postcode}</p>}
                </div>

                <div style={{ gridColumn:'span 2' }}>
                  <label htmlFor="checkout-country" className="input-label">Country</label>
                  <select id="checkout-country" name="country" autoComplete="country" className="input" value={form.country} onChange={e => handleCountryChange(e.target.value)}>
                    {CONTINENTS.map(cont => (
                      <optgroup key={cont} label={cont}>
                        {COUNTRIES.filter(c => c.continent === cont).map(c => <option key={c.code} value={c.code}>{c.name}</option>)}
                      </optgroup>
                    ))}
                  </select>
                </div>

                <div style={{ gridColumn:'span 2' }}>
                  <label htmlFor="checkout-phone" className="input-label">Phone Number</label>
                  <div style={{ display:'flex', gap:8 }}>
                    <select aria-label="Telephone country calling code" name="dialCode" autoComplete="tel-country-code" value={form.dialCode} onChange={e => handleChange('dialCode', e.target.value)}
                      style={{ width:120, padding:'12px 10px', background:'var(--cream)', border:'1px solid var(--warm)', fontFamily:'var(--font-body)', fontSize:13, color:'var(--ink)', outline:'none', flexShrink:0 }}>
                      {DIAL_CODES.map(c => <option key={c.dialCode} value={c.dialCode}>{c.dialCode} {c.name}</option>)}
                    </select>
                    <div style={{ flex:1, minWidth:0 }}>
                      <input id="checkout-phone" name="phone" aria-invalid={!!errors.phone} aria-describedby={errors.phone ? 'checkout-phone-error' : undefined} type="tel" value={form.phone} className="input" placeholder="e.g. 07700900123" autoComplete="tel-national"
                        onChange={e => handleChange('phone', e.target.value)} onBlur={() => handleBlur('phone')}
                        style={{ borderColor: errors.phone ? '#C0392B' : touched.phone && !errors.phone ? '#5a8a5a' : undefined }} />
                      {errors.phone && <p id="checkout-phone-error" role="alert" style={{ fontSize:11, color:'#C0392B', marginTop:4 }}>{errors.phone}</p>}
                    </div>
                  </div>
                </div>
              </div>
              <button className="btn-primary" onClick={handleContinue} disabled={continuing || !shippingSettings}>{continuing ? 'Verifying…' : !shippingSettings ? 'Loading delivery charges…' : 'Continue to Payment'}</button>
            </>
          )}

          {step === 'payment' && (
            <>
              <h2 ref={stepHeading} tabIndex={-1} className="checkout-step-heading" style={{ fontFamily:'var(--font-display)', fontSize:28, fontWeight:300, marginBottom:32, color:'var(--ink)' }}>Payment Method</h2>
              <div style={{ background:'var(--mist)', padding:24, marginBottom:36, fontSize:13, color:'var(--deep)', lineHeight:1.7 }}>
                <p style={{ fontSize:10, letterSpacing:'0.2em', textTransform:'uppercase', color:'var(--taupe)', marginBottom:8 }}>Delivering to</p>
                <p><strong style={{ fontWeight:400 }}>{form.firstName} {form.lastName}</strong></p>
                <p>{form.line1}{form.line2 ? `, ${form.line2}` : ''}, {form.city}{form.postcode ? `, ${form.postcode}` : ''}</p>
                <p>{country.name}</p>
                <p>{form.email} · {form.dialCode} {form.phone}</p>
                <button className="checkout-edit" onClick={() => setStep('details')} style={{ background:'none', border:'none', fontSize:11, color:'var(--gold)', letterSpacing:'0.12em', marginTop:8, cursor:'pointer' }}>Edit details</button>
              </div>

              <div style={{ display:'flex', flexDirection:'column', gap:12, marginBottom:36 }}>
                {[
                  { id:'paypal', label:'PayPal', sub:'Pay with your PayPal account or card', icon:'🅿' },
                  { id:'stripe', label:'Pay by Card', sub:'Visa, Mastercard, Amex, Apple Pay, Google Pay', icon:'💳' },
                ].map(opt => (
                  <label key={opt.id} style={{ display:'flex', alignItems:'center', gap:16, padding:20, border:`1px solid ${paymentMethod===opt.id ? 'var(--gold)' : 'var(--warm)'}`, background: paymentMethod===opt.id ? 'var(--mist)' : 'transparent', cursor:'pointer' }}>
                    <input type="radio" name="payment" value={opt.id} checked={paymentMethod===opt.id} onChange={() => setPaymentMethod(opt.id)} style={{ accentColor:'var(--gold)' }} />
                    <span style={{ fontSize:20 }}>{opt.icon}</span>
                    <div>
                      <p style={{ fontSize:13, color:'var(--ink)', marginBottom:3 }}>{opt.label}</p>
                      <p style={{ fontSize:11, color:'var(--taupe)' }}>{opt.sub}</p>
                    </div>
                  </label>
                ))}
              </div>

              {stockError && (
                <div style={{ background:'#FEF2F2', border:'1px solid #FCA5A5', padding:'14px 16px', marginBottom:20, fontSize:13, color:'#B91C1C', lineHeight:1.6 }}>
                  {stockError} Please return to your basket and adjust before continuing.
                </div>
              )}
              {paymentRequestError && <p role="alert" style={{ color: '#C0392B', fontSize: 13, marginBottom: 16 }}>{paymentRequestError}</p>}
              <button className="btn-primary" onClick={handleSubmit} disabled={loading || !shippingSettings}>
                {loading ? 'Processing…' : !shippingSettings ? 'Loading delivery charges…' : `Place Order · ${formatGBP(totals.total)}`}
              </button>
              <p style={{ fontSize:11, color:'var(--taupe)', textAlign:'center', marginTop:16, lineHeight:1.8 }}>
                By placing your order you agree to our{' '}
                <Link href="/terms" style={{ color:'var(--gold)' }}>Terms of Service</Link>{' '}and{' '}
                <Link href="/privacy" style={{ color:'var(--gold)' }}>Privacy Policy</Link>.
              </p>
            </>
          )}
        </div>

        {/* Right: Order Summary */}
        <div id="checkout-summary" className="checkout-summary" style={{ position:'sticky', top:120 }}>
          <div style={{ background:'var(--sand)', padding:36 }}>
            <h3 style={{ fontFamily:'var(--font-display)', fontSize:22, fontWeight:300, marginBottom:28, color:'var(--ink)' }}>Order Summary</h3>
            <div style={{ display:'flex', flexDirection:'column', gap:16, marginBottom:28, paddingBottom:28, borderBottom:'1px solid var(--warm)' }}>
              {items.map(item => (
                <div key={item.skuId} style={{ display:'flex', gap:14 }}>
                  <div className="cart-item-img" style={{ width:52, height:52, background: item.colourHex || 'var(--warm)', position: 'relative' }}>
                    {item.image && <Image src={item.image} alt={item.name || ''} fill sizes="52px" style={{ objectFit:'cover' }} />}
                    <span className="cart-badge">{item.qty}{item.unit || ''}</span>
                  </div>
                  <div style={{ flex:1 }}>
                    <p style={{ fontSize:13, color:'var(--ink)', marginBottom:4, fontFamily:'var(--font-display)', fontWeight:400 }}>{item.name}</p>
                    <p style={{ fontSize:11, color:'var(--taupe)' }}>{fabricCartItemDescription(item)}</p>
                  </div>
                  <p style={{ fontFamily:'var(--font-display)', fontSize:16, color:'var(--deep)' }}>{formatGBP(penceToGBP(lineSubtotalPence({
                    price: quote?.lineItems.find(line => line.skuId === item.skuId)?.price ?? item.price, qty: item.qty,
                  })))}</p>
                </div>
              ))}
            </div>

            <div style={{ marginBottom:20 }}>
              <div style={{ display:'flex', gap:8 }}>
                <input type="text" aria-label="Promo code" name="coupon" value={couponCode}
                  onChange={e => { setCouponCode(e.target.value); setCouponError(''); setCoupon(null) }}
                  onKeyDown={e => e.key === 'Enter' && applyCoupon()}
                  placeholder="Promo code"
                  style={{ flex:1, minWidth:0, minHeight:44, padding:'10px 12px', background:'var(--cream)', border:'1px solid var(--warm)', fontSize:12, fontFamily:'var(--font-body)', color:'var(--ink)', outline:'none' }} />
                <button onClick={applyCoupon} disabled={couponLoading}
                  style={{ minHeight:44, padding:'10px 16px', background:'var(--ink)', border:'none', color:'#fff', fontSize:11, letterSpacing:'.1em', cursor:'pointer', whiteSpace:'nowrap' }}>
                  {couponLoading ? '…' : 'Apply'}
                </button>
              </div>
              {couponError && <p style={{ fontSize:11, color:'#C0392B', marginTop:6 }}>{couponError}</p>}
              {coupon && <p style={{ fontSize:11, color:'#2E7D32', marginTop:6 }}>✓ {coupon.description || coupon.code} applied</p>}
            </div>

            <div style={{ display:'flex', flexDirection:'column', gap:10 }}>
              <SummaryRow label="Subtotal (tax included)" value={formatGBP(totals.subtotal)} />
              {coupon && <SummaryRow label={`Promo: ${coupon.code}`} value={`-${formatGBP(totals.discount)}`} highlight />}
              <SummaryRow
                label="Shipping"
                value={!shippingSettings ? '—' : totals.freeShipping ? 'Free' : formatGBP(totals.shipping)}
              />
              <div style={{ height:1, background:'var(--warm)', margin:'8px 0' }} />
              <SummaryRow label="Total" value={!shippingSettings ? 'Calculating…' : formatGBP(totals.total)} bold />
              {shippingError && <p role="alert" style={{ color: '#C0392B', fontSize: 12, lineHeight: 1.6 }}>{shippingError}</p>}
            </div>

            {!totals.freeShipping && shippingSettings?.freeShippingEnabled && (
              <div style={{ marginTop:20, padding:'12px 16px', background:'var(--cream)', fontSize:11, color:'var(--taupe)' }}>
                Add {formatGBP(totals.amountToFreeShipping)} more for free shipping
              </div>
            )}
          </div>
          <div style={{ display:'flex', justifyContent:'center', gap:32, marginTop:20 }}>
            {['🔒 Secure','↩ Returns policy applies'].map(t => (
              <span key={t} style={{ fontSize:10, color:'var(--taupe)', letterSpacing:'0.08em' }}>{t}</span>
            ))}
          </div>
        </div>
      </div>
      <style dangerouslySetInnerHTML={{ __html: `
        .checkout-grid > *, .checkout-fields > * { min-width: 0; }
        .checkout-summary-link { display: none; }
        .checkout-title { font: 300 clamp(28px, 4vw, 40px) var(--font-display); margin-bottom: 20px; }
        .checkout-edit { min-height: 44px; }
        .checkout-step-heading { scroll-margin-top: 92px; }
        .checkout-summary { scroll-margin-top: 88px; overflow-wrap: anywhere; }
        .checkout-summary input { overflow-wrap: normal; }
        @media(max-width:960px){
          .checkout-grid{grid-template-columns:minmax(0,1fr) !important;gap:40px !important}
          .checkout-summary { position: static !important; }
          .checkout-summary-link { display: flex; align-items: center; min-height: 44px; margin-bottom: 20px; font-size: 13px; color: var(--deep); text-decoration: underline; text-underline-offset: 4px; }
        }
        @media(max-width:600px){
          .checkout-page { padding-top: 76px !important; }
          .checkout-grid{padding:16px 20px 48px !important}
          .checkout-fields { grid-template-columns: minmax(0,1fr) !important; gap: 20px !important; }
          .checkout-fields > * { grid-column: 1 / -1 !important; }
          .checkout-steps { gap: 20px !important; margin-bottom: 28px !important; }
          .checkout-steps button { font-size: 10px !important; letter-spacing: .12em !important; }
          .checkout-signin a { display: inline-flex; align-items: center; min-height: 44px; white-space: nowrap; }
          .checkout-summary > div:first-child { padding: 24px 20px !important; }
        }
        .cart-item-img { position:relative; overflow:hidden; flex-shrink:0; }
        .cart-badge { position:absolute; top:2px; right:2px; background:var(--deep); color:#fff; min-width:18px; padding:0 4px; height:18px; border-radius:50%; font-size:10px; display:flex; align-items:center; justify-content:center; z-index:1; }
      ` }} />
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

function SummaryRow({ label, value, bold, highlight }) {
  return (
    <div style={{ display:'flex', justifyContent:'space-between', gap:12, fontSize: bold ? 14 : 12, color: highlight ? '#2E7D32' : bold ? 'var(--ink)' : 'var(--taupe)' }}>
      <span style={{ letterSpacing:'0.04em', minWidth:0 }}>{label}</span>
      <span style={{ flexShrink:0, fontFamily: bold ? 'var(--font-display)' : 'inherit', fontSize: bold ? 20 : 12 }}>{value}</span>
    </div>
  )
}
