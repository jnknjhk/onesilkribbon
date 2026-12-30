'use client'
import { useEffect, useRef, useState } from 'react'
import { sendContactMessage } from '@/lib/contact-request'
import { readAttribution } from '@/lib/attribution'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const PROJECT_TYPES = [
  { value: 'Wedding & Bridal', label: 'Wedding & Bridal' },
  { value: 'Brand Packaging', label: 'Brand Packaging' },
  { value: 'Wholesale / Trade', label: 'Wholesale / Trade Account' },
  { value: 'Custom Dyeing', label: 'Custom Colour / Dyeing' },
  { value: 'Silk Fabric & Swatches', label: 'Silk Fabric / Swatch Request' },
  { value: 'Other', label: 'Other Commission' },
]
const FIELDS = [
  { name: 'name', label: 'Your Name', autoComplete: 'name', required: true, maxLength: 100, placeholder: 'Jane Smith' },
  { name: 'company', label: 'Studio / Brand (optional)', autoComplete: 'organization', required: false, maxLength: 120, placeholder: 'Company, Florist or Studio Name' },
  { name: 'email', label: 'Email Address', type: 'email', autoComplete: 'email', required: true, maxLength: 254, placeholder: 'jane@example.com' },
]

export default function Bespoke() {
  // website is a honeypot: hidden from people, filled by bots (see /api/contact).
  const [form, setForm] = useState({
    name: '', company: '', email: '', projectType: 'Wedding & Bridal', quantity: '', targetDate: '', message: '', website: '',
  })
  const [status, setStatus] = useState('idle') // idle | sending | sent | error
  const [errorMsg, setErrorMsg] = useState('')
  const submitting = useRef(false)

  useEffect(() => {
    let timer
    try {
      const params = new URLSearchParams(window.location.search)
      const subject = params.get('subject')?.trim().slice(0, 200)
      if (!subject) return
      const isFabric = /fabric|swatch/i.test(subject)
      timer = window.setTimeout(() => setForm(f => ({
        ...f,
        projectType: isFabric ? 'Silk Fabric & Swatches' : f.projectType,
        message: f.message ? f.message : `${subject}\n`,
      })), 0)
    } catch {}
    return () => window.clearTimeout(timer)
  }, [])

  const handleChange = e => {
    setForm(f => ({ ...f, [e.target.name]: e.target.value }))
    if (status === 'sent' || status === 'error') { setStatus('idle'); setErrorMsg('') }
  }

  const handleSubmit = async event => {
    event.preventDefault()
    if (submitting.current || status === 'sent') return
    const trimmedMessage = form.message.trim()
    const summaryLines = [
      `Project type: ${form.projectType}`,
      form.company.trim() ? `Company / Studio: ${form.company.trim()}` : '',
      form.quantity.trim() ? `Estimated quantity: ${form.quantity.trim()}` : '',
      form.targetDate.trim() ? `Target date: ${form.targetDate.trim()}` : '',
    ].filter(Boolean)
    const composedMessage = trimmedMessage
      ? (summaryLines.length ? `${summaryLines.join('\n')}\n\n${trimmedMessage}` : trimmedMessage)
      : ''
    const payload = {
      name: form.name.trim(),
      email: form.email.trim(),
      message: composedMessage,
      website: form.website,
    }
    if (!payload.name || !payload.email || !trimmedMessage) {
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
      const attribution = typeof readAttribution === 'function' ? readAttribution() : null
      const { ok, data } = await sendContactMessage({
        ...payload,
        subject: `Bespoke & Wholesale (${form.projectType}) — ${payload.name}`,
        ...(attribution ? { attribution } : {}),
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
    { label: 'Bespoke & Trade Scope', value: 'Wedding ribbon sets, custom widths, silk fabric yardage & swatches' },
    { label: 'Minimum Enquiry', value: 'No fixed minimum to enquire — confirmed per project or colourway' },
    { label: 'Response Time', value: 'Quote & timeline reply within 2 working days' },
    { label: 'Delivery', value: 'Tracked international air delivery from our studio' },
    { label: 'Direct Email', value: 'song@onesilkribbon.com', href: 'mailto:song@onesilkribbon.com' },
  ]

  return (
    <>
      <div style={{ paddingTop: 68, background: 'var(--cream)', minHeight: '100vh' }}>

        {/* Hero */}
        <div className="bespoke-hero" style={{ borderBottom: '1px solid var(--sand)', padding: '80px 60px 48px', maxWidth: 1360, margin: '0 auto' }}>
          <p style={{ fontSize: 9, letterSpacing: '.38em', textTransform: 'uppercase', color: 'var(--osr-gold)', marginBottom: 16 }}>Trade &amp; Custom</p>
          <h1 className="bespoke-h1" style={{ fontFamily: 'var(--font-display)', fontSize: 56, fontWeight: 300, lineHeight: 1.08, color: 'var(--ink)' }}>
            Bespoke &amp; <em>Wholesale.</em>
          </h1>
        </div>

        {/* Body */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', maxWidth: 1360, margin: '0 auto', padding: '72px 60px 100px', gap: 80, alignItems: 'start' }} className="bespoke-grid">

          {/* Left — info */}
          <div>
            <p style={{ fontSize: 15, fontWeight: 400, lineHeight: 2.2, color: 'var(--osr-muted)', marginBottom: 20 }}>
              We work with florists, wedding planners, stationers, fashion ateliers, boutiques and gifting brands on bespoke commissions and trade orders — from matching hand-frayed bouquet ribbons and invitation suites to multi-metre silk fabric cuts and wooden spool sets.
            </p>
            <p style={{ fontSize: 15, fontWeight: 400, lineHeight: 2.2, color: 'var(--osr-muted)', marginBottom: 24 }}>
              Share your colour palette, preferred widths or fabric weights, estimated quantity and event date, and we will reply within 2 working days with pricing, availability and lead time.
            </p>
            <ul style={{ margin: '0 0 36px', paddingLeft: 18, fontSize: 14, lineHeight: 2, color: 'var(--osr-muted)' }}>
              <li>Curated wedding ribbon bundles (hand-frayed crepe satin, 10mm crinkle &amp; fine silk)</li>
              <li>Custom widths, bulk spool packs and shade-check recommendations</li>
              <li>Cut-to-order silk fabric by the metre or roll for ateliers and designers</li>
            </ul>

            {specs.map(({ label, value, href }) => (
              <div key={label} style={{ display: 'flex', justifyContent: 'space-between', padding: '14px 0', borderBottom: '1px solid var(--sand)', fontSize: 12, gap: 16 }}>
                <span style={{ fontSize: 10, letterSpacing: '.12em', textTransform: 'uppercase', color: 'var(--osr-muted)' }}>{label}</span>
                {href
                  ? <a href={href} style={{ color: 'var(--osr-gold)', textDecoration: 'underline', textAlign: 'right' }}>{value}</a>
                  : <span style={{ color: 'var(--ink)', textAlign: 'right', maxWidth: 260, lineHeight: 1.7 }}>{value}</span>}
              </div>
            ))}
          </div>

          {/* Right — form */}
          <div>
            <p style={{ fontSize: 10, letterSpacing: '.28em', textTransform: 'uppercase', color: 'var(--osr-muted)', marginBottom: 28 }}>
              Enquiry
            </p>

            <form onSubmit={handleSubmit} noValidate aria-label="Bespoke and wholesale enquiry" aria-busy={status === 'sending'}>
              {FIELDS.map(({ name, label, ...attributes }) => (
                <div key={name} style={{ marginBottom: 18 }}>
                  <label className="input-label" htmlFor={`bespoke-${name}`}>{label}</label>
                  <input id={`bespoke-${name}`} name={name} value={form[name]} onChange={handleChange}
                    className="input" style={{ fontFamily: 'var(--font-body)' }} {...attributes} />
                </div>
              ))}

              <div style={{ marginBottom: 18 }}>
                <label className="input-label" htmlFor="bespoke-projectType">Project Type</label>
                <select id="bespoke-projectType" name="projectType" value={form.projectType} onChange={handleChange} className="input" style={{ fontFamily: 'var(--font-body)', cursor: 'pointer' }}>
                  {PROJECT_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                </select>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 14, marginBottom: 18 }}>
                <div>
                  <label className="input-label" htmlFor="bespoke-quantity">Est. Quantity / Metres</label>
                  <input id="bespoke-quantity" name="quantity" maxLength={80} value={form.quantity} onChange={handleChange}
                    placeholder="e.g. 50 spools / 20m" className="input" style={{ fontFamily: 'var(--font-body)' }} />
                </div>
                <div>
                  <label className="input-label" htmlFor="bespoke-targetDate">Target Date (optional)</label>
                  <input id="bespoke-targetDate" name="targetDate" type="date" value={form.targetDate} onChange={handleChange}
                    className="input" style={{ fontFamily: 'var(--font-body)' }} />
                </div>
              </div>

              <div style={{ marginBottom: 28 }}>
                <label className="input-label" htmlFor="bespoke-message">Your Requirements</label>
                <textarea id="bespoke-message" name="message" required maxLength={4500} value={form.message} onChange={handleChange}
                  placeholder="Share preferred ribbon width, colour palette or fabric weight…"
                  className="input" style={{ minHeight: 110, fontFamily: 'var(--font-body)', resize: 'vertical' }} />
              </div>

              <input
                name="website" value={form.website} onChange={handleChange}
                tabIndex={-1} autoComplete="off" aria-hidden="true"
                style={{ position: 'absolute', left: '-10000px', width: 1, height: 1, opacity: 0 }}
              />

              <button type="submit" disabled={status === 'sending' || status === 'sent'} style={{
                width: '100%', height: 50,
                background: status === 'sent' ? 'var(--osr-gold)' : 'var(--ink)',
                color: '#fff', border: 'none',
                fontFamily: 'var(--font-body)', fontSize: 10, letterSpacing: '.3em', textTransform: 'uppercase',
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


    </>
  )
}
