'use client'
import { useEffect, useRef } from 'react'
import { CONSENT_EVENT } from '@/lib/consent'
import { trackProductEvent } from '@/lib/storefront-analytics'

const SEP = '\u0000'
const skuText = value => typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 200) : ''
const viewMarker = productId => `view${SEP}${productId}`
const skuPrefix = productId => `sku${SEP}${productId}${SEP}`
const skuMarker = (productId, sku) => `${skuPrefix(productId)}${sku.id}${SEP}${skuText(sku.sku_code) || sku.id}`

export function useProductAnalytics(product, sku) {
  // One Set keeps mount state: a view marker per product and its last reported SKU.
  const reported = useRef(new Set())
  useEffect(() => {
    const report = () => {
      if (!product?.id || !sku?.id) return
      const keys = reported.current
      const viewed = viewMarker(product.id)
      const marker = skuMarker(product.id, sku)
      const prefix = skuPrefix(product.id)
      const rememberSku = () => {
        for (const key of [...keys]) if (key.startsWith(prefix)) keys.delete(key)
        keys.add(marker)
      }
      if (!keys.has(viewed)) {
        if (trackProductEvent('view_item', product, sku)) {
          keys.add(viewed)
          rememberSku()
        }
        return
      }
      if (keys.has(marker)) return
      if (trackProductEvent('select_item', product, sku)) rememberSku()
    }
    report()
    window.addEventListener(CONSENT_EVENT, report)
    window.addEventListener('storage', report)
    return () => {
      window.removeEventListener(CONSENT_EVENT, report)
      window.removeEventListener('storage', report)
    }
  }, [product, sku])
}
