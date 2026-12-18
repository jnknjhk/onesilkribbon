'use client'
import { useEffect } from 'react'
import Link from 'next/link'
import * as Sentry from '@sentry/nextjs'

export default function AdminError({ error, reset }) {
  useEffect(() => {
    console.error('[admin-error]', error)
    Sentry.captureException(error, { tags: { area: 'admin' } })
  }, [error])

  return (
    <div style={{ minHeight: '60vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '32px 20px' }}>
      <div style={{ maxWidth: 460, width: '100%', background: 'var(--surface, #fff)', border: '1px solid var(--border, #e5e7eb)', borderRadius: 12, padding: '28px 24px', textAlign: 'center' }}>
        <div style={{ fontSize: 12, letterSpacing: '.12em', color: '#b42318', marginBottom: 8 }}>后台页面异常</div>
        <h1 style={{ fontSize: 20, fontWeight: 600, margin: '0 0 12px', color: 'var(--text, #1c1714)' }}>页面加载或渲染出错</h1>
        <p style={{ fontSize: 13, lineHeight: 1.7, color: 'var(--text-2, #57534e)', margin: '0 0 16px' }}>
          刚才的操作没有丢失已保存的数据库记录。你可以重试当前页面，或先返回工作台或订单列表继续处理。
        </p>
        {error?.digest && (
          <p style={{ fontSize: 12, color: 'var(--text-3, #78716c)', fontFamily: 'monospace', margin: '0 0 20px' }}>
            错误编号：{error.digest}
          </p>
        )}
        <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={reset}
            style={{ padding: '9px 18px', borderRadius: 8, border: 'none', background: '#1c1714', color: '#fff', fontSize: 13, cursor: 'pointer' }}
          >
            重试当前页面
          </button>
          <Link
            href="/admin"
            style={{ padding: '9px 16px', borderRadius: 8, border: '1px solid var(--border, #d6d3d1)', color: 'var(--text, #1c1714)', fontSize: 13, textDecoration: 'none' }}
          >
            返回工作台
          </Link>
          <Link
            href="/admin/orders"
            style={{ padding: '9px 16px', borderRadius: 8, border: '1px solid var(--border, #d6d3d1)', color: 'var(--text, #1c1714)', fontSize: 13, textDecoration: 'none' }}
          >
            前往订单列表
          </Link>
        </div>
      </div>
    </div>
  )
}
