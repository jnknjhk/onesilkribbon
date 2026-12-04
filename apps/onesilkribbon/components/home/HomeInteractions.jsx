'use client'

import { useState } from 'react'
import { subscribeEmail, isValidEmail } from '@osr/core/lib/client/subscribe'
import Reveal from './Reveal'

export function WelcomeInvite() {
  return (
    <div className="osr-welcome-invite">
      <p>10% off your first order</p>
      <button type="button" aria-haspopup="dialog" onClick={() => window.dispatchEvent(new Event('osr:welcome-open'))}>
        View welcome offer
      </button>
    </div>
  )
}

export function NewsletterSection() {
  const [email, setEmail] = useState('')
  const [status, setStatus] = useState('')
  const [msg, setMsg] = useState('')

  const handleSubscribe = async () => {
    if (!isValidEmail(email)) {
      setMsg('Please enter a valid email')
      setStatus('error')
      return
    }
    setStatus('loading')
    const result = await subscribeEmail(email, 'home_newsletter')
    if (result.ok) {
      setStatus('success')
      setMsg(result.already ? "You're already subscribed — thank you!" : 'Thank you! Please check your inbox to confirm.')
      setEmail('')
    } else {
      setStatus('error')
      setMsg(result.error)
    }
  }

  return (
    <section className="osr-newsletter">
      <div className="osr-container">
        <Reveal className="osr-newsletter-inner">
          <h2>Studio Newsletter</h2>
          <p>Receive seasonal palette updates and artisan stories.</p>
          {status === 'success' ? (
            <p style={{ color: '#d7b7a2', fontSize: 13 }}>{msg}</p>
          ) : (
            <>
              <div className="osr-newsletter-form">
                <input
                  aria-label="Email address for newsletter"
                  aria-invalid={status === 'error'}
                  aria-describedby={status === 'error' ? 'newsletter-error' : undefined}
                  name="email"
                  autoComplete="email"
                  type="email"
                  value={email}
                  onChange={event => { setEmail(event.target.value); setStatus(''); setMsg('') }}
                  onKeyDown={event => event.key === 'Enter' && handleSubscribe()}
                  placeholder="Email address"
                />
                <button type="button" onClick={handleSubscribe} disabled={status === 'loading'} aria-busy={status === 'loading'}>
                  {status === 'loading' ? '…' : 'Subscribe'}
                </button>
              </div>
              {status === 'error' && <p id="newsletter-error" className="osr-newsletter-error" role="alert">{msg}</p>}
            </>
          )}
          <span className="osr-sr-only" role="status" aria-live="polite">{status === 'success' ? msg : ''}</span>
        </Reveal>
      </div>
    </section>
  )
}
