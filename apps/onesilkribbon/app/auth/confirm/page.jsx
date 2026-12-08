'use client'
import { useEffect } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { Suspense } from 'react'
import { safeNextPath } from '@osr/core/lib/safe-next'

// 这个页面现在只是一个过渡页，session 已在服务端完成
function ConfirmContent() {
  const router = useRouter()
  const searchParams = useSearchParams()

  useEffect(() => {
    // next 来自 URL，必须过滤成站内路径再拿来跳转（见 safe-next.js）
    const next = safeNextPath(searchParams.get('next'))
    router.replace(next)
  }, [router, searchParams])

  return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--cream)' }}>
      <div style={{ textAlign: 'center' }}>
        <div className="account-spinner" style={{ width: 24, height: 24, margin: '0 auto 16px' }} />
        <p role="status" style={{ fontSize: 12, color: 'var(--taupe)', letterSpacing: '.06em' }}>Signing you in…</p>
      </div>
    </div>
  )
}

export default function AuthConfirmPage() {
  return (
    <Suspense fallback={null}>
      <ConfirmContent />
    </Suspense>
  )
}
