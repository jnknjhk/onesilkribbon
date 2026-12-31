'use client'
import { T, translatedDelivery, useLanguage } from '@/components/Language'
import { useMarket } from '@/components/Market'
import { shippingDescription } from '@/lib/pricing'
import Link from 'next/link'
import { useId, useState } from 'react'

function FAQItem({ q, a, template, values }) {
  const [open, setOpen] = useState(false)
  const panelId = useId()
  return (
    <div style={{ borderBottom: '1px solid var(--sand)' }}>
      <h3 style={{ margin: 0 }}>
        <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} aria-controls={panelId} className="faq-toggle" style={{
          width: '100%', textAlign: 'left', padding: '20px 0',
          background: 'none', border: 'none', cursor: 'pointer',
          display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 24,
        }}>
          <span style={{ fontFamily: 'var(--font-display)', fontSize: 17, fontWeight: 300, color: 'var(--ink)', lineHeight: 1.35 }}><T>{q}</T></span>
          <span aria-hidden="true" style={{ fontSize: 20, color: open ? 'var(--deep)' : 'var(--osr-gold)', flexShrink: 0, transition: 'transform .25s', transform: open ? 'rotate(45deg)' : 'none' }}>+</span>
        </button>
      </h3>
      <p id={panelId} hidden={!open} style={{ fontSize: 15, fontWeight: 400, lineHeight: 2.1, color: 'var(--osr-muted)', paddingBottom: 20, maxWidth: 680 }}><T values={values}>{template || a}</T></p>
    </div>
  )
}

export default function FAQContent({ faqs }) {
  const { t, lang } = useLanguage()
  const { shipping, money, shippingMoney, thresholdMoney, countryName, ready } = useMarket()

  return (
    <>
      <div style={{ paddingTop: 68, background: 'var(--cream)', minHeight: '100vh' }}>

        <div style={{ borderBottom: '1px solid var(--sand)', padding: '80px 60px 72px', maxWidth: 1360, margin: '0 auto' }} className="faq-header-pad">
          <p style={{ fontSize: 9, letterSpacing: '.38em', textTransform: 'uppercase', color: 'var(--osr-gold)', marginBottom: 16 }}><T>Help</T></p>
          <h1 className="faq-h1" style={{ fontFamily: 'var(--font-display)', fontSize: 56, fontWeight: 300, lineHeight: 1.08, color: 'var(--ink)' }}>
            <T fallback={<>Frequently Asked{' '}<br /><em>Questions</em></>}>FAQ</T>
          </h1>
          {ready && shipping && (
            <p style={{ marginTop: 20, fontSize: 13, color: 'var(--osr-muted)', lineHeight: 1.8 }}>
              <T>Current shipping estimate for</T> <strong style={{ color: 'var(--ink)', fontWeight: 500 }}>{countryName || t('your selected region')}</strong>: {lang !== 'en' ? translatedDelivery(t, shipping, money, shippingMoney, thresholdMoney) : shippingDescription(shipping, shippingMoney, thresholdMoney)}.{' '}
              <Link href="/shipping-returns" style={{ color: 'var(--osr-gold)', textDecoration: 'underline', textUnderlineOffset: 3 }}><T>Full delivery &amp; returns policy</T></Link>
            </p>
          )}
        </div>

        <div style={{ maxWidth: 860, margin: '0 auto', padding: '72px 60px 120px' }} className="faq-pad">
          {faqs.map(({ category, items }) => (
            <div key={category} style={{ marginBottom: 64 }}>
              <h2 style={{ fontFamily: 'var(--font-body)', fontSize: 9, fontWeight: 400, letterSpacing: '.32em', textTransform: 'uppercase', color: 'var(--osr-gold)', margin: '0 0 24px', paddingBottom: 16, borderBottom: '1px solid var(--sand)', lineHeight: 'normal' }}><T>{category}</T></h2>
              {items.map(item => <FAQItem key={item.q} {...item} />)}
            </div>
          ))}

          <nav aria-label="Helpful guides" style={{ display: 'flex', gap: 18, flexWrap: 'wrap', marginBottom: 28, fontSize: 12 }}>
            <Link href="/shipping-returns" style={{ color: 'var(--osr-gold)', textDecoration: 'underline', textUnderlineOffset: 3 }}><T>Shipping &amp; Returns</T></Link>
            <Link href="/track-order" style={{ color: 'var(--deep)', textDecoration: 'underline', textUnderlineOffset: 3 }}><T>Track Your Order</T></Link>
            <Link href="/ribbon-guide" style={{ color: 'var(--deep)', textDecoration: 'underline', textUnderlineOffset: 3 }}><T>Ribbon Width &amp; Length Guide</T></Link>
            <Link href="/care-guide" style={{ color: 'var(--deep)', textDecoration: 'underline', textUnderlineOffset: 3 }}><T>Silk Care Guide</T></Link>
            <Link href="/bespoke" style={{ color: 'var(--deep)', textDecoration: 'underline', textUnderlineOffset: 3 }}><T>Bespoke &amp; Wholesale</T></Link>
            <Link href="/contact" style={{ color: 'var(--deep)', textDecoration: 'underline', textUnderlineOffset: 3 }}><T>Contact Us</T></Link>
          </nav>

          <div style={{ marginTop: 16, padding: '36px 40px', background: 'var(--sand)', borderTop: '2px solid var(--warm)' }}>
            <p style={{ fontSize: 15, fontWeight: 400, color: 'var(--osr-muted)', lineHeight: 2 }}>
              <T>Still have a question? Email us at</T>{' '}
              <a href="mailto:song@onesilkribbon.com" style={{ color: 'var(--osr-gold)', textDecoration: 'underline' }}>song@onesilkribbon.com</a>{' '}
              <T>and we will get back to you within 2 working days.</T>
            </p>
          </div>
        </div>
      </div>


    </>
  )
}
