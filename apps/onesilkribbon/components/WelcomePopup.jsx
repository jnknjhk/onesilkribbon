'use client'
import { T, useLanguage } from '@/components/Language'
import { useState, useEffect, useRef, useCallback } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import { subscribeEmail, isValidEmail } from '@osr/core/lib/client/subscribe'
import { useBodyScrollLock } from '@/lib/use-body-scroll-lock'
import { loopTabFocus } from '@/lib/loop-tab-focus'
import { targets } from '@/lib/languages'

const STORAGE_KEY = 'osr_popup'

export default function WelcomePopup() {
  const [show, setShow]           = useState(false)
  const [step, setStep]           = useState('form')
  const [email, setEmail]         = useState('')
  const [loading, setLoading]     = useState(false)
  const [error, setError]         = useState('')
  const [couponCode, setCouponCode] = useState('')
  const pathname                  = usePathname()
  const searchParams              = useSearchParams()
  const dialogRef = useRef(null)
  const submitting = useRef(false)
  useBodyScrollLock(show)

  const handleClose = useCallback(() => {
    setShow(false)
    const expires = Date.now() + 7 * 24 * 60 * 60 * 1000
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ dismissed: true, expires })) } catch {}
  }, [])

  useEffect(() => {
    const verified = searchParams.get('verified')
    const hash = new URLSearchParams(window.location?.hash?.slice(1))
    const promo = hash.get('osr-promo')
    const candidate = promo || (verified === 'success' && searchParams.get('code'))
    const code = /^(OSR-[A-HJKMNP-Z2-9]{8}|WELCOME-[A-F0-9]{32})$/i.test(candidate) ? candidate.toUpperCase() : ''
    if (code) {
      try { sessionStorage.setItem('osr-welcome-code', code) } catch {}
      if (promo && !verified) window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
    }
    // Older confirmation links may carry a custom code. Display it without auto-applying.
    const displayCode = code || (!promo && searchParams.get('code')?.slice(0,100))
    if (verified === 'success' && displayCode) {
      setCouponCode(displayCode)
      setStep('success')
      setShow(true)
      window.history.replaceState({}, '', '/')
    } else if (verified === 'already') {
      setStep('already')
      setShow(true)
      window.history.replaceState({}, '', '/')
    } else if (verified === 'expired') {
      setStep('expired')
      setShow(true)
      window.history.replaceState({}, '', '/')
    } else if (verified === 'invalid' || verified === 'error') {
      setStep('invalid')
      setShow(true)
      window.history.replaceState({}, '', '/')
    }
  }, [searchParams])

  useEffect(() => {
    if (pathname !== '/' && !targets.some(code => pathname === '/' + code)) return
    const verified = searchParams.get('verified')
    if (verified) return
    let stored
    try { stored = localStorage.getItem(STORAGE_KEY) } catch { return }
    if (stored) {
      try {
        const data = JSON.parse(stored)
        if (data === 'purchased' || data?.purchased) return
        if (data?.dismissed && data?.expires && Date.now() < data.expires) return
      } catch {
        // legacy string value
        if (stored === 'purchased') return
      }
    }
    let fromInternal
    try { fromInternal = sessionStorage.getItem('osr_internal') } catch { return }
    if (fromInternal) return
    // Let phone-sized visitors reach the page without a promotional
    // interstitial. Wider screens, including large touch laptops, receive the
    // timed offer; the homepage button can still open this dialog by choice.
    if (window.matchMedia('(max-width: 900px)').matches) return
    const timer = setTimeout(() => setShow(true), 3000)
    return () => clearTimeout(timer)
  }, [pathname, searchParams])

  useEffect(() => {
    try { sessionStorage.setItem('osr_internal', '1') } catch {}
  }, [pathname])

  useEffect(() => {
    const nav = performance.getEntriesByType('navigation')[0]
    if (nav && (nav.type === 'navigate' || nav.type === 'reload')) {
      const ref = document.referrer
      try {
        const isExternal = !ref || new URL(ref).origin !== window.location.origin
        if (isExternal) sessionStorage.removeItem('osr_internal')
      } catch {}
    }
  }, [])

  // Keep keyboard focus inside the visible offer; shared locking preserves
  // the basket/menu lock when this dialog closes.
  useEffect(() => {
    if (!show) return
    const previous = document.activeElement
    const controls = () => [...(dialogRef.current?.querySelectorAll('button:not([disabled]), input:not([disabled]), a[href]') || [])]
    controls()[0]?.focus({ preventScroll: true })
    const onKeyDown = event => {
      if (event.key === 'Escape') { event.stopImmediatePropagation(); handleClose() }
      if (event.key !== 'Tab') return
      // The basket also traps Tab. As the top dialog, do not let its lower
      // listener take focus back after this handler has selected our control.
      event.stopImmediatePropagation()
      loopTabFocus(event, controls(), document.activeElement, active => dialogRef.current?.contains(active))
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
      if (previous?.isConnected) previous.focus({ preventScroll: true })
    }
  }, [show, step, handleClose])

  useEffect(() => {
    const openOffer = () => { setStep('form'); setError(''); setShow(true) }
    window.addEventListener('osr:welcome-open', openOffer)
    return () => window.removeEventListener('osr:welcome-open', openOffer)
  }, [])

  const handleSubmit = async () => {
    if (submitting.current) return
    if (!isValidEmail(email)) {
      setError('Please enter a valid email address')
      return
    }
    submitting.current = true
    setLoading(true); setError('')
    try {
      const result = await subscribeEmail(email, 'welcome_popup')
      if (result.ok) setStep('sent')
      else setError('We could not subscribe right now. Please try again.')
    } catch { setError('We could not subscribe right now. Please try again.') }
    finally { submitting.current = false; setLoading(false) }
  }

  if (!show) return null

  return (
    <>
      <div onClick={handleClose} style={{
        position:'fixed',inset:0,background:'rgba(28,23,20,0.6)',
        zIndex:1000,backdropFilter:'blur(4px)',animation:'fadeIn 0.3s ease',
      }}/>

      <div ref={dialogRef} className="welcome-popup" role="dialog" aria-modal="true" aria-label="One Silk Ribbon welcome offer" style={{
        position:'fixed',
        zIndex:1001,
        background:'var(--cream)',
        overflowX:'hidden',
        animation:'slideUp 0.4s cubic-bezier(0.25,0.46,0.45,0.94)',
      }}>

        {/* Left panel — only on form step and desktop */}
        {step === 'form' && (
          <div className="popup-left" style={{
            background:'var(--ink)',padding:'48px 32px',
            display:'flex',flexDirection:'column',justifyContent:'center',alignItems:'center',textAlign:'center',
          }}>
            <p style={{fontSize:10,letterSpacing:'0.3em',textTransform:'uppercase',color:'var(--gold)',marginBottom:24}}>One Silk Ribbon</p>
            <p style={{fontFamily:'var(--font-display)',fontSize:42,fontStyle:'italic',color:'var(--cream)',lineHeight:1.1,fontWeight:300,margin:'0 0 24px'}}><T>10%</T><br/><T>off</T></p>
            <p style={{fontSize:11,color:'#9A8878',lineHeight:1.8,letterSpacing:'0.05em'}}><T>your first order</T></p>
            <div style={{width:32,height:1,background:'var(--gold)',margin:'24px auto'}}/>
            <p style={{fontSize:10,color:'#6a5a4a',lineHeight:1.8,letterSpacing:'0.05em'}}><T>Handcrafted mulberry silk ribbons, made with love</T></p>
          </div>
        )}

        {/* Right / Main panel */}
        <div aria-live={step !== 'form' ? 'polite' : undefined} style={{padding:'40px 28px',position:'relative',textAlign: step !== 'form' ? 'center' : 'left', display:'flex', flexDirection:'column', justifyContent:'center'}}>
          <CloseOfferButton onClick={handleClose} />

          {/* FORM */}
          {step === 'form' && <>
            {/* Mobile-only badge */}
            <div className="popup-mobile-badge">
              <span style={{fontFamily:'var(--font-display)',fontSize:28,fontStyle:'italic',color:'var(--gold)',fontWeight:300}}><T>10% off</T></span>
              <span style={{fontSize:11,color:'var(--taupe)',letterSpacing:'0.05em'}}>&nbsp;<T>your first order</T></span>
            </div>
            <p style={{fontFamily:'var(--font-display)',fontSize:22,fontWeight:300,color:'var(--ink)',marginBottom:8}}><T>Welcome</T></p>
            <p style={{fontSize:12,color:'var(--taupe)',lineHeight:1.8,marginBottom:28}}>
              <T>Join our community and receive an exclusive discount on your first order.</T>
            </p>
            <div style={{marginBottom:12}}>
              <label htmlFor="welcome-email" style={{fontSize:10,letterSpacing:'0.15em',textTransform:'uppercase',color:'var(--taupe)',display:'block',marginBottom:8}}><T>Email Address</T></label>
              <input id="welcome-email" name="email" autoComplete="email" aria-invalid={!!error} aria-describedby={error ? 'welcome-email-error' : undefined} type="email" value={email}
                onChange={e => { setEmail(e.target.value); setError('') }}
                onKeyDown={e => e.key === 'Enter' && handleSubmit()}
                placeholder="your@email.com"
                style={{width:'100%',padding:'14px',boxSizing:'border-box',background:'#fff',border:'1px solid var(--warm)',fontFamily:'var(--font-body)',fontSize:16,color:'var(--ink)',borderRadius:0,WebkitAppearance:'none'}}
              />
              {error && <p id="welcome-email-error" role="alert" style={{fontSize:11,color:'#C0392B',marginTop:6}}><T>{error}</T></p>}
            </div>
            <button onClick={handleSubmit} disabled={loading} style={{
              width:'100%',padding:'16px',background:'var(--ink)',border:'none',
              color:'var(--cream)',fontFamily:'var(--font-body)',fontSize:11,
              letterSpacing:'0.2em',textTransform:'uppercase',
              cursor:loading?'not-allowed':'pointer',marginBottom:16,opacity:loading?0.7:1,
              minHeight:48,
            }}><T>{loading ? 'Sending…' : 'Get My 10% Off'}</T></button>
            <button onClick={handleClose} style={{
              background:'none',border:'none',fontSize:10,color:'var(--taupe)',
              letterSpacing:'0.1em',cursor:'pointer',textDecoration:'underline',display:'block',margin:'0 auto',
              padding:8,
            }}><T>No thanks</T></button>
            <p style={{fontSize:9,color:'#C0B9B0',marginTop:16,lineHeight:1.6}}>
              <T>By subscribing you agree to receive marketing emails. Unsubscribe anytime.</T>
            </p>
          </>}

          {/* SENT */}
          {step === 'sent' && <>
            <p style={{fontSize:32,marginBottom:16}}>✉️</p>
            <p style={{fontFamily:'var(--font-display)',fontSize:22,fontWeight:300,color:'var(--ink)',marginBottom:12}}><T>Check your inbox</T></p>
            <p style={{fontSize:13,color:'var(--taupe)',lineHeight:1.8,marginBottom:8}}>
              <T>We&apos;ve sent a confirmation link to</T><br/><strong style={{color:'var(--ink)'}}>{email}</strong>
            </p>
            <p style={{fontSize:12,color:'var(--taupe)',lineHeight:1.8,marginBottom:28}}>
              <T>Click the link in the email to receive your exclusive 10% discount code. The link expires in 24 hours.</T>
            </p>
            <button onClick={handleClose} style={{
              background:'var(--ink)',border:'none',color:'var(--cream)',
              padding:'14px 32px',fontFamily:'var(--font-body)',
              fontSize:11,letterSpacing:'0.2em',textTransform:'uppercase',cursor:'pointer',
              minHeight:48,
            }}><T>Got It</T></button>
          </>}

          {/* SUCCESS */}
          {step === 'success' && <>
            <p style={{fontSize:28,marginBottom:16}}>✦</p>
            <p style={{fontFamily:'var(--font-display)',fontSize:22,fontWeight:300,color:'var(--ink)',marginBottom:12}}><T>Your code is ready</T></p>
            <p style={{fontSize:13,color:'var(--taupe)',lineHeight:1.8,marginBottom:24}}>
              <T>Use this code at checkout for 10% off your first order:</T>
            </p>
            <div translate="no" className="notranslate" dir="ltr" style={{background:'var(--ink)',color:'var(--cream)',padding:'16px 12px',letterSpacing:'0.1em',fontSize:18,fontFamily:'monospace',marginBottom:24,wordBreak:'break-all'}}>
              {couponCode}
            </div>
            <p style={{fontSize:11,color:'var(--taupe)',lineHeight:1.8,marginBottom:28}}>
              <T>We&apos;ve also sent it to your email for safekeeping.</T>
            </p>
            <button onClick={handleClose} style={{
              background:'var(--ink)',border:'none',color:'var(--cream)',
              padding:'14px 32px',fontFamily:'var(--font-body)',
              fontSize:11,letterSpacing:'0.2em',textTransform:'uppercase',cursor:'pointer',
              minHeight:48,
            }}><T>Start Shopping</T></button>
          </>}

          {/* ALREADY */}
          {step === 'already' && <>
            <p style={{fontSize:28,marginBottom:16}}>✦</p>
            <p style={{fontFamily:'var(--font-display)',fontSize:22,fontWeight:300,color:'var(--ink)',marginBottom:12}}><T>You&apos;re already subscribed</T></p>
            <p style={{fontSize:13,color:'var(--taupe)',lineHeight:1.8,marginBottom:28}}>
              <T>This email has already received a welcome discount. Please check your inbox for your code.</T>
            </p>
            <button onClick={handleClose} style={{
              background:'var(--ink)',border:'none',color:'var(--cream)',
              padding:'14px 32px',fontFamily:'var(--font-body)',
              fontSize:11,letterSpacing:'0.2em',textTransform:'uppercase',cursor:'pointer',
              minHeight:48,
            }}><T>Continue Shopping</T></button>
          </>}

          {/* EXPIRED */}
          {step === 'expired' && <>
            <p style={{fontSize:28,marginBottom:16}}>⏰</p>
            <p style={{fontFamily:'var(--font-display)',fontSize:22,fontWeight:300,color:'var(--ink)',marginBottom:12}}><T>Link expired</T></p>
            <p style={{fontSize:13,color:'var(--taupe)',lineHeight:1.8,marginBottom:28}}>
              <T>Your verification link has expired. Please subscribe again to receive a new link.</T>
            </p>
            <button onClick={() => { setStep('form'); setEmail('') }} style={{
              background:'var(--ink)',border:'none',color:'var(--cream)',
              padding:'14px 32px',fontFamily:'var(--font-body)',
              fontSize:11,letterSpacing:'0.2em',textTransform:'uppercase',cursor:'pointer',
              minHeight:48,
            }}><T>Try Again</T></button>
          </>}

          {step === 'invalid' && <>
            <p style={{fontSize:28,marginBottom:16}}>⚠️</p>
            <p style={{fontFamily:'var(--font-display)',fontSize:22,fontWeight:300,color:'var(--ink)',marginBottom:12}}><T>Something went wrong</T></p>
            <p style={{fontSize:13,color:'var(--taupe)',lineHeight:1.8,marginBottom:28}}>
              <T>We couldn&apos;t verify this link. It may have already been used, or the link may be broken. Please subscribe again or contact us if this keeps happening.</T>
            </p>
            <button onClick={() => { setStep('form'); setEmail('') }} style={{
              background:'var(--ink)',border:'none',color:'var(--cream)',
              padding:'14px 32px',fontFamily:'var(--font-body)',
              fontSize:11,letterSpacing:'0.2em',textTransform:'uppercase',cursor:'pointer',
              minHeight:48,
            }}><T>Try Again</T></button>
          </>}
        </div>
      </div>

      <style dangerouslySetInnerHTML={{ __html: `
        @keyframes fadeIn{from{opacity:0}to{opacity:1}}
        @keyframes slideUp{from{opacity:0;transform:translate(-50%,-48%)}to{opacity:1;transform:translate(-50%,-50%)}}

        .welcome-popup {
          top: 50%; left: 50%;
          transform: translate(-50%,-50%);
          width: min(560px, 92vw);
          display: grid;
          grid-template-columns: ${step === 'form' ? '1fr 1fr' : '1fr'};
          max-height: 90vh;
          max-height: 90dvh;
          overflow-y: auto;
          border: 1px solid var(--osr-line);
          box-shadow: var(--osr-shadow-float);
        }
        .welcome-popup input:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }
        .welcome-popup input[aria-invalid='true'] { box-shadow: 0 0 0 1px #C0392B; }
        @media (hover: hover) {
          .welcome-popup button:hover { filter: brightness(.92); }
        }
        .welcome-popup button:active { filter: brightness(.85); }
        .welcome-popup button:disabled { cursor: not-allowed; }
        .popup-mobile-badge { display: none; }

        @media (max-width: 560px) {
          .welcome-popup {
            grid-template-columns: 1fr !important;
            width: calc(100vw - 32px);
            max-height: 85vh;
            max-height: 85dvh;
            overscroll-behavior: contain;
          }
          .popup-left { display: none !important; }
          .popup-mobile-badge {
            display: flex !important;
            align-items: baseline;
            gap: 4px;
            margin-bottom: 20px;
            padding-bottom: 16px;
            border-bottom: 1px solid var(--sand);
          }
        }
      ` }} />
    </>
  )
}

function CloseOfferButton({ onClick }) {
  const { t } = useLanguage()
  return <button type="button" aria-label={t('Close welcome offer')} onClick={onClick} style={{
    position:'absolute',top:12,right:12,
    background:'none',border:'none',color:'var(--taupe)',
    fontSize:20,cursor:'pointer',lineHeight:1,
    padding:8, minWidth:44, minHeight:44,
    display:'flex', alignItems:'center', justifyContent:'center',
  }}>✕</button>
}
