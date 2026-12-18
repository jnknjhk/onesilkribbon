import { pageMetadata } from '@/lib/page-metadata'
import { breadcrumbList, safeJsonLd } from '@/lib/safe-json-ld'
import { formatJournalDate } from '@/lib/journal-text'
import { cache } from 'react'
import { supabaseAdmin as supabaseServer } from '@osr/core/lib/supabase'
import Link from 'next/link'
import Image from 'next/image'
import { displayImageUrl } from '@/lib/display-image'

export const revalidate = 60

// Share one successful snapshot between the page and its indexability decision.
const getPublishedPosts = cache(async () => {
  const { data, error } = await supabaseServer
    .from('journal_posts')
    .select('slug, title, category, excerpt, cover_image, read_time, published_at')
    .eq('is_published', true)
    .order('published_at', { ascending: false })
  if (error) throw new Error('Unable to load journal articles. Please try again.')
  return data || []
})

export async function generateMetadata() {
  const posts = await getPublishedPosts()
  return {
    ...pageMetadata({
      title: 'Silk Ribbon Journal: Stories & Craft Ideas',
      description: 'Explore the One Silk Ribbon journal for wedding styling ideas, silk ribbon craft guides and behind-the-scenes stories from our studio.',
      path: '/journal',
    }),
    ...(posts.length === 0 ? { robots: { index: false, follow: true } } : {}),
  }
}

export default async function JournalPage() {
  const posts = await getPublishedPosts()

  return (
    <>
      {posts.length > 0 && <JournalIndexSchema posts={posts} />}
      <div style={{ paddingTop: 68, background: 'var(--cream)', minHeight: '100vh' }}>
        <div style={{ borderBottom: '1px solid var(--sand)', padding: '80px 60px 72px', maxWidth: 1360, margin: '0 auto' }} className="journal-header-pad">
          <p style={{ fontSize: 9, letterSpacing: '.38em', textTransform: 'uppercase', color: 'var(--osr-gold)', marginBottom: 16 }}>Journal</p>
          <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 56, fontWeight: 300, lineHeight: 1.08, color: 'var(--ink)' }} className="journal-h1">
            Stories &amp; Guides
          </h1>
        </div>

        <div style={{ maxWidth: 1360, margin: '0 auto', padding: '0 60px' }} className="journal-pad">
          {(!posts || posts.length === 0) ? (
            <p style={{ padding: '60px 0', color: 'var(--taupe)', fontSize: 13 }}>No articles yet.</p>
          ) : posts.map((post) => (
            <Link key={post.slug} href={`/journal/${post.slug}`} className="post-row" style={{ textDecoration: 'none', display: 'block' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '160px 1fr 40px', padding: '40px 0', borderBottom: '1px solid var(--sand)', alignItems: 'start', gap: 40 }} className="post-row-inner">
                <div>
                  <p style={{ fontSize: 9, letterSpacing: '.2em', textTransform: 'uppercase', color: 'var(--osr-gold)', marginBottom: 6 }}>{post.category}</p>
                  <time dateTime={post.published_at || undefined} style={{ display: 'block', fontSize: 10, color: 'var(--osr-muted)', letterSpacing: '.06em' }}>{formatJournalDate(post.published_at)}</time>
                  {post.read_time && <p style={{ fontSize: 10, color: 'var(--osr-muted)', marginTop: 4 }}>{post.read_time}</p>}
                </div>
                <div style={{ display: 'flex', gap: 24, alignItems: 'start' }}>
                  {post.cover_image && (
                    <div style={{ width: 80, height: 80, flexShrink: 0, overflow: 'hidden', background: 'var(--sand)', position: 'relative' }}>
                      <Image src={displayImageUrl(post.cover_image)} alt="" fill sizes="80px" style={{ objectFit: 'cover' }} />
                    </div>
                  )}
                  <div>
                    <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 24, fontWeight: 300, color: 'var(--ink)', marginBottom: 12, lineHeight: 1.2 }}>{post.title}</h2>
                    {post.excerpt && <p style={{ fontSize: 15, fontWeight: 400, color: 'var(--taupe)', lineHeight: 1.9 }}>{post.excerpt}</p>}
                  </div>
                </div>
                <div style={{ fontSize: 20, color: 'var(--osr-muted)', paddingTop: 4 }}>→</div>
              </div>
            </Link>
          ))}
        </div>

        <div style={{ maxWidth: 1360, margin: '0 auto', padding: '60px 60px 100px' }} className="journal-pad">
          <Link href="/" style={{ fontSize: 9, letterSpacing: '.28em', textTransform: 'uppercase', color: 'var(--osr-muted)', textDecoration: 'none', borderBottom: '1px solid var(--warm)', paddingBottom: 4 }}>
            ← Back to Home
          </Link>
        </div>
      </div>


    </>
  )
}

function JournalIndexSchema({ posts }) {
  const origin = 'https://onesilkribbon.com'
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'Blog',
    name: 'One Silk Ribbon Journal',
    description: 'Wedding styling ideas, silk ribbon craft guides and behind-the-scenes stories from One Silk Ribbon.',
    url: `${origin}/journal`,
    inLanguage: 'en-GB',
    publisher: { '@id': `${origin}/#organization` },
    breadcrumb: breadcrumbList([
      { title: 'One Silk Ribbon', path: '/' },
      { title: 'Journal', path: '/journal' },
    ], origin),
    blogPost: posts.map(post => ({
      '@type': 'BlogPosting',
      headline: post.title,
      url: `${origin}/journal/${encodeURIComponent(post.slug)}`,
      ...(post.published_at ? { datePublished: post.published_at } : {}),
    })),
  }
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(schema) }} />
}
