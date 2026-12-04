import { revalidatePath, revalidateTag } from 'next/cache'
import { PRODUCT_DETAIL_CACHE_TAG } from '@/lib/product-detail-cache'

export function revalidateProductDetails() {
  revalidateTag(PRODUCT_DETAIL_CACHE_TAG, { expire: 0 })
}

// 后台写入后主动让前台 ISR 失效；否则首页/系列/商品页最多要等 60 秒才更新。
export function revalidateCatalog() {
  revalidateProductDetails()
  revalidatePath('/')
  revalidatePath('/collections')
  revalidatePath('/collections/silk-ribbons')
  revalidatePath('/collections/[slug]', 'page')
  revalidatePath('/collections/[slug]/[productSlug]', 'page')
  revalidatePath('/collections/silk-fabric/types/[type]', 'page')
  revalidatePath('/sitemap.xml')
  revalidatePath('/api/google-feed')
}

export function revalidateSiteImages() {
  revalidatePath('/')
  revalidatePath('/about')
  revalidatePath('/collections')
  revalidatePath('/collections/[slug]', 'page')
  revalidatePath('/collections/[slug]/[productSlug]', 'page')
}

export function revalidateSettings() {
  revalidatePath('/')
  revalidatePath('/collections/[slug]/[productSlug]', 'page')
}
