import Link from 'next/link'

export default function AdminNotFound() {
  return (
    <div style={{ minHeight: '60vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '32px 20px' }}>
      <div style={{ maxWidth: 440, width: '100%', background: 'var(--surface, #fff)', border: '1px solid var(--border, #e5e7eb)', borderRadius: 12, padding: '28px 24px', textAlign: 'center' }}>
        <div style={{ fontSize: 12, letterSpacing: '.12em', color: 'var(--text-3, #78716c)', marginBottom: 8 }}>404</div>
        <h1 style={{ fontSize: 20, fontWeight: 600, margin: '0 0 12px', color: 'var(--text, #1c1714)' }}>找不到这个后台页面</h1>
        <p style={{ fontSize: 13, lineHeight: 1.7, color: 'var(--text-2, #57534e)', margin: '0 0 20px' }}>
          该记录可能已被删除，或页面地址有误。请返回工作台或常用列表继续操作。
        </p>
        <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
          <Link
            href="/admin"
            style={{ padding: '9px 18px', borderRadius: 8, background: '#1c1714', color: '#fff', fontSize: 13, textDecoration: 'none' }}
          >
            返回工作台
          </Link>
          <Link
            href="/admin/orders"
            style={{ padding: '9px 16px', borderRadius: 8, border: '1px solid var(--border, #d6d3d1)', color: 'var(--text, #1c1714)', fontSize: 13, textDecoration: 'none' }}
          >
            订单列表
          </Link>
          <Link
            href="/admin/products"
            style={{ padding: '9px 16px', borderRadius: 8, border: '1px solid var(--border, #d6d3d1)', color: 'var(--text, #1c1714)', fontSize: 13, textDecoration: 'none' }}
          >
            商品列表
          </Link>
        </div>
      </div>
    </div>
  )
}
