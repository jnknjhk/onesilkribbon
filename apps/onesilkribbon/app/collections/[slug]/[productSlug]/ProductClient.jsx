'use client'
import { T, ProductName, ProductDescription, useLanguage, translatedDelivery } from '@/components/Language'
import { useMarket } from '@/components/Market'
import { STANDARD_RETURN_DAYS } from '@/lib/merchant-return-policy'
import { useState, useEffect, useRef, useMemo, useSyncExternalStore } from 'react'
import Link from 'next/link'
import dynamic from 'next/dynamic'
import NextImage from 'next/image'
import FullResolutionImageLink from '@/components/FullResolutionImageLink'
import ProductMiniFaq from '@/components/ProductMiniFaq'
import ProductReviews from '@/components/ProductReviews'
import { FreeShippingProgress, PaymentMethodsStrip } from '@/components/ProductPurchaseExtras'
import { useRouter } from 'next/navigation'
import { useCart } from '@/lib/cart'
import { skuAttributes, matchSku, merchantVariantAttributes, variantUrl } from '@/lib/product-variants'
import { shippingDescription, formatGBP } from '@/lib/pricing'
import { languageTag, localPath } from '@/lib/locale-paths'
import { useShippingSettings } from '@/lib/use-shipping-settings'
import { productOptionGroups, selectionIsComplete, selectedOptionRows, selectNextAttributes, displayAttributeLabel } from '@/lib/product-selection'
import { estimatedDeliveryRange } from '@/lib/delivery-estimate'
import { translateSpecValue, translateMultilineText } from '@/lib/product-i18n'
import { useProductAnalytics } from '@/lib/use-product-analytics'
import { trackProductEvent, trackBeginCheckout } from '@/lib/storefront-analytics'
import { clientDisplayImageUrl } from '@/lib/display-image-client.mjs'

export const FabricProductClient = dynamic(() => import('@/components/fabric/FabricProductClient'))

const EMPTY_LIST = []
const NOOP_SUBSCRIBE = () => () => {}
const SMALL_FAMILY_PREFETCH_LIMIT = 12
const PRELOADED_IMAGES = new Set()
let familySwitchTimestamp = 0

function preloadFamilyImage(src) {
  if (typeof window === 'undefined' || !src) return
  const resolved = clientDisplayImageUrl(src, 960) || src
  if (PRELOADED_IMAGES.has(resolved)) return
  PRELOADED_IMAGES.add(resolved)
  const img = new window.Image()
  img.decoding = 'async'
  img.src = resolved
}

function isPlainLeftClick(event) {
  return !event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey
}

function safe(val) {
  if (val === null || val === undefined) return ''
  if (typeof val === 'object') return JSON.stringify(val)
  return String(val)
}
function safeNum(val) { const n = parseFloat(val); return isNaN(n) ? 0 : n }

const SILK_CARE_SECTIONS = [
  { title: 'Washing', items: ['Hand wash gently in cool water with a mild detergent', 'Do not wring — lay flat to dry away from direct sunlight', 'Avoid soaking for extended periods'] },
  { title: 'Ironing & Storage', items: ['Iron on a low silk setting using a pressing cloth', 'Store rolled or flat, away from moisture and heat', 'Avoid contact with perfume, hairspray, or harsh chemicals'] },
  { title: 'Handling', items: ['Handle with clean, dry hands to preserve the natural sheen', 'Keep away from sharp objects that may snag the delicate fibres'] },
]

const CRINKLE_CARE_SECTIONS = [
  { title: 'Preserving the Crinkle', items: ['Do not iron flat — heat and pressure will remove the hand-crinkled finish', 'To refresh the texture, lightly mist with cool water, twist lengthwise and air-dry completely'] },
  { title: 'Washing & Storage', items: ['If needed, rinse gently in cool water with mild pH-neutral silk detergent without soaking', 'Store wound loosely on its wooden spool away from direct sunlight, moisture and perfume'] },
]

// 图片 alt 决定这张图能不能被 Google 图片搜索检索到。丝带是极度视觉化的商品，
// 图片搜索是实打实的流量来源，而缩略图原来写死的 "view 1/2/3" 完全没有信息量。
// 没有逐图的人工描述，就用商品自己的数据拼：商品名 + 所属系列（+ 第几张）。
// 只用库里已有的事实，不替商品编造材质或用途——alt 写错比写少更糟。
function imageAlt(product, i = 0, total = 1) {
  const name = safe(product?.name) || 'One Silk Ribbon product'
  const collection = safe(product?.collection).replace(/-/g, ' ').trim()
  const base = collection ? `${name} — ${collection}` : name
  return total > 1 ? `${base}, photo ${i + 1} of ${total}` : base
}

function ProductFamilyNav({ active, choices, className, label, heading, attribute, optionsKey, preserveAttribute, swatches, router, pendingChoice, onSelectChoice }) {
  const { t } = useLanguage()
  const [warmedIds, setWarmedIds] = useState(() => new Set())
  const autoPrefetch = choices.length > 1 && choices.length <= SMALL_FAMILY_PREFETCH_LIMIT
  const choiceHref = choice => {
    const targetSku = preserveAttribute && attribute ? choice[optionsKey]?.[attribute] : null
    return targetSku && targetSku !== choice.firstSkuId ? variantUrl(choice.path, { id: targetSku }) : choice.path
  }

  // Small families (e.g. the 7 hand-torn silk ribbon colours or wooden spools)
  // pre-warm sibling hero photos while idle; <Link prefetch={true}> already
  // caches full sibling RSC payloads for 5 minutes in Next.js Router Cache.
  useEffect(() => {
    if (!active || !autoPrefetch || typeof window === 'undefined') return
    if (navigator.connection?.saveData) return
    let cancelled = false
    const siblings = choices.filter(choice => choice.id !== active.id)
    const run = () => {
      if (cancelled) return
      for (const choice of siblings) {
        if (choice.image) preloadFamilyImage(choice.image)
      }
    }
    const idleId = typeof window.requestIdleCallback === 'function'
      ? window.requestIdleCallback(run, { timeout: 1200 })
      : window.setTimeout(run, 250)
    return () => {
      cancelled = true
      if (typeof window.cancelIdleCallback === 'function') window.cancelIdleCallback(idleId)
      else window.clearTimeout(idleId)
    }
  }, [active, autoPrefetch, choices])

  if (!active) return null
  const displayActive = pendingChoice || active

  const warmChoice = (choice, href) => {
    if (!autoPrefetch) {
      setWarmedIds(prev => {
        if (prev.has(choice.id)) return prev
        const next = new Set(prev)
        next.add(choice.id)
        return next
      })
      try { router?.prefetch?.(href) } catch {}
    }
    if (choice.image) preloadFamilyImage(choice.image)
  }

  return (
    <nav className={className} aria-label={t(label)}>
      <p>
        <T>{heading}</T> · <T>{displayActive.name}</T>
        {pendingChoice && <span className="family-switching-dot" aria-live="polite"> …</span>}
      </p>
      <ul>
        {choices.map(choice => {
          const href = choiceHref(choice)
          const isCurrent = choice.id === active.id
          const isPending = pendingChoice?.id === choice.id
          const shouldPrefetch = autoPrefetch || warmedIds.has(choice.id)
          const names = swatches ? { 'aria-label': choice.name, title: choice.name } : {}
          const content = swatches
            ? choice.image
              ? <NextImage src={choice.image} alt="" width={42} height={42} loading="lazy" />
              : <span aria-hidden="true">{choice.name.slice(0, 2)}</span>
            : <T>{choice.name}</T>
          return <li key={choice.id}>
            {isCurrent
              ? <span className={swatches ? 'current-colour' : undefined} aria-current="page" {...names}>{content}</span>
              : <Link
                  href={href}
                  prefetch={shouldPrefetch ? true : false}
                  scroll={false}
                  className={isPending ? 'is-pending' : undefined}
                  aria-busy={isPending || undefined}
                  onMouseEnter={() => warmChoice(choice, href)}
                  onFocus={() => warmChoice(choice, href)}
                  onTouchStart={() => warmChoice(choice, href)}
                  onClick={event => {
                    if (!isPlainLeftClick(event)) return
                    familySwitchTimestamp = Date.now()
                    onSelectChoice?.(choice)
                  }}
                  {...names}
                >{content}</Link>}
          </li>
        })}
      </ul>
    </nav>
  )
}

