'use client'

import { T, LanguageSelect, useLanguage } from '@/components/Language'
import { localPath } from '@/lib/locale-paths'
import Link from 'next/link'
import { useState } from 'react'
import { footerShopLinksFor } from '@/lib/storefront-nav'
import { OPEN_CONSENT_EVENT } from './CookieBanner'

const SOCIAL_LINKS = [
  { label: 'Ig', name: 'Instagram', href: 'https://www.instagram.com/onesilkribbon' },
  { label: 'Pt', name: 'Pinterest', href: 'https://www.pinterest.com/onesilkribbon' },
  { label: 'Tk', name: 'TikTok', href: 'https://www.tiktok.com/@miaowsilkribbons' },
  { label: 'Fb', name: 'Facebook', href: 'https://www.facebook.com/profile.php?id=61586481380538' },
]

export function Footer({ fabricAvailable = false, year }) {
  const { lang } = useLanguage()
  const copyrightYear = year ?? new Date().getFullYear()
  return (
    <footer className="site-footer osr-footer">
      <div className="osr-footer-inner">
        <div className="osr-footer-grid">
          <div className="osr-footer-brand-col">
            <Link href={localPath('/', lang)} className="osr-footer-brand">
              One <em>Silk</em> Ribbon
            </Link>
            <p className="osr-footer-tagline">
              <T>&apos;Silk ribbons and carefully chosen materials, made to last.&apos;</T>
            </p>
            <div style={{ maxWidth:190, marginBlock:16 }}><LanguageSelect /></div>
            <div className="osr-footer-social">
              {SOCIAL_LINKS.map(social => (
                <a key={social.label} href={social.href} target="_blank" rel="noopener noreferrer" aria-label={social.name}>
                  {social.label}
                </a>
              ))}
            </div>
          </div>

          <FooterCol title="Shop" links={footerShopLinksFor(fabricAvailable)} />

          <FooterCol
            title="Studio"
            links={[
              { label: 'Our Story', href: '/about' },
              { label: 'Bespoke & Wholesale', href: '/bespoke' },
              { label: 'Journal', href: '/journal' },
              { label: 'Choosing Silk Ribbon', href: '/ribbon-guide' },
            ]}
          />

          <FooterCol
            title="Support"
            links={[
              { label: 'Shipping & Returns', href: '/shipping-returns' },
              { label: 'Track Your Order', href: '/track-order' },
              { label: 'Silk Care Guide', href: '/care-guide' },
              { label: 'Contact Us', href: '/contact' },
              { label: 'FAQ', href: '/faq' },
            ]}
          />
        </div>

        <div className="osr-footer-bottom">
          <p>
            <T values={{ year: copyrightYear }}>{'© {year} One Silk Ribbon. All rights reserved. · VAT Registered'}</T>
            {' · UK VAT No. GB511227635'}
          </p>
          <div className="osr-footer-legal">
            <Link href={localPath('/privacy', lang)}><T>Privacy Policy</T></Link>
            <Link href={localPath('/terms', lang)}><T>Terms</T></Link>
            <Link href={localPath('/cookies', lang)}><T>Cookies</T></Link>
            <button
              type="button"
              onClick={() => window.dispatchEvent(new Event(OPEN_CONSENT_EVENT))}
              style={{ background: 'none', border: 0, padding: 0, color: 'inherit', font: 'inherit', letterSpacing: 'inherit', cursor: 'pointer' }}
            >
              <T>Cookie settings</T>
            </button>
          </div>
        </div>
      </div>
    </footer>
  )
}

function FooterCol({ title, links }) {
  const { lang } = useLanguage()
  const [open, setOpen] = useState(false)
  return (
    <div className="osr-footer-col">
      <h3 className="osr-footer-col-title"><T>{title}</T></h3>
      <button type="button" className="osr-footer-col-header" onClick={() => setOpen(value => !value)} aria-expanded={open}>
        <span><T>{title}</T></span>
        <span aria-hidden="true" style={{ color: 'var(--osr-muted)', fontSize: 14, transform: open ? 'rotate(180deg)' : 'none' }}>⌄</span>
      </button>
      <div className={`osr-footer-col-collapse ${open ? 'is-open' : ''}`}>
        <ul>
          {links.map(link => (
            <li key={link.href}>
              <Link href={localPath(link.href, lang)}><T>{link.label}</T></Link>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
