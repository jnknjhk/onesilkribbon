'use client'
import { useRef, useState } from 'react'
import { sendContactMessage } from '@/lib/contact-request'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const FIELDS = [
  { name: 'name', label: 'Your Name', autoComplete: 'name', required: true, maxLength: 100, placeholder: 'Company / Studio / Your Name' },
  { name: 'email', label: 'Email Address', type: 'email', autoComplete: 'email', required: true, maxLength: 254, placeholder: 'jane@example.com' },
]

export default function Bespoke() {
  // website is a honeypot: hidden from people, filled by bots (see /api/contact).
  const [form, setForm] = useState({ name: '', email: '', message: '', website: '' })
  const [status, setStatus] = useState('idle') // idle | sending | sent | error
  const [errorMsg, setErrorMsg] = useState('')
  const submitting = useRef(false)

  const handleChange = e => {
    setForm(f => ({ ...f, [e.target.name]: e.target.value }))
    if (status === 'sent' || status === 'error') { setStatus('idle'); setErrorMsg('') }
  }

  const handleSubmit = async event => {
    event.preventDefault()
    if (submitting.current || status === 'sent') return
    const payload = {
      ...form,
      name: form.name.trim(),
      email: form.email.trim(),
      message: form.message.trim(),
    }
    if (!payload.name || !payload.email || !payload.message) {
      setStatus('error')
      setErrorMsg('Please fill in your name, email address and requirements.')
      const missing = !payload.name ? 'name' : !payload.email ? 'email' : 'message'
      event.currentTarget.elements.namedItem(missing)?.focus()
      return
    }
    if (!EMAIL_RE.test(payload.email)) {
      setStatus('error')
      setErrorMsg('Please enter a valid email address.')
      event.currentTarget.elements.namedItem('email')?.focus()
      return
    }
    submitting.current = true
    setStatus('sending')
    setErrorMsg('')
    try {
      const { ok, data } = await sendContactMessage({
        ...payload,
        subject: `Bespoke & Wholesale Enquiry — ${payload.name}`,
      })
      if (ok && data.success) setStatus('sent')
      else {
        setStatus('error')
        setErrorMsg(data.error || 'Sorry, your enquiry could not be sent. Please try again.')
      }
    } catch {
      setStatus('error')
      setErrorMsg('We could not send your enquiry. Please check your connection and try again.')
    } finally { submitting.current = false }
  }

  const specs = [
    { label: 'Bespoke Minimum', value: 'No minimum' },
    { label: 'Wholesale Minimum', value: 'No minimum' },
    { label: 'Lead Time', value: 'Depends on your order' },
    { label: 'Enquiries', value: 'song@onesilkribbon.com' },
  ]

  return (
    <>
      <div style={{ paddingTop: 68, background: 'var(--cream)', minHeight: '100vh' }}>

        {/* Hero */}
        <div style={{ borderBottom: '1px solid var(--sand)', padding: '80px 60px 48px', maxWidth: 1360, margin: '0 auto' }}>
          <p style={{ fontSize: 9, letterSpacing: '.38em', textTransform: 'uppercase', color: 'var(--osr-gold)', marginBottom: 16 }}>Trade & Custom</p>
          <h1 className="bespoke-h1" style={{ fontFamily: 'var(--font-display)', fontSize: 56, fontWeight: 300, lineHeight: 1.08, color: 'var(--ink)' }}>
            Bespoke &amp; <em>Wholesale.</em>
          </h1>
        </div>

        {/* Body */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', maxWidth: 1360, margin: '0 auto', padding: '72px 60px 100px', gap: 80, alignItems: 'start' }} className="bespoke-grid">

          {/* Left — info */}
          <div>
            <p style={{ fontSize: 15, fontWeight: 400, lineHeight: 2.2, color: 'var(--osr-muted)', marginBottom: 20 }}>
              We welcome enquiries for bespoke commissions — weddings, special occasions, editorial shoots and gifting — as well as wholesale and trade accounts for florists, stylists, boutiques and brands.
            </p>
            <p style={{ fontSize: 15, fontWeight: 400, lineHeight: 2.2, color: 'var(--osr-muted)', marginBottom: 40 }}>
              Tell us what you&apos;re looking for and we will be in touch within a few working days with pricing and timeline.
            </p>

            {specs.map(({ label, value }) => (
              <div key={label} style={{ display: 'flex', justifyContent: 'space-between', padding: '14px 0', borderBottom: '1px solid var(--sand)', fontSize: 12 }}>
                <span style={{ fontSize: 9, letterSpacing: '.12em', textTransform: 'uppercase', color: 'var(--osr-muted)' }}>{label}</span>
                <span style={{ color: 'var(--ink)', textAlign: 'right', maxWidth: 260, lineHeight: 1.7 }}>{value}</span>
              </div>
            ))}
          </div>

          {/* Right — form */}
          <div>
            <p style={{ fontSize: 9, letterSpacing: '.28em', textTransform: 'uppercase', color: 'var(--osr-muted)', marginBottom: 28 }}>
              Enquiry
            </p>

            <form onSubmit={handleSubmit} aria-label="Bespoke and wholesale enquiry" aria-busy={status === 'sending'}>
              {FIELDS.map(({ name, label, ...attributes }) => (
                <div key={name} style={{ marginBottom: 18 }}>
                  <label className="input-label" htmlFor={`bespoke-${name}`}>{label}</label>
                  <input id={`bespoke-${name}`} name={name} value={form[name]} onChange={handleChange}
                    className="input" style={{ fontFamily: 'var(--font-body)' }} {...attributes} />
                </div>
              ))}

              <div style={{ marginBottom: 28 }}>
                <label className="input-label" htmlFor="bespoke-message">Your Requirements</label>
                <textarea id="bespoke-message" name="message" required maxLength={5000} value={form.message} onChange={handleChange}
                  placeholder="Tell us what you're looking for"
                  className="input" style={{ minHeight: 100, fontFamily: 'var(--font-body)', resize: 'vertical' }} />
              </div>

              <input
                name="website" value={form.website} onChange={handleChange}
                tabIndex={-1} autoComplete="off" aria-hidden="true"
                style={{ position: 'absolute', left: '-10000px', width: 1, height: 1, opacity: 0 }}
              />

              <button type="submit" disabled={status === 'sending' || status === 'sent'} style={{
                width: '100%', height: 50,
                background: status === 'sent' ? 'var(--gold)' : 'var(--ink)',
                color: '#fff', border: 'none',
                fontFamily: 'var(--font-body)', fontSize: 9, letterSpacing: '.3em', textTransform: 'uppercase',
                cursor: status === 'sending' ? 'wait' : status === 'sent' ? 'not-allowed' : 'pointer',
                opacity: status === 'sending' ? 0.7 : 1,
                transition: 'background .28s',
              }}>
                {status === 'sending' ? 'Sending…' : status === 'sent' ? '✓  Enquiry Sent' : 'Submit Enquiry'}
              </button>

              {status === 'error' && (
                <p role="alert" style={{ fontSize: 11, color: '#991B1B', marginTop: 12, lineHeight: 1.8 }}>
                  {errorMsg || 'Sorry, your enquiry could not be sent. Please try again.'}
                </p>
              )}
              {status === 'sent' && (
                <p role="status" style={{ fontSize: 11, color: 'var(--osr-muted)', marginTop: 12, lineHeight: 1.8 }}>
                  We&apos;ve received your enquiry and sent a confirmation to your email. If you don&apos;t see it, feel free to reach us directly at{' '}
                  <a href="mailto:song@onesilkribbon.com" style={{ color: 'var(--osr-gold)' }}>song@onesilkribbon.com</a>.
                </p>
              )}
            </form>
          </div>
        </div>
      </div>

      <style dangerouslySetInnerHTML={{ __html: `
        @media(max-width: 900px) {
          .bespoke-grid { grid-template-columns: 1fr !important; padding: 48px 24px 80px !important; gap: 48px !important; }
          .bespoke-h1 { font-size: 36px !important; }
        }
      ` }} />
    </>
  )
}
