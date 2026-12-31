import { revalidatePath, revalidateTag } from 'next/cache'
import { PRODUCT_DETAIL_CACHE_TAG } from '@/lib/product-detail-cache'
import { STOREFRONT_CATALOG_CACHE_TAG, STOREFRONT_JOURNAL_CACHE_TAG, STOREFRONT_SETTINGS_CACHE_TAG, STOREFRONT_SITE_IMAGES_CACHE_TAG, STOREFRONT_TRANSLATIONS_CACHE_TAG } from '@/lib/cache-tags'

export function revalidateProductDetails() {
  revalidateTag(PRODUCT_DETAIL_CACHE_TAG, { expire: 0 })
}

// 后台写入后主动让前台 ISR 失效；否则首页/系列/商品页最多要等 60 秒才更新。
export function revalidateCatalog() {
  revalidateProductDetails()
  revalidateTag(STOREFRONT_CATALOG_CACHE_TAG, { expire: 0 })
  revalidatePath('/')
  revalidatePath('/[lang]', 'page')
  revalidatePath('/collections')
  revalidatePath('/[lang]/collections', 'page')
  revalidatePath('/collections/silk-ribbons')
  revalidatePath('/collections/[slug]', 'page')
  revalidatePath('/[lang]/collections/[slug]', 'page')
  revalidatePath('/collections/[slug]/[productSlug]', 'page')
  revalidatePath('/collections/silk-fabric/types/[type]', 'page')
  revalidatePath('/[lang]/collections/silk-fabric/types/[type]', 'page')
  revalidatePath('/sitemap.xml')
  revalidatePath('/api/google-feed')
}

export function revalidateSiteImages() {
  revalidateTag(STOREFRONT_SITE_IMAGES_CACHE_TAG, { expire: 0 })
  revalidatePath('/')
  revalidatePath('/[lang]', 'page')
  revalidatePath('/about')
  revalidatePath('/[lang]/about', 'page')
  revalidatePath('/collections')
  revalidatePath('/[lang]/collections', 'page')
  revalidatePath('/collections/silk-ribbons')
  revalidatePath('/collections/[slug]', 'page')
  revalidatePath('/[lang]/collections/[slug]', 'page')
  revalidatePath('/collections/[slug]/[productSlug]', 'page')
}

export function revalidateJournal() {
  revalidateTag(STOREFRONT_JOURNAL_CACHE_TAG, { expire: 0 })
  revalidatePath('/')
  revalidatePath('/journal')
  revalidatePath('/journal/[slug]', 'page')
  revalidatePath('/sitemap.xml')
}

export function revalidateSettings() {
  revalidateProductDetails()
  revalidateTag(STOREFRONT_SETTINGS_CACHE_TAG, { expire: 0 })
  revalidatePath('/')
  revalidatePath('/[lang]', 'page')
  revalidatePath('/faq')
  revalidatePath('/[lang]/faq', 'page')
  revalidatePath('/shipping-returns')
  revalidatePath('/collections/[slug]/[productSlug]', 'page')
}

export function revalidateTranslations() {
  revalidateTag(STOREFRONT_TRANSLATIONS_CACHE_TAG, { expire: 0 })
}
