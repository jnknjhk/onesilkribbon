'use client'
import { useMemo, useState } from 'react'
import Link from 'next/link'
import Image from 'next/image'

const PAGE_SIZE = 10

export default function JournalListClient({ posts = [] }) {
  const [category, setCategory] = useState('all')
  const [page, setPage] = useState(1)

  const categories = useMemo(
    () => [...new Set(posts.map(p => (p.category || '').trim()).filter(Boolean))],
    [posts],
  )
  const filtered = useMemo(
    () => (category === 'all' ? posts : posts.filter(p => (p.category || '').trim() === category)),
    [posts, category],
  )
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const currentPage = Math.min(page, totalPages)
  const visible = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE)

  return (
    <>
      {categories.length > 1 && (
        <div role="group" aria-label="Filter articles by category" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', padding: '28px 0 12px', borderBottom: '1px solid var(--sand)' }}>
          {['all', ...categories].map(cat => {
            const active = category === cat
            return (
              <button
                key={cat}
                type="button"
                aria-pressed={active}
                onClick={() => { setCategory(cat); setPage(1) }}
                style={{
                  minHeight: 38, padding: '6px 14px', cursor: 'pointer',
                  border: `1px solid ${active ? 'var(--ink)' : 'var(--warm)'}`,
                  background: active ? 'var(--ink)' : 'transparent',
                  color: active ? '#fff' : 'var(--osr-muted)',
                  fontFamily: 'var(--font-body)', fontSize: 10, letterSpacing: '.18em', textTransform: 'uppercase',
                }}
              >
                {cat === 'all' ? `All (${posts.length})` : cat}
              </button>
            )
          })}
        </div>
      )}

      {visible.length === 0 ? (
        <p style={{ padding: '60px 0', color: 'var(--osr-muted)', fontSize: 13 }}>No articles in this category yet.</p>
      ) : visible.map(post => (
        <Link key={post.slug} href={`/journal/${post.slug}`} className="post-row" style={{ textDecoration: 'none', display: 'block' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '160px 1fr 40px', padding: '40px 0', borderBottom: '1px solid var(--sand)', alignItems: 'start', gap: 40 }} className="post-row-inner">
            <div>
              <p style={{ fontSize: 9, letterSpacing: '.2em', textTransform: 'uppercase', color: 'var(--osr-gold)', marginBottom: 6 }}>{post.category}</p>
              <time dateTime={post.published_at || undefined} style={{ display: 'block', fontSize: 10, color: 'var(--osr-muted)', letterSpacing: '.06em' }}>{post.formattedDate}</time>
              {post.read_time && <p style={{ fontSize: 10, color: 'var(--osr-muted)', marginTop: 4 }}>{post.read_time}</p>}
            </div>
            <div style={{ display: 'flex', gap: 24, alignItems: 'start' }}>
              {post.displayCover && (
                <div style={{ width: 80, height: 80, flexShrink: 0, overflow: 'hidden', background: 'var(--sand)', position: 'relative' }}>
                  <Image src={post.displayCover} alt="" fill sizes="80px" style={{ objectFit: 'cover' }} />
                </div>
              )}
              <div>
                <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 24, fontWeight: 300, color: 'var(--ink)', marginBottom: 12, lineHeight: 1.2 }}>{post.displayTitle}</h2>
                {post.displayExcerpt && <p style={{ fontSize: 15, fontWeight: 400, color: 'var(--osr-muted)', lineHeight: 1.9 }}>{post.displayExcerpt}</p>}
              </div>
            </div>
            <div style={{ fontSize: 20, color: 'var(--osr-muted)', paddingTop: 4 }}>→</div>
          </div>
        </Link>
      ))}

      {totalPages > 1 && (
        <nav aria-label="Journal pagination" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '32px 0 0', gap: 16 }}>
          <button
            type="button"
            disabled={currentPage <= 1}
            onClick={() => setPage(p => Math.max(1, p - 1))}
            style={{ minHeight: 44, padding: '8px 18px', border: '1px solid var(--warm)', background: 'transparent', color: 'var(--ink)', cursor: currentPage <= 1 ? 'not-allowed' : 'pointer', opacity: currentPage <= 1 ? 0.45 : 1, fontSize: 11, letterSpacing: '.16em', textTransform: 'uppercase' }}
          >
            ← Previous
          </button>
          <span style={{ fontSize: 11, letterSpacing: '.14em', color: 'var(--osr-muted)' }}>Page {currentPage} of {totalPages}</span>
          <button
            type="button"
            disabled={currentPage >= totalPages}
            onClick={() => setPage(p => Math.min(totalPages, p + 1))}
            style={{ minHeight: 44, padding: '8px 18px', border: '1px solid var(--warm)', background: 'transparent', color: 'var(--ink)', cursor: currentPage >= totalPages ? 'not-allowed' : 'pointer', opacity: currentPage >= totalPages ? 0.45 : 1, fontSize: 11, letterSpacing: '.16em', textTransform: 'uppercase' }}
          >
            Next →
          </button>
        </nav>
      )}
    </>
  )
}