export default function ProductClient({ initialProduct, initialSkus, initialSku, initialShippingSettings, slug, related, colours = EMPTY_LIST, colourNote, spoolSizes = EMPTY_LIST, initialReviews = null, originalImages = {} }) {
  const { t, lang } = useLanguage()
  const { money: marketMoney, shippingMoney: marketShipMoney, thresholdMoney: marketThresholdMoney, shipping: marketShipping, currency, ready } = useMarket()
  const fmt = !ready ? marketMoney : currency === 'GBP' ? amount => formatGBP(amount, languageTag(lang)) : marketMoney
  const fmtShip = !ready ? marketShipMoney : currency === 'GBP' ? amount => formatGBP(amount, languageTag(lang)) : marketShipMoney
  const fmtThreshold = !ready ? marketThresholdMoney : currency === 'GBP' ? amount => formatGBP(amount, languageTag(lang)) : marketThresholdMoney
  const router = useRouter()
  const product = initialProduct || null
  const skus = initialSkus || EMPTY_LIST
  const relatedProducts = related || []
  const { settings: baseShipping, error: shippingError, retry: retryShipping } = useShippingSettings(initialShippingSettings)
  const shippingSettings = marketShipping || baseShipping
  const [imgIdx, setImgIdx] = useState(0)
  const [qty, setQty] = useState(1)
  const [added, setAdded] = useState(false)
  const [buyingNow, setBuyingNow] = useState(false)
  const [tab, setTab] = useState('description')
  const [selectedAttrs, setSelectedAttrs] = useState(() => skuAttributes(product, initialSku))
  // Derive immediately: an effect leaves a render where the chosen option and
  // the SKU sent to the basket disagree.
  const selectedSku = matchSku(product, skus, selectedAttrs, initialSku)
  const attributeOptions = useMemo(() => productOptionGroups(product, skus), [product, skus])
  const selectionComplete = selectionIsComplete(attributeOptions, selectedAttrs)
  useProductAnalytics(product, selectionComplete ? selectedSku : null)
  const addedTimer = useRef(null)
  const thumbnailStrip = useRef(null)
  const buyControlsRef = useRef(null)
  const userInteractedRef = useRef(false)
  const touchStartX = useRef(null)
  const [galleryTouched, setGalleryTouched] = useState(false)
  const [userInteracted, setUserInteracted] = useState(false)
  const [pendingColour, setPendingColour] = useState(null)
  const [pendingSpool, setPendingSpool] = useState(null)
  const [lightboxOpen, setLightboxOpen] = useState(false)
  const [showStickyBar, setShowStickyBar] = useState(false)
  const hydrated = useSyncExternalStore(NOOP_SUBSCRIBE, () => true, () => false)
  const deliveryWindow = hydrated ? estimatedDeliveryRange(new Date(), languageTag(lang)) : ''
  useEffect(() => () => clearTimeout(addedTimer.current), [])
  useEffect(() => {
    if (!pendingColour && !pendingSpool) return
    const timer = window.setTimeout(() => {
      setPendingColour(null)
      setPendingSpool(null)
    }, 8000)
    return () => window.clearTimeout(timer)
  }, [pendingColour, pendingSpool])
  useEffect(() => {
    if (!userInteractedRef.current || !selectedSku?.id || typeof window === 'undefined') return
    const url = new URL(window.location.href)
    if (url.searchParams.get('sku') === selectedSku.id) return
    url.searchParams.set('sku', selectedSku.id)
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash)
  }, [selectedSku?.id])
  useEffect(() => {
    const el = buyControlsRef.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      ([entry]) => setShowStickyBar(!entry.isIntersecting && entry.boundingClientRect.top < 0),
      { threshold: 0 },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [product?.id])
  const addItem = useCart(state => state.addItem)
  const basketItems = useCart(state => state.items)

  // ── 图片优先级：SKU图片 > 属性选项图片 > 产品主图 ──────────────────────
  // 注意：直接用 selectedAttrs 计算，不依赖异步更新的 selectedSku
  const images = useMemo(() => {
    const productImages = Array.isArray(product?.images) ? product.images : []
    const attrConfig = product?.attribute_config || []
    let next = productImages

    // 按顺序找 attribute_config 里当前选中值有图的属性
    let attrImage = null
    for (const attr of attrConfig) {
      const selectedVal = selectedAttrs[attr.name]
      if (!selectedVal) continue
      const opt = (attr.options || []).find(o => {
        const val = typeof o === 'object' ? o.value : o
        return val === selectedVal
      })
      if (opt && typeof opt === 'object' && opt.image && opt.image.trim()) {
        attrImage = opt.image
        break
      }
    }

    if (attrImage) {
      next = [attrImage, ...productImages.filter(img => img !== attrImage)]
    }
    if (Array.isArray(selectedSku?.images) && selectedSku.images.length) next = selectedSku.images
    return next
  }, [product, selectedAttrs, selectedSku])
  const minPrice = useMemo(
    () => (skus.length > 0 ? Math.min(...skus.map(s => safeNum(s.price_gbp)).filter(p => p > 0)) : 0),
    [skus],
  )
  const optionRows = useMemo(() => selectedOptionRows(product, selectedSku), [product, selectedSku])
  const specificationRows = useMemo(
    () => (Array.isArray(product?.specifications)
      ? product.specifications.filter(s => s.key?.trim() && s.value?.toString().trim())
      : []),
    [product],
  )

  // Move only the thumbnail strip; scrolling the document here would pull a
  // mobile customer away from the photo or the selected product options.
  useEffect(() => {
    const strip = thumbnailStrip.current
    const selected = strip?.querySelector('[aria-pressed="true"]')
    if (!selected) return
    const left = selected.offsetLeft
    const right = left + selected.offsetWidth
    if (left < strip.scrollLeft) strip.scrollTo({ left, behavior: 'instant' })
    else if (right > strip.scrollLeft + strip.clientWidth) strip.scrollTo({ left: right - strip.clientWidth, behavior: 'instant' })
  }, [imgIdx, selectedSku, selectedAttrs])

  // 切换到不同商品（slug 变化）时重置选择状态，不重新请求数据——SSR 已经把数据备好了
  useEffect(() => {
    setSelectedAttrs(skuAttributes(product, initialSku))
    setImgIdx(0)
    setQty(1)
    setPendingColour(null)
    setPendingSpool(null)
    // 同系列内切换颜色或木轴尺寸时保留当前滚动位置，避免手机端画面突然跳回顶部；
    // 从首页或系列页点进新商品时仍强制归零，避免嵌套路由残留上次滚动位置。
    const recentFamilySwitch = familySwitchTimestamp > 0 && (Date.now() - familySwitchTimestamp) < 10000
    familySwitchTimestamp = 0
    if (!recentFamilySwitch) {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' })
    }
  }, [slug, product, initialSku])

  // Apply a shared ?sku= link after mount so the page stays statically
  // renderable; the server always renders the default SKU first.
  useEffect(() => {
    if (typeof window === 'undefined') return
    const requested = new URLSearchParams(window.location.search).get('sku')
    if (!requested) return
    const match = skus.find(sku => sku.id === requested)
    if (!match) return
    const timer = window.setTimeout(() => {
      setSelectedAttrs(skuAttributes(product, match))
      setGalleryTouched(true)
      setImgIdx(0)
    }, 0)
    return () => window.clearTimeout(timer)
  }, [product, skus])

  // Buy Now recovery: if navigation is cancelled, fails or is interrupted,
  // re-enable the button instead of leaving it stuck on "Redirecting…".
  useEffect(() => {
    if (!buyingNow) return
    const resetIfStillHere = () => {
      const path = typeof window !== 'undefined' ? window.location.pathname.replace(/\/+$/, '') : ''
      if (path !== '/checkout') setBuyingNow(false)
    }
    const timer = setTimeout(resetIfStillHere, 8000)
    window.addEventListener('pageshow', resetIfStillHere)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('pageshow', resetIfStillHere)
    }
  }, [buyingNow])

  // 无 attribute_config 时，按颜色/宽度自动预选默认项（放在 effect 里，避免渲染期间 setState）
  useEffect(() => {
    if (!product) return
    const attrConfig = product.attribute_config || []
    if (attrConfig.length > 0) return
    if (skus.length === 0) return
    if (Object.keys(selectedAttrs).length > 0) return
    const colours = [...new Set(skus.map(s => safe(s.colour)).filter(Boolean))]
    const widths = [...new Set(skus.map(s => s.width_mm).filter(Boolean))]
    const init = {}
    if (colours.length > 1) init['Colour'] = colours[0]
    if (widths.length > 1) init['Width'] = `${widths[0]}mm`
    if (Object.keys(init).length > 0) setSelectedAttrs(init)
  }, [product, skus, selectedAttrs])

  useEffect(() => {
    if (!lightboxOpen) return
    const onKey = e => {
      if (e.key === 'Escape') setLightboxOpen(false)
      else if (e.key === 'ArrowLeft' && images.length > 1) setImgIdx(i => (i - 1 + images.length) % images.length)
      else if (e.key === 'ArrowRight' && images.length > 1) setImgIdx(i => (i + 1) % images.length)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [lightboxOpen, images.length])

  if (!product) return (
    <div style={{ minHeight: '100vh', background: 'var(--cream)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 32 }}>
      <p style={{ fontFamily: 'var(--font-display)', fontSize: 28, fontStyle: 'italic', color: 'var(--taupe)' }}><T>Product not found</T></p>
      <Link href="/collections"><button className="btn-primary" style={{ width: 'auto', padding: '14px 48px' }}><T>Back to Collections</T></button></Link>
    </div>
  )

  const collectionSlug = safe(product.collection)
  const collectionName = collectionSlug.replace(/-/g, ' ')
  const price = selectedSku ? safeNum(selectedSku.price_gbp) : 0
  const stockQty = selectedSku ? safeNum(selectedSku.stock_qty) : 0
  const inStock = stockQty > 0
  const inBasket = basketItems?.find(item => item.skuId === selectedSku?.id)?.qty || 0
  const availableQty = Math.max(0, stockQty - inBasket)
  const orderQty = Math.min(qty, Math.max(1, availableQty))
  const hasSelected = !!selectedSku

  const canPurchase = hasSelected && selectionComplete && availableQty > 0
  const ribbonProduct = ['fine-silk-ribbons', 'hand-frayed-silk-ribbons', 'vintage-inspired-ribbons'].includes(collectionSlug)
  const heroSummary = {
    'fine-silk-ribbons': '100% Grade 6A Mulberry Silk · 10m continuous spool · 2mm–13mm widths',
    'hand-frayed-silk-ribbons': '100% Grade 6A Mulberry Silk Crepe Satin · Hand-torn raw edges · Vintage wooden spool',
    'vintage-inspired-ribbons': '100% Grade 6A Mulberry Silk · 10mm hand-crinkled · Approx. 5 yards on wooden spool',
  }[collectionSlug]
  const fallbackHeroSummary = !heroSummary
    ? specificationRows.slice(0, 3).map(spec => translateSpecValue(t, spec.value)).filter(Boolean).join(' · ')
    : ''
  const careText = typeof product.care_instructions === 'string' ? product.care_instructions.trim() : ''
  const careHtml = typeof product.careInstructionsHtml === 'string' ? product.careInstructionsHtml : ''
  const translatedCareText = lang !== 'en' && careText ? translateMultilineText(t, careText) : ''
  const hasTranslatedCare = Boolean(translatedCareText && translatedCareText !== careText)
  const showCareTab = Boolean(ribbonProduct || careText || careHtml)
  const detailTabs = [
    ['description', 'Description'],
    ...(showCareTab ? [['care', 'Care']] : []),
    ['shipping', 'Delivery'],
  ]
  const activeColour = colours.find(colour => colour.id === product.id)
  const hasDistinctColourImages = colours.length > 0 && new Set(colours.map(colour => colour.image).filter(Boolean)).size >= Math.ceil(colours.length * 0.7)
  const selectedSize = activeColour && selectionComplete && selectedSku ? merchantVariantAttributes(product, selectedSku).size : undefined
  const activeSpoolSize = spoolSizes.find(size => size.id === product.id)
  const selectedFinish = activeSpoolSize && selectionComplete && selectedSku ? merchantVariantAttributes(product, selectedSku).color : undefined

  const handleAttrChange = (attrName, value) => {
    userInteractedRef.current = true
    setUserInteracted(true)
    setGalleryTouched(true)
    setSelectedAttrs(prev => selectNextAttributes(product, skus, prev, attrName, value, selectedSku))
    setImgIdx(0)  // 切换颜色时重置到第一张图
  }

  const isOptionInStock = (attrName, val) => {
    const candidate = { ...selectedAttrs, [attrName]: val }
    const matching = skus.filter(sku => {
      const attrs = skuAttributes(product, sku)
      return Object.entries(candidate).every(([k, v]) => !v || attrs[k] === v)
    })
    if (matching.length > 0) return matching.some(sku => safeNum(sku.stock_qty) > 0)
    // When an option is valid under another secondary combination (e.g. 30 Momme
    // in 114 cm while 140 cm is selected), clicking it auto-switches to a live
    // SKU rather than being sold out.
    return skus.some(sku => skuAttributes(product, sku)[attrName] === val && safeNum(sku.stock_qty) > 0)
  }

  const buildCartItem = () => {
    if (!canPurchase || !Number.isSafeInteger(orderQty) || orderQty < 1) return null
    const attrDesc = Object.values(selectedAttrs).filter(Boolean).join(' · ')
    return {
      skuId: safe(selectedSku.id),
      productId: safe(product.id),
      name: safe(product.name),
      skuDesc: attrDesc || safe(selectedSku.colour),
      colour: safe(selectedSku.colour),
      colourHex: safe(selectedSku.colour_hex),
      price: safeNum(selectedSku.price_gbp),
      qty: orderQty,
      stockQty,
      image: images[0] || null,
      href: product.collection && product.slug ? `/collections/${safe(product.collection)}/${safe(product.slug)}` : undefined,
    }
  }

  const handleAdd = () => {
    const item = buildCartItem()
    if (!item) return
    if (addItem(item) === false) return
    trackProductEvent('add_to_cart', product, selectedSku, item.qty)
    setAdded(true)
    clearTimeout(addedTimer.current)
    addedTimer.current = setTimeout(() => setAdded(false), 2000)
  }

  // Buy Now — 加入购物车后直接跳转结账。
  const handleBuyNow = () => {
    if (buyingNow) return
    const item = buildCartItem()
    if (!item) return
    if (addItem(item, { openDrawer: false }) === false) return
    setBuyingNow(true)
    trackProductEvent('add_to_cart', product, selectedSku, item.qty)
    const nextItems = [...(basketItems || []), item]
    const nextSubtotal = nextItems.reduce((sum, entry) => sum + safeNum(entry.price) * safeNum(entry.qty), 0)
    trackBeginCheckout(nextItems, nextSubtotal)
    try {
      router.push('/checkout')
    } catch {
      setBuyingNow(false)
    }
  }

  const navImg = (d) => {
    setGalleryTouched(true)
    setImgIdx(i => (i + d + images.length) % images.length)
  }

  const displayMainImage = pendingColour?.image || images[imgIdx] || null
  const isSwitchingFamily = Boolean(pendingColour || pendingSpool)

  return (
    <>
      <div className="product-page-root" style={{ paddingTop: 'calc(68px + env(safe-area-inset-top, 0px))', background: 'var(--cream)', minHeight: '100vh' }}>

        {/* Breadcrumb */}
        <nav aria-label={t('Breadcrumb')} style={{ padding: '16px 60px', borderBottom: '1px solid var(--sand)', fontSize: 10, letterSpacing: '0.18em', textTransform: 'uppercase', color: 'var(--taupe)' }} className="bc-pad">
          <Link href={localPath('/', lang)} style={{ color: 'inherit', textDecoration: 'none' }}><T>Home</T></Link>
          <span aria-hidden="true" style={{ margin: '0 10px', opacity: 0.3 }}>·</span>
          {ribbonProduct ? (
            <Link href={localPath('/collections/silk-ribbons', lang)} style={{ color: 'inherit', textDecoration: 'none' }}><T>Silk Ribbons</T></Link>
          ) : (
            <Link href={localPath('/collections', lang)} style={{ color: 'inherit', textDecoration: 'none' }}><T>Collections</T></Link>
          )}
          <span aria-hidden="true" style={{ margin: '0 10px', opacity: 0.3 }}>·</span>
          <Link href={localPath(`/collections/${collectionSlug}`, lang)} style={{ color: 'inherit', textDecoration: 'none' }}><T>{collectionName}</T></Link>
          <span aria-hidden="true" style={{ margin: '0 10px', opacity: 0.3 }}>·</span>
          <span aria-current="page" style={{ color: 'var(--ink)' }}><ProductName id={product.id} name={safe(product.name)} /></span>
        </nav>

        {/* ═══ ZONE 1: IMAGE + ATTRIBUTES ═══ */}
        <div style={{
          display: 'grid', gridTemplateColumns: '1fr 1fr',
          maxWidth: 1360, margin: '0 auto',
          padding: '48px 60px', gap: 64, alignItems: 'start',
        }} className="zone1">

          {/* LEFT: gallery */}
          <div>
            <div
              style={{ position: 'relative', width: '100%', aspectRatio: '1/1', overflow: 'hidden', background: 'var(--sand)', cursor: images.length > 0 ? 'zoom-in' : 'default' }}
              className={isSwitchingFamily ? 'main-wrap is-switching' : 'main-wrap'}
              onClick={e => { if (images.length > 0 && !e.target.closest('button')) setLightboxOpen(true) }}
              onTouchStart={e => { touchStartX.current = e.touches?.[0]?.clientX ?? null }}
              onTouchEnd={e => {
                if (touchStartX.current == null || images.length < 2) return
                const dx = (e.changedTouches?.[0]?.clientX ?? touchStartX.current) - touchStartX.current
                touchStartX.current = null
                if (Math.abs(dx) > 40) navImg(dx < 0 ? 1 : -1)
              }}
            >
              {isSwitchingFamily && <div className="main-wrap-loading" aria-hidden="true" />}
              {displayMainImage ? (
                <NextImage
                  src={displayMainImage} alt={pendingColour ? `${pendingColour.name} — ${collectionName}` : imageAlt(product, imgIdx, images.length)} fill
                  sizes="(max-width: 960px) 100vw, (max-width: 1360px) 44vw, 588px"
                  style={{ objectFit: 'cover', transition: 'transform .8s cubic-bezier(.25,.46,.45,.94)' }}
                  className="main-img-hover"
                  preload={!galleryTouched && !pendingColour}
                  fetchPriority={!galleryTouched && !pendingColour ? 'high' : 'auto'}
                />
              ) : (
                <div style={{ width: '100%', height: '100%', background: 'linear-gradient(160deg,#E8DDD0,#C4A882)' }} />
              )}
              {images.length > 1 && <>
                <button aria-label={t('Previous product photo')} onClick={() => navImg(-1)} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', width: 44, height: 44, background: 'rgba(247,243,238,0.88)', backdropFilter: 'blur(6px)', border: 'none', color: 'var(--ink)', fontSize: 18, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 2 }}>‹</button>
                <button aria-label={t('Next product photo')} onClick={() => navImg(1)} style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', width: 44, height: 44, background: 'rgba(247,243,238,0.88)', backdropFilter: 'blur(6px)', border: 'none', color: 'var(--ink)', fontSize: 18, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 2 }}>›</button>
              </>}
              {images.length > 1 && (
                <div style={{ position: 'absolute', bottom: 14, right: 14, background: 'rgba(247,243,238,0.88)', backdropFilter: 'blur(6px)', padding: '4px 11px', fontSize: 9, letterSpacing: '.14em', color: 'var(--taupe)' }}>
                  {imgIdx + 1} / {images.length}
                </div>
              )}
            </div>
            {images.length > 1 && (
              <div ref={thumbnailStrip} className="product-thumbnails" style={{ display: 'flex', gap: 8, marginTop: 12, overflowX: 'auto', WebkitOverflowScrolling: 'touch' }}>
                {images.map((img, i) => (
                  <button key={i} aria-label={t('Show product photo {number}', { number: i + 1 })} aria-pressed={imgIdx === i} onClick={() => { setGalleryTouched(true); setImgIdx(i) }} className="product-thumbnail" style={{
                    width: 60, height: 60, flexShrink: 0, padding: 0, border: 'none',
                    cursor: 'pointer', overflow: 'hidden', position: 'relative',
                  }}>
                    <NextImage src={img} alt={imageAlt(product, i, images.length)} fill sizes="60px" style={{ objectFit: 'cover' }} loading="lazy" />
                  </button>
                ))}
              </div>
            )}
            <FullResolutionImageLink src={images[imgIdx]} originalSrc={originalImages[images[imgIdx]]} />
          </div>

          {/* RIGHT: attributes */}
          <div id="product-options" style={{ display: 'flex', flexDirection: 'column', scrollMarginTop: 'calc(var(--osr-nav-h, 68px) + 20px)' }}>
            <p style={{ fontSize: 9, letterSpacing: '.38em', textTransform: 'uppercase', color: 'var(--gold)', marginBottom: 14 }}><T>{collectionName}</T></p>
            <h1 className="product-title" style={{ fontFamily: 'var(--font-display)', fontSize: 36, fontWeight: 300, lineHeight: 1.12, color: 'var(--ink)', marginBottom: heroSummary || fallbackHeroSummary ? 12 : 28 }}><ProductName id={product.id} name={safe(product.name)} /></h1>
            {heroSummary ? (
              <p className="product-hero-summary"><T>{heroSummary}</T></p>
            ) : fallbackHeroSummary ? (
              <p className="product-hero-summary">{fallbackHeroSummary}</p>
            ) : null}

            {/* Price — 运费与关税说明 */}
            <div style={{ padding: '20px 0', borderTop: '1px solid var(--sand)', borderBottom: '1px solid var(--sand)', marginBottom: 30 }}>
              <div style={{ fontFamily: 'var(--font-display)', fontSize: 38, fontWeight: 300, color: 'var(--ink)', lineHeight: 1 }}>
                {hasSelected && price > 0 ? fmt(price) : minPrice > 0 ? <span style={{ fontSize: 24 }}><T>From</T> {fmt(minPrice)}</span> : '—'}
              </div>
              <p style={{ fontSize: 10, color: 'var(--taupe)', letterSpacing: '.06em', marginTop: 6, lineHeight: 1.6 }}>
                <T>Shipping calculated at checkout · Import duties depend on destination.</T>
              </p>
            </div>

            <ProductFamilyNav active={activeColour} choices={colours} className={hasDistinctColourImages ? 'product-colours' : 'product-colours product-colours--pills'}
              label="Choose a ribbon colour" heading="Colour" attribute={selectedSize} optionsKey="sizes" preserveAttribute={userInteracted}
              router={router} swatches={hasDistinctColourImages} pendingChoice={pendingColour} onSelectChoice={setPendingColour} />
            {ribbonProduct && activeColour && (
              <p className="silk-shade-note"><T>Natural mulberry silk may vary slightly in tone under different lighting.</T></p>
            )}
            <ProductFamilyNav active={activeSpoolSize} choices={spoolSizes} className="spool-sizes"
              label="Choose a wooden spool size" heading="Size" attribute={selectedFinish} optionsKey="finishes" preserveAttribute={userInteracted}
              router={router} pendingChoice={pendingSpool} onSelectChoice={setPendingSpool} />

            {/* 属性选择：≤12 项用可视胶囊按钮并标明售罄，超过 12 项保留下拉选择 */}
            {attributeOptions.map((attr, attrIndex) => {
              const attrLabel = displayAttributeLabel(attr.name)
              return (
              <div key={attr.name} style={{ marginBottom: 24 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 10 }}>
                  <label htmlFor={attr.options.length > 12 ? `product-option-${attrIndex}` : undefined} style={{ display: 'block', fontSize: 9, letterSpacing: '.3em', textTransform: 'uppercase', color: 'var(--osr-muted)' }}>
                    <T>{attrLabel}</T>
                  </label>
                  {selectedAttrs[attr.name] && (
                    <span style={{ fontSize: 12, color: 'var(--ink)' }}>{selectedAttrs[attr.name]}</span>
                  )}
                </div>
                {attr.options.length <= 12 ? (
                  <div id={`product-option-${attrIndex}`} className="product-option-pills" role="group" aria-label={t(attrLabel)}>
                    {attr.options.map(opt => {
                      const val = typeof opt === 'object' ? opt.value : opt
                      const active = selectedAttrs[attr.name] === val
                      const available = isOptionInStock(attr.name, val)
                      return (
                        <button
                          key={val}
                          type="button"
                          data-value={val}
                          className={`product-option-pill${active ? ' is-active' : ''}${!available ? ' is-sold-out' : ''}`}
                          aria-pressed={active}
                          onClick={() => handleAttrChange(attr.name, val)}
                        >
                          <span>{val}</span>
                          {!available && <small className="product-pill-oos"><T>Sold out</T></small>}
                        </button>
                      )
                    })}
                  </div>
                ) : (
                  <div style={{ position: 'relative' }}>
                    <select id={`product-option-${attrIndex}`}
                      value={selectedAttrs[attr.name] || '__placeholder__'}
                      onChange={e => handleAttrChange(attr.name, e.target.value === '__placeholder__' ? '' : e.target.value)}
                      style={{
                        width: '100%', padding: '14px 40px 14px 16px',
                        background: 'var(--cream)',
                        fontFamily: 'var(--font-body)', fontSize: 13, color: 'var(--ink)',
                        cursor: 'pointer', appearance: 'none',
                        WebkitAppearance: 'none', borderRadius: 0,
                      }}
                    >
                      <option value="__placeholder__">{t("Please select")}</option>
                      {attr.options.map(opt => {
                        const val = typeof opt === 'object' ? opt.value : opt
                        return <option key={val} value={val}>{val}</option>
                      })}
                    </select>
                    <div style={{ position: 'absolute', right: 16, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none', color: 'var(--taupe)', fontSize: 10 }}>▼</div>
                  </div>
                )}
                {collectionSlug === 'hand-frayed-silk-ribbons' && attrLabel === 'Weight' && (
                  <p className="option-guide-note"><T>16 Momme: light &amp; airy · 19 Momme: classic satin drape · 22–30 Momme: rich &amp; structured</T></p>
                )}
                {collectionSlug === 'hand-frayed-silk-ribbons' && attrLabel === 'Width' && (
                  <p className="option-guide-note"><T>0.5&quot;–1&quot;: invitations, wax seals &amp; gift boxes · 1.5&quot;–2.5&quot;: bridal bouquets &amp; statement bows</T></p>
                )}
                {collectionSlug === 'fine-silk-ribbons' && attrLabel === 'Width' && (
                  <p className="option-guide-note"><T>2mm: fine stems &amp; miniatures · 4mm: silk embroidery petals &amp; BJD trims · 7–13mm: bows, sashes &amp; gift wrap</T></p>
                )}
              </div>
              )
            })}

            <section className="selection-summary" aria-label={t('Selected product option')} aria-live="polite" aria-atomic="true">
              <p className="selection-summary-title"><T>Your selection</T></p>
              {hasSelected && selectionComplete ? <>
                <dl>
                  {optionRows.map(row => <div key={row.label}><dt><T>{row.label}</T></dt><dd>{row.value}</dd></div>)}
                  {collectionSlug === 'vintage-inspired-ribbons' && optionRows.length === 0 && (
                    <>
                      <div><dt><T>Width</T></dt><dd>10mm</dd></div>
                      <div><dt><T>Length</T></dt><dd><T>Approx. 5 yards · Wooden spool</T></dd></div>
                    </>
                  )}
                  {activeColour && selectedSku.length_m && !optionRows.some(row => row.label === 'Length') &&
                    <div><dt><T>Length</T></dt><dd>{t('{length}m per spool',{ length:selectedSku.length_m })}</dd></div>}
                  <div><dt><T>Quantity</T></dt><dd>{orderQty}</dd></div>
                  <div><dt><T>Items total</T></dt><dd>{fmt(price * orderQty)}</dd></div>
                </dl>
                <p className="selection-summary-note"><T>{ribbonProduct ? 'Check the listed length for your selected option; width and length are different measurements.' : 'Check the dimensions and what is included in the product description.'}</T></p>
              </> : <p className="selection-summary-note"><T>{selectionComplete ? 'This option is currently unavailable.' : 'Choose each option above to confirm your selection.'}</T></p>}
              {ribbonProduct && <nav className="buying-help-links" aria-label={t('Ribbon selection help')}>
                <Link href="/ribbon-guide#guide-project"><T>Help choosing a width</T></Link>
                <Link href="/ribbon-guide#guide-length"><T>Estimate your ribbon length</T></Link>
              </nav>}
            </section>

            {/* 库存提示 */}
            {selectedSku && safeNum(selectedSku.stock_qty) > 0 && safeNum(selectedSku.stock_qty) <= 5 && (
              <p style={{ fontSize: 11, color: '#C0392B', marginBottom: 16, letterSpacing: '.03em' }}>
                {t('Only {count} left in stock', { count: selectedSku.stock_qty })}
              </p>
            )}
            {hasSelected && selectionComplete && !inStock && (
              <p style={{ fontSize: 12, color: 'var(--osr-muted)', marginBottom: 16, lineHeight: 1.7 }}>
                <T>This option is currently sold out.</T>{' '}
                <Link href={`/contact?subject=${encodeURIComponent(`Restock enquiry: ${safe(product.name)}`)}`} style={{ color: 'var(--osr-gold)', textDecoration: 'underline', textUnderlineOffset: 3 }}>
                  <T>Enquire about restock →</T>
                </Link>
              </p>
            )}

            <FreeShippingProgress
              shippingSettings={shippingSettings}
              projectedPriceGbp={canPurchase ? price : 0}
              projectedQty={canPurchase ? orderQty : 0}
            />

            {/* Qty + Add to Basket */}
            <div ref={buyControlsRef} className="product-buy-controls" style={{ display: 'flex', height: 50 }}>
              <div style={{ display: 'flex', alignItems: 'center', border: '1px solid var(--warm)', borderRight: 'none' }}>
                <button aria-label={t('Decrease quantity')} disabled={orderQty <= 1} onClick={() => setQty(orderQty - 1)} className="qty-step" style={{ width: 44, height: '100%', border: 'none', fontSize: 18, color: 'var(--ink)' }}>−</button>
                <span style={{ width: 32, textAlign: 'center', fontSize: 13 }}>{orderQty}</span>
                <button aria-label={t('Increase quantity')} disabled={!canPurchase || orderQty >= availableQty} onClick={() => setQty(orderQty + 1)} className="qty-step" style={{ width: 44, height: '100%', border: 'none', fontSize: 18, color: 'var(--ink)' }}>+</button>
              </div>
              <button onClick={handleAdd} disabled={!canPurchase} className="product-add" style={{
                flex: 1, background: added ? 'var(--osr-gold)' : 'var(--ink)', color: '#fff', border: 'none',
                fontFamily: 'var(--font-body)', fontSize: 9, letterSpacing: '.3em', textTransform: 'uppercase',
                cursor: canPurchase ? 'pointer' : 'not-allowed',
                opacity: !canPurchase ? 0.5 : 1,
              }}>
                <T>{added ? '✓  Added to Basket' : !selectionComplete ? 'Please Select Options' : !hasSelected || !inStock ? 'Sold Out' : !availableQty ? 'All Available Stock in Basket' : 'Add to Basket'}</T>
              </button>
            </div>

            {/* Buy Now 按钮 */}
            <button onClick={handleBuyNow} disabled={!canPurchase || buyingNow} className="product-buy" style={{
              width: '100%', height: 50, marginTop: 10,
              background: 'var(--osr-gold)', color: '#fff', border: 'none',
              fontFamily: 'var(--font-body)', fontSize: 9, letterSpacing: '.3em', textTransform: 'uppercase',
              cursor: canPurchase && !buyingNow ? 'pointer' : 'not-allowed',
              opacity: !canPurchase ? 0.5 : 1,
            }}>
              <T>{buyingNow ? 'Redirecting…' : !selectionComplete ? 'Please Select Options' : !hasSelected || !inStock ? 'Sold Out' : 'Buy Now'}</T>
            </button>

            <section className="purchase-delivery" aria-labelledby="purchase-delivery-title">
              <h2 id="purchase-delivery-title"><T>Delivery before you order</T></h2>
              {deliveryWindow && (
                <p className="delivery-window-line">{t('Order today — estimated delivery: {window}', { window: deliveryWindow })}</p>
              )}
              <p><T>Ships from our workshop in China. Usually dispatched within 2 business days after payment.</T></p>
              <p><T>Estimated transit: 7–15 days after dispatch. Delivery times are estimates.</T></p>
              <p>{shippingSettings && lang !== "en" ? translatedDelivery(t,shippingSettings,fmt,fmtShip,fmtThreshold) : shippingSettings ? t('Shipping is {description}.', { description: shippingDescription(shippingSettings, fmtShip, fmtThreshold) }) : shippingError ? <T>Delivery charges are currently unavailable.</T> : <T>Loading delivery charges…</T>}</p>
              {shippingError && <button type="button" onClick={retryShipping}><T>Retry delivery charges</T></button>}
              <p>{t('Standard products, including fixed ribbon options: request a return within {days} days of delivery. Faulty-item rights are unaffected.',{ days:STANDARD_RETURN_DAYS })}</p>
              <Link href="/shipping-returns"><T>Delivery, customs &amp; returns details</T></Link>
            </section>

            {/* Trust badges — fine-line icons */}
            <div className="product-trust-bar">
              <span className="product-trust-item">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>
                <T>Secure Checkout</T>
              </span>
              <span className="product-trust-item">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" /><path d="m3.3 7 8.7 5 8.7-5" /><path d="M12 22V12" /></svg>
                <T>Tracked Delivery</T>
              </span>
              {ribbonProduct && (
                <span className="product-trust-item">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3 14.8 9.2 21 12l-6.2 2.8L12 21l-2.8-6.2L3 12l6.2-2.8Z" /></svg>
                  <T>Grade 6A Mulberry Silk</T>
                </span>
              )}
            </div>
            <PaymentMethodsStrip />
          </div>
        </div>

        {/* ═══ ZONE 2: PRODUCT DETAIL ═══ */}
        <div style={{ borderTop: '1px solid var(--sand)', padding: '80px 60px 100px' }} className="zone2-pad">
          <div style={{ maxWidth: 860, margin: '0 auto' }}>
            <div className="product-detail-tabs" role="tablist" aria-label={t('Product information')} style={{ display: 'flex', justifyContent: 'center', borderBottom: '1px solid var(--sand)', marginBottom: 56 }}>
              {detailTabs.map(([id, label]) => (
                <button key={id} id={`product-tab-${id}`} role="tab" aria-selected={tab === id} aria-controls={`product-panel-${id}`} onClick={() => setTab(id)} style={{
                  background: 'none', border: 'none', padding: '18px 0', margin: '0 24px',
                  fontFamily: 'var(--font-body)', fontSize: 9, letterSpacing: '.28em', textTransform: 'uppercase',
                  color: tab === id ? 'var(--ink)' : 'var(--osr-muted)', cursor: 'pointer',
                  borderBottom: tab === id ? '1px solid var(--osr-gold)' : '1px solid transparent',
                  marginBottom: -1, transition: 'color .2s',
                }}><T>{label}</T></button>
              ))}
            </div>

            {tab === 'description' && (
              <div id="product-panel-description" role="tabpanel" aria-labelledby="product-tab-description" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 60, alignItems: 'start' }} className="desc-grid">
                <div style={{ fontSize: 15, fontWeight: 400, lineHeight: 2.2, color: 'var(--taupe)' }}>
                  {colourNote && <p style={{ marginBottom: 16 }}><T>{colourNote}</T></p>}
                  {safe(product.description) ? (
                    <ProductDescription id={product.id}><div dangerouslySetInnerHTML={{ __html: product.descriptionHtml || '' }} /></ProductDescription>
                  ) : (
                    <p><span style={{ color: 'var(--gold)' }}>✦</span>{' '}<T>A beautiful silk ribbon, handcrafted with care.</T></p>
                  )}
                </div>
                <div>
                  {specificationRows.map((spec, i) => (
                    <div key={i} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', padding: '13px 0', borderBottom: '1px solid var(--sand)', fontSize: 12 }}>
                      <span style={{ fontSize: 9, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--taupe)' }}><T>{spec.key}</T></span>
                      <span style={{ color: 'var(--ink)', textAlign: 'right', maxWidth: 200, lineHeight: 1.6 }}>{translateSpecValue(t, spec.value)}</span>
                    </div>
                  ))}
                  {specificationRows.length === 0 && (
                    <p style={{ fontSize: 12, color: 'var(--warm)', fontStyle: 'italic' }}><T>No specifications listed.</T></p>
                  )}
                </div>
              </div>
            )}

            {tab === 'care' && (
              <div id="product-panel-care" role="tabpanel" aria-labelledby="product-tab-care" style={{ maxWidth: 560, margin: '0 auto' }}>
                {hasTranslatedCare ? (
                  <p style={{ fontSize: 15, fontWeight: 400, color: 'var(--taupe)', lineHeight: 2.2, whiteSpace: 'pre-line' }}>{translatedCareText}</p>
                ) : careHtml ? (
                  <div style={{ fontSize: 15, fontWeight: 400, color: 'var(--taupe)', lineHeight: 2.2 }} dangerouslySetInnerHTML={{ __html: careHtml }} />
                ) : careText ? (
                  <p style={{ fontSize: 15, fontWeight: 400, color: 'var(--taupe)', lineHeight: 2.2, whiteSpace: 'pre-line' }}>{careText}</p>
                ) : ribbonProduct ? (
                  (collectionSlug === 'vintage-inspired-ribbons' ? CRINKLE_CARE_SECTIONS : SILK_CARE_SECTIONS).map(({ title, items }) => (
                    <div key={title}>
                      <p style={{ fontSize: 9, letterSpacing: '.28em', textTransform: 'uppercase', color: 'var(--ink)', marginBottom: 16, marginTop: 36, paddingBottom: 12, borderBottom: '1px solid var(--sand)' }} className="first-section-title"><T>{title}</T></p>
                      {items.map((item, i) => <p key={i} style={{ fontSize: 15, fontWeight: 400, color: 'var(--taupe)', lineHeight: 2.2, marginBottom: 8 }}>· <T>{item}</T></p>)}
                    </div>
                  ))
                ) : null}
              </div>
            )}

            {tab === 'shipping' && (
              <div id="product-panel-shipping" role="tabpanel" aria-labelledby="product-tab-shipping" style={{ maxWidth: 560, margin: '0 auto' }}>
                {shippingError && <div role="alert" style={{ marginTop: 24 }}>
                  <p style={{ fontSize: 14, lineHeight: 1.8 }}><T>We could not load delivery charges. Please try again.</T></p>
                  <button type="button" onClick={retryShipping} style={{ minHeight: 44, padding: '10px 16px', marginTop: 8, cursor: 'pointer' }}><T>Retry delivery charges</T></button>
                </div>}
                {[
                  { title: 'Delivery', items: [shippingSettings ? (lang !== 'en' ? translatedDelivery(t, shippingSettings, fmt, fmtShip, fmtThreshold) : `Shipping is ${shippingDescription(shippingSettings, fmtShip, fmtThreshold)}.`) : shippingError ? 'Delivery charges are currently unavailable.' : 'Loading delivery charges…', 'Shipped by air, typically arriving within 7–15 days of dispatch'] },
                  { title: 'Packaging & Dispatch', items: ['All orders are carefully wrapped in tissue paper and sealed with our wax stamp. Dispatched within 2 business days of payment being received.'] },
                ].map(({ title, items }) => (
                  <div key={title}>
                    <p style={{ fontSize: 9, letterSpacing: '.28em', textTransform: 'uppercase', color: 'var(--ink)', marginBottom: 16, marginTop: 36, paddingBottom: 12, borderBottom: '1px solid var(--sand)' }}><T>{title}</T></p>
                    {items.map((item, i) => <p key={i} style={{ fontSize: 15, fontWeight: 400, color: 'var(--taupe)', lineHeight: 2.2, marginBottom: 8 }}>· <T>{item}</T></p>)}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Story */}
        {collectionSlug === 'hand-frayed-silk-ribbons' && <div style={{ borderTop: '1px solid var(--sand)', background: 'var(--sand)' }}>
          <div style={{ padding: '100px 60px', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 100, maxWidth: 1360, margin: '0 auto', alignItems: 'center' }} className="story-grid">
            <div>
              <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 38, fontWeight: 300, lineHeight: 1.2, color: 'var(--ink)', marginBottom: 28 }}>
                <T fallback={<>The Art of the<br /><em>Hand-Torn Edge</em></>}>The Art of the Hand-Torn Edge</T>
              </h2>
              <p style={{ fontSize: 15, fontWeight: 400, color: 'var(--taupe)', lineHeight: 2.2, marginBottom: 16 }}>
                <T>Each ribbon is carefully hand-torn to create naturally frayed edges that celebrate the beauty of imperfection.</T>
              </p>
              <p style={{ fontSize: 15, fontWeight: 400, color: 'var(--taupe)', lineHeight: 2.2 }}>
                <T>The result is something you feel before you see: a quiet luxury in the hands, a weight that speaks of care, and an edge that tells the story of how it was made.</T>
              </p>
            </div>
            <div style={{ aspectRatio: '1/1', overflow: 'hidden', position: 'relative' }}>
              {images.length > 0 && (
                <NextImage src={images[images.length > 1 ? 1 : 0]} alt={imageAlt(product, images.length > 1 ? 1 : 0, images.length)}
                  fill sizes="(max-width: 960px) 100vw, (max-width: 1360px) 42vw, 570px"
                  style={{ objectFit: 'cover' }} loading="lazy" />
              )}
            </div>
          </div>
        </div>

        }
        <nav className="product-guide-links" aria-label={t('Product guides')}>
          {['fine-silk-ribbons', 'hand-frayed-silk-ribbons', 'vintage-inspired-ribbons'].includes(collectionSlug) && <>
            <Link href="/ribbon-guide"><T>Choosing ribbon width and length</T></Link>
            <Link href="/journal/how-to-steam-iron-and-store-silk-ribbon"><T>Steaming, ironing &amp; storage guide</T></Link>
            <Link href="/care-guide"><T>Caring for silk ribbon</T></Link>
          </>}
          {collectionSlug === 'vintage-inspired-ribbons' && <Link href="/journal/vintage-crinkle-silk-ribbon-guide-dolls-journals-weddings"><T>Vintage crinkle styling guide</T></Link>}
          {collectionSlug === 'fine-silk-ribbons' && <Link href={localPath('/collections/studio-tools', lang)}><T>Studio tools for embroidery</T></Link>}
          {collectionSlug === 'studio-tools' && <Link href="/journal/beechwood-embroidery-hoop-stand-and-wooden-spool-guide"><T>Hoops, stands &amp; wooden spools guide</T></Link>}
          <Link href={localPath(`/collections/${collectionSlug}`, lang)}><T>Browse</T> <T>{collectionName}</T></Link>
          <Link href="/shipping-returns"><T>Delivery &amp; returns</T></Link>
        </nav>

        <ProductMiniFaq collection={collectionSlug} />

        <ProductReviews
          productId={product.id}
          defaultVariant={optionRows.map(row => row.value).join(' · ')}
          initialSummary={initialReviews}
        />

        {/* More from this collection — 只在同系列真的还有别的商品时才渲染，避免空占位 */}
        {relatedProducts.length > 0 && (
          <div style={{ borderTop: '1px solid var(--sand)', padding: '80px 60px 100px' }} className="related-pad">
            <div style={{ maxWidth: 1360, margin: '0 auto' }}>
              <p style={{ fontSize: 9, letterSpacing: '.38em', textTransform: 'uppercase', color: 'var(--gold)', marginBottom: 12, textAlign: 'center' }}>
                <T>{collectionName}</T>
              </p>
              <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 32, fontWeight: 300, color: 'var(--ink)', textAlign: 'center', marginBottom: 48 }}>
                <T>More from this Collection</T>
              </h2>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 280px))', justifyContent: 'center', gap: 32 }} className="related-grid">
                {relatedProducts.map(p => (
                  <Link key={p.id} href={`/collections/${collectionSlug}/${p.slug}`} style={{ textDecoration: 'none' }}>
                    <div style={{ aspectRatio: '1/1', background: 'var(--sand)', marginBottom: 14, overflow: 'hidden', position: 'relative' }}>
                      {Array.isArray(p.images) && p.images[0] && (
                        <NextImage src={p.images[0]} alt={imageAlt(p)} fill sizes="(max-width: 768px) 50vw, (max-width: 1120px) 25vw, 280px" style={{ objectFit: 'cover' }} loading="lazy" />
                      )}
                    </div>
                    <p style={{ fontFamily: 'var(--font-display)', fontSize: 15, fontWeight: 400, color: 'var(--ink)', marginBottom: 4 }}><ProductName id={p.id} name={safe(p.name)} /></p>
                    <p style={{ fontSize: 12, color: 'var(--taupe)' }}>{p.price > 0 ? fmt(p.price) : ''}</p>
                  </Link>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 移动端吸底加购条 */}
      {showStickyBar && (
        <div className="product-sticky-bar" aria-label={t('Quick add to basket')}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontFamily: 'var(--font-display)', fontSize: 14, color: 'var(--ink)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              <ProductName id={product.id} name={safe(product.name)} />
            </div>
            <div style={{ fontSize: 12, color: 'var(--osr-muted)' }}>
              {hasSelected && price > 0 ? fmt(price) : minPrice > 0 ? <><T>From</T> {fmt(minPrice)}</> : ''}
            </div>
          </div>
          <button
            type="button"
            disabled={selectionComplete && !canPurchase}
            onClick={() => {
              if (!selectionComplete) {
                document.getElementById('product-options')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                return
              }
              handleAdd()
            }}
            style={{
              height: 44, padding: '0 22px', flexShrink: 0,
              background: added ? 'var(--osr-gold)' : 'var(--ink)', color: '#fff', border: 'none',
              fontFamily: 'var(--font-body)', fontSize: 9, letterSpacing: '.24em', textTransform: 'uppercase',
              cursor: (!selectionComplete || canPurchase) ? 'pointer' : 'not-allowed',
              opacity: (selectionComplete && !canPurchase) ? 0.5 : 1,
            }}
          >
            <T>{added ? '✓ Added' : !selectionComplete ? 'Select Options' : !hasSelected || !inStock ? 'Sold Out' : !availableQty ? 'All Available Stock in Basket' : 'Add to Basket'}</T>
          </button>
        </div>
      )}

      {/* 图片灯箱 */}
      {lightboxOpen && images.length > 0 && (
        <div
          className="product-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={t('Product photo viewer')}
          onClick={e => { if (e.target === e.currentTarget) setLightboxOpen(false) }}
          onTouchStart={e => { touchStartX.current = e.touches?.[0]?.clientX ?? null }}
          onTouchEnd={e => {
            if (touchStartX.current == null || images.length < 2) return
            const dx = (e.changedTouches?.[0]?.clientX ?? touchStartX.current) - touchStartX.current
            touchStartX.current = null
            if (Math.abs(dx) > 40) navImg(dx < 0 ? 1 : -1)
          }}
        >
          <button type="button" className="product-lightbox-close" aria-label={t('Close')} onClick={() => setLightboxOpen(false)}>×</button>
          {images.length > 1 && (
            <>
              <button type="button" className="product-lightbox-nav is-prev" aria-label={t('Previous product photo')} onClick={() => navImg(-1)}>‹</button>
              <button type="button" className="product-lightbox-nav is-next" aria-label={t('Next product photo')} onClick={() => navImg(1)}>›</button>
            </>
          )}
          <div className="product-lightbox-stage">
            <NextImage
              src={originalImages[images[imgIdx]] || images[imgIdx]}
              alt={imageAlt(product, imgIdx, images.length)}
              fill
              sizes="95vw"
              style={{ objectFit: 'contain' }}
            />
          </div>
          {images.length > 1 && (
            <div className="product-lightbox-count">{imgIdx + 1} / {images.length}</div>
          )}
        </div>
      )}
    </>
  )
}
