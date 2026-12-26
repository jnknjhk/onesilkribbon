import { pageMetadata } from '@/lib/page-metadata'
import { breadcrumbList, safeJsonLd } from '@/lib/safe-json-ld'
import { formatJournalDate } from '@/lib/journal-text'
import { storefrontCopy } from '@/lib/storefront-copy'
import { cache } from 'react'
import { supabaseAdmin as supabaseServer } from '@osr/core/lib/supabase'
import Link from 'next/link'
import { displayImageUrl } from '@/lib/display-image'
import JournalListClient from '@/components/journal/JournalListClient'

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
            <p style={{ padding: '60px 0', color: 'var(--osr-muted)', fontSize: 13 }}>No articles yet.</p>
          ) : (
            <JournalListClient
              posts={posts.map(post => ({
                ...post,
                formattedDate: formatJournalDate(post.published_at),
                displayCover: post.cover_image ? displayImageUrl(post.cover_image) : null,
                displayTitle: storefrontCopy(post.title),
                displayExcerpt: post.excerpt ? storefrontCopy(post.excerpt) : '',
              }))}
            />
          )}
        </div>

        <div style={{ maxWidth: 1360, margin: '0 auto', padding: '60px 60px 100px', display: 'flex', gap: 28, flexWrap: 'wrap', alignItems: 'center' }} className="journal-pad">
          <Link href="/" style={{ fontSize: 9, letterSpacing: '.28em', textTransform: 'uppercase', color: 'var(--osr-muted)', textDecoration: 'none', borderBottom: '1px solid var(--warm)', paddingBottom: 4 }}>
            ← Back to Home
          </Link>
          <Link href="/collections/silk-ribbons" style={{ fontSize: 9, letterSpacing: '.28em', textTransform: 'uppercase', color: 'var(--osr-gold)', textDecoration: 'none', borderBottom: '1px solid var(--warm)', paddingBottom: 4 }}>
            Shop Silk Ribbons →
          </Link>
          <Link href="/collections/silk-fabric" style={{ fontSize: 9, letterSpacing: '.28em', textTransform: 'uppercase', color: 'var(--osr-gold)', textDecoration: 'none', borderBottom: '1px solid var(--warm)', paddingBottom: 4 }}>
            Shop Silk Fabric by the Metre →
          </Link>
          <Link href="/ribbon-guide" style={{ fontSize: 9, letterSpacing: '.28em', textTransform: 'uppercase', color: 'var(--osr-muted)', textDecoration: 'none', borderBottom: '1px solid var(--warm)', paddingBottom: 4 }}>
            Ribbon Guide →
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
