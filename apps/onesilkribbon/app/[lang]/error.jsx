'use client'
import { useEffect } from 'react'
import * as Sentry from '@sentry/nextjs'
import Link from 'next/link'
import { T, useLanguage } from '@/components/Language'
import { localPath } from '@/lib/locale-paths'

export default function LocalizedError({ error, reset }) {
  const { lang } = useLanguage()

  useEffect(() => {
    Sentry.captureException(error)
  }, [error])

  return (
    <div style={{
      minHeight: 'calc(100vh - 220px)', background: 'var(--cream)',
      display: 'flex', flexDirection: 'column',
      alignItems: 'center', justifyContent: 'center',
      textAlign: 'center', padding: '120px 24px 80px',
    }}>
      <p style={{ fontSize: 10, letterSpacing: '0.38em', textTransform: 'uppercase', color: 'var(--osr-gold)', marginBottom: 20 }}>
        One Silk Ribbon
      </p>
      <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 'clamp(32px, 4vw, 48px)', fontWeight: 300, color: 'var(--ink)', marginBottom: 16 }}>
        <T>Something went wrong</T>
      </h1>
      <p style={{ fontSize: 14, color: 'var(--osr-muted)', marginBottom: 32, maxWidth: 440, lineHeight: 1.9 }}>
        <T>An unexpected error occurred while loading this page. Please try again.</T>
      </p>
      {error?.digest && (
        <p style={{ fontSize: 11, color: 'var(--osr-muted)', marginBottom: 24, fontFamily: 'monospace' }}>
          Ref: {error.digest}
        </p>
      )}
      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', justifyContent: 'center' }}>
        <button type="button" onClick={reset} className="btn-primary" style={{ width: 'auto', padding: '14px 36px' }}>
          <T>Try Again</T>
        </button>
        <Link href={localPath('/', lang)} className="btn-secondary" style={{ width: 'auto', padding: '14px 36px' }}>
          <T>Return Home</T>
        </Link>
      </div>
    </div>
  )
}
