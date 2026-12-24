'use client'

import { useState } from 'react'
import { T, useLanguage } from '@/components/Language'
import { subscribeEmail, isValidEmail } from '@osr/core/lib/client/subscribe'
import { readAttribution } from '@/lib/attribution'
import Reveal from './Reveal'

export function WelcomeInvite() {
  return (
    <div className="osr-welcome-invite">
      <p><T>10% off your first order</T></p>
      <button type="button" aria-haspopup="dialog" onClick={() => window.dispatchEvent(new Event('osr:welcome-open'))}>
        <T>View welcome offer</T>
      </button>
    </div>
  )
}

export function NewsletterSection() {
  const { t } = useLanguage()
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
    const result = await subscribeEmail(email, 'home_newsletter', readAttribution())
    if (result.ok) {
      setStatus('success')
      setMsg('Thank you! Please check your inbox to confirm.')
      setEmail('')
    } else {
      setStatus('error')
      setMsg('We could not subscribe right now. Please try again.')
    }
  }

  return (
    <section className="osr-newsletter">
      <div className="osr-container">
        <Reveal className="osr-newsletter-inner">
          <h2><T>Studio Newsletter</T></h2>
          <p><T>Receive seasonal palette updates and artisan stories.</T></p>
          {status === 'success' ? (
            <p style={{ color: '#d7b7a2', fontSize: 13 }}><T>{msg}</T></p>
          ) : (
            <>
              <div className="osr-newsletter-form">
                <input
                  aria-label={t('Email address for newsletter')}
                  aria-invalid={status === 'error'}
                  aria-describedby={status === 'error' ? 'newsletter-error' : undefined}
                  name="email"
                  autoComplete="email"
                  type="email"
                  value={email}
                  onChange={event => { setEmail(event.target.value); setStatus(''); setMsg('') }}
                  onKeyDown={event => event.key === 'Enter' && handleSubscribe()}
                  placeholder={t('Email address')}
                />
                <button type="button" onClick={handleSubscribe} disabled={status === 'loading'} aria-busy={status === 'loading'}>
                  <T>{status === 'loading' ? '…' : 'Subscribe'}</T>
                </button>
              </div>
              {status === 'error' && <p id="newsletter-error" className="osr-newsletter-error" role="alert"><T>{msg}</T></p>}
            </>
          )}
          <span className="osr-sr-only" role="status" aria-live="polite">{status === 'success' ? msg : ''}</span>
        </Reveal>
      </div>
    </section>
  )
}
