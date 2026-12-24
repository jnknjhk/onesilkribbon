'use client'
import { T } from '@/components/Language'
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { sendContactMessage } from '@/lib/contact-request'
import { readAttribution } from '@/lib/attribution'

const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/

const fields = [
  { name: 'name', label: 'Your Name', autoComplete: 'name', required: true, placeholder: 'Jane Smith', maxLength: 100 },
  { name: 'email', label: 'Email Address', type: 'email', autoComplete: 'email', required: true, placeholder: 'jane@example.com', maxLength: 254 },
  { name: 'subject', label: 'Subject', placeholder: 'Order enquiry, bespoke order…', maxLength: 200 },
]

export default function Contact() {
  // website 是蜜罐字段（页面上藏起来，真人不会填），见 /api/contact
  const [form, setForm] = useState({ name: '', email: '', subject: '', message: '', website: '' })
  const [status, setStatus] = useState('idle') // idle | sending | sent | error
  const [errorMsg, setErrorMsg] = useState('')
  const submitting = useRef(false)

  useEffect(() => {
    let timer
    try {
      const subject = new URLSearchParams(window.location.search).get('subject')?.trim().slice(0, 200)
      if (subject) timer = window.setTimeout(() => setForm(f => (f.subject ? f : { ...f, subject })), 0)
    } catch {}
    return () => window.clearTimeout(timer)
  }, [])

  const handleChange = (e) => {
    setForm(f => ({ ...f, [e.target.name]: e.target.value }))
    if (status === 'sent' || status === 'error') { setStatus('idle'); setErrorMsg('') }
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    if (submitting.current || status === 'sent') return
    const payload = { ...form, name: form.name.trim(), email: form.email.trim(), subject: (form.subject || '').trim(), message: form.message.trim() }
    if (!payload.name || !payload.email || !payload.message) {
      setStatus('error')
      setErrorMsg('Please fill in your name, email address and message.')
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
      const { ok, data } = await sendContactMessage(attribution ? { ...payload, attribution } : payload)
      if (ok && data.success) setStatus('sent')
      else { setStatus('error'); setErrorMsg(data.error || '') }
    } catch {
      setStatus('error')
    } finally { submitting.current = false }
  }

  return (
    <>
      <div style={{ paddingTop: 68, background: 'var(--cream)', minHeight: '100vh' }}>

        {/* Hero */}
        <div className="contact-hero" style={{ maxWidth: 780, margin: '0 auto', padding: '80px 60px 0' }}>
          <p style={{ fontSize: 10, letterSpacing: '.38em', textTransform: 'uppercase', color: 'var(--osr-gold)', marginBottom: 14 }}>Get In Touch</p>
          <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 42, fontWeight: 300, color: 'var(--ink)', lineHeight: 1.12, marginBottom: 20 }}><T>Contact Us</T></h1>
          <p style={{ fontSize: 15, fontWeight: 400, lineHeight: 2.1, color: 'var(--osr-muted)', marginBottom: 56, paddingBottom: 48, borderBottom: '1px solid var(--sand)' }}>
            We would love to hear from you — whether you have a question about an order, need help choosing a ribbon, or are interested in a bespoke commission. We aim to respond within 2 working days.
          </p>
        </div>

        {/* Two columns: form + info */}
        <div style={{ maxWidth: 780, margin: '0 auto', padding: '0 60px 120px', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 64, alignItems: 'start' }} className="contact-grid">

          {/* Form */}
          <form onSubmit={handleSubmit} noValidate aria-label="Contact us" aria-busy={status === 'sending'}>
            {fields.map(({ name, label, ...attributes }) => (
              <div key={name} style={{ marginBottom: 20 }}>
                <label htmlFor={`contact-${name}`} className="input-label">
                  <T>{label}</T>{!attributes.required && <> <span style={{ color: 'var(--osr-muted)' }}><T>(optional)</T></span></>}
                </label>
                <input id={`contact-${name}`} className="input" name={name} value={form[name]} onChange={handleChange} {...attributes} />
              </div>
            ))}
            <div style={{ marginBottom: 28 }}>
              <label htmlFor="contact-message" className="input-label"><T>Message</T></label>
              <textarea id="contact-message" className="input" name="message" required value={form.message} onChange={handleChange}
                placeholder="Tell us how we can help…" maxLength={5000}
                style={{ minHeight: 140, resize: 'vertical' }} />
            </div>

            {/* 蜜罐：移出屏幕、不可聚焦，读屏软件也跳过；自动填表的脚本会把它填上 */}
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
              transition: 'background .28s',
            }}>
              <T>{status === 'sending' ? 'Sending…' : status === 'sent' ? '✓  Message Sent' : 'Send Message'}</T>
            </button>
            {status === 'error' && (
              <p role="alert" style={{ fontSize: 12, color: '#991B1B', marginTop: 12, lineHeight: 1.8 }}>
                {errorMsg || 'Sorry, your message could not be sent. Please try again.'}
              </p>
            )}
            {status === 'sent' && (
              <p role="status" style={{ fontSize: 12, color: 'var(--osr-muted)', marginTop: 12, lineHeight: 1.8 }}>
                We&apos;ve received your message and sent a confirmation to your email. If you don&apos;t see it, feel free to reach us directly at <a href="mailto:song@onesilkribbon.com" style={{ color: 'var(--osr-gold)', textDecoration: 'underline' }}>song@onesilkribbon.com</a>.
              </p>
            )}
          </form>

          {/* Info panel */}
          <div style={{ paddingTop: 4 }}>
            {[
              { label: 'Email', value: 'song@onesilkribbon.com', href: 'mailto:song@onesilkribbon.com' },
              { label: 'Response Time', value: 'Within 2 working days' },
              { label: 'Order Enquiries', value: 'Please have your order number ready', link: { href: '/track-order', text: 'Track your order →' } },
              { label: 'Bespoke & Wholesale', value: 'We welcome custom and trade enquiries', link: { href: '/bespoke', text: 'Bespoke & wholesale enquiries →' } },
              { label: 'Quick Answers', value: 'Delivery times, silk care and returns', link: { href: '/faq', text: 'Read our FAQ →' } },
            ].map(({ label, value, href, link }) => (
              <div key={label} style={{ padding: '18px 0', borderBottom: '1px solid var(--sand)' }}>
                <p style={{ fontSize: 10, letterSpacing: '.22em', textTransform: 'uppercase', color: 'var(--osr-muted)', marginBottom: 6 }}><T>{label}</T></p>
                {href
                  ? <a href={href} style={{ fontSize: 15, color: 'var(--osr-gold)', textDecoration: 'underline' }}>{value}</a>
                  : <p style={{ fontSize: 15, color: 'var(--ink)', lineHeight: 1.7 }}>{value}</p>
                }
                {link && (
                  <p style={{ marginTop: 6 }}>
                    <Link href={link.href} style={{ fontSize: 12, color: 'var(--osr-gold)', textDecoration: 'underline' }}>{link.text}</Link>
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>


    </>
  )
}
