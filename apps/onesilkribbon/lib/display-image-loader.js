'use client'

import { displayImageUrl } from './display-image'

export default function displayImageLoader({ src, width }) {
  return displayImageUrl(src, width)
}
