'use client'

import { clientDisplayImageUrl } from './display-image-client.mjs'

export default function displayImageLoader({ src, width }) {
  return clientDisplayImageUrl(src, width)
}
