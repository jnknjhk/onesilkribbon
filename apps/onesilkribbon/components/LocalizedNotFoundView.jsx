'use client'
import Link from 'next/link'
import { T, useLanguage } from '@/components/Language'
import { localPath } from '@/lib/locale-paths'
import { RIBBON_HUB_PATH } from '@/lib/storefront-nav'

export default function LocalizedNotFoundView() {
  const { lang } = useLanguage()
  return (
    <div style={{
      minHeight: 'calc(100vh - 220px)', background: 'var(--cream)',
      display: 'flex', flexDirection: 'column',
      alignItems: 'center', justifyContent: 'center',
      textAlign: 'center', padding: '120px 24px 80px',
    }}>
      <p style={{ fontSize: 10, letterSpacing: '0.38em', textTransform: 'uppercase', color: 'var(--osr-gold)', marginBottom: 20 }}>
        404
      </p>
      <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 'clamp(36px, 5vw, 56px)', fontWeight: 300, color: 'var(--ink)', marginBottom: 16 }}>
        <T>Page not found</T>
      </h1>
      <p style={{ fontFamily: 'var(--font-display)', fontSize: 18, fontStyle: 'italic', color: 'var(--osr-muted)', marginBottom: 40, maxWidth: 420 }}>
        <T>The ribbon you are looking for may have been moved or is no longer available.</T>
      </p>
      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', justifyContent: 'center' }}>
        <Link href={localPath('/', lang)} className="btn-primary" style={{ width: 'auto', padding: '14px 36px' }}>
          <T>Return Home</T>
        </Link>
        <Link href={localPath(RIBBON_HUB_PATH, lang)} className="btn-secondary" style={{ width: 'auto', padding: '14px 36px' }}>
          <T>Shop Silk Ribbons</T>
        </Link>
      </div>
    </div>
  )
}
