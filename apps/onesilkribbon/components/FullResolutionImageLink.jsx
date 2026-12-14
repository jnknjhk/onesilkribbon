import { normalizeMediaUrl } from '@/lib/media-url.mjs'
import { displayImageUrl } from '@/lib/display-image'

export default function FullResolutionImageLink({ src }) {
  src = normalizeMediaUrl(src)
  if (!src || displayImageUrl(src) === src) return null
  return (
    <a className="osr-textlink" href={src} target="_blank" rel="noopener noreferrer nofollow"
      style={{ display: 'inline-block', marginTop: 12 }}>
      View full-resolution photo
    </a>
  )
}
