import { normalizeMediaUrl } from '@/lib/media-url.mjs'

export default function FullResolutionImageLink({ src, originalSrc }) {
  const original = normalizeMediaUrl(originalSrc)
  if (!src || !original || original === src) return null
  return (
    <a className="osr-textlink" href={original} target="_blank" rel="noopener noreferrer nofollow"
      style={{ display: 'inline-block', marginTop: 12 }}>
      View full-resolution photo
    </a>
  )
}
