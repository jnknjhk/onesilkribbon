'use client'
import { T, ProductName, ProductDescription, useLanguage, translatedDelivery } from '@/components/Language'
import { useMarket } from '@/components/Market'
import { languageTag, localPath } from '@/lib/locale-paths'

import '../../app/fabric.css'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import Image, { getImageProps } from 'next/image'
import { useCart } from '@/lib/cart'
import { formatGBP, lineSubtotalPence, penceToGBP, shippingDescription } from '@/lib/pricing'
import { FABRIC_METRE_STEP, addFabricLengths, fabricGreigeContactRequired, fabricQuantityLimit, fabricSkuDescription, fabricSpecRows, isFabricLength } from '@/lib/fabric'
import { useShippingSettings } from '@/lib/use-shipping-settings'
import { estimatedDeliveryRange } from '@/lib/delivery-estimate'
import { translateSpecValue, translateMultilineText } from '@/lib/product-i18n'
import { useProductAnalytics } from '@/lib/use-product-analytics'
import { trackProductEvent, trackBeginCheckout } from '@/lib/storefront-analytics'
import FullResolutionImageLink from '@/components/FullResolutionImageLink'
import ProductMiniFaq from '@/components/ProductMiniFaq'
import ProductReviews from '@/components/ProductReviews'
import { FreeShippingProgress, PaymentMethodsStrip } from '@/components/ProductPurchaseExtras'
import { useBodyScrollLock } from '@/lib/use-body-scroll-lock'
import { loopTabFocus } from '@/lib/loop-tab-focus'

const COLOUR_THUMBNAIL_SIZE = '30px'
const MAIN_IMAGE_SIZES = '(max-width: 960px) 100vw, (max-width: 1440px) 47vw, 666px'
const EMPTY_COLOURS = []
const EMPTY_SKUS = []
const EMPTY_SIBLINGS = []
const NOOP_SUBSCRIBE = () => () => {}
const COLLAPSED_SWATCH_LIMIT = 16

function preloadColourImage(src) {
  const { props } = getImageProps({ src, alt: '', fill: true, sizes: MAIN_IMAGE_SIZES })
  const image = new window.Image()
  image.fetchPriority = 'low'
  image.sizes = props.sizes
  image.srcset = props.srcSet
  image.src = props.src
}

function FabricBreadcrumb({ typePage }) {
  const { t, lang } = useLanguage()
  return (
    <nav className="fabric-crumb" aria-label={t('Breadcrumb')}>
      <Link href={localPath('/', lang)}><T>Home</T></Link>
      <span aria-hidden="true">—</span>
      <Link href={localPath('/collections/silk-fabric', lang)}><T>Silk Fabric by the Metre</T></Link>
      {typePage && <>
        <span aria-hidden="true">—</span>
        <Link href={localPath(typePage.path, lang)}><T>{typePage.title}</T></Link>
      </>}
    </nav>
  )
}

function FabricWeaveSiblings({ productId, siblings }) {
  const { t } = useLanguage()
  if (!Array.isArray(siblings) || siblings.length <= 1) return null
  const autoPrefetch = siblings.length <= 12
  return (
    <nav className="fabric-option-group fabric-siblings" aria-label={t('Weight & width')}>
      <div className="fabric-option-head">
        <strong><T>Weight &amp; width</T></strong>
      </div>
      <ul className="fabric-sibling-list">
        {siblings.map(item => {
          const siblingLabel = translateSpecValue(t, item.label)
          return (
          <li key={item.id}>
            {item.id === productId ? (
              <span className="fabric-sibling-pill is-current" aria-current="page">{siblingLabel}</span>
            ) : (
              <Link href={item.path} prefetch={autoPrefetch ? true : false} className="fabric-sibling-pill">{siblingLabel}</Link>
            )}
          </li>
          )
        })}
      </ul>
    </nav>
  )
}

function FabricCatalogueDetail({ product, typePage, originalImages = {} }) {
  const { money: marketMoney, currency, ready } = useMarket()
  const { t, lang } = useLanguage()
  const formatMoney = !ready ? marketMoney : currency === 'GBP' ? amount => formatGBP(amount, languageTag(lang)) : marketMoney
  const { colours, image: cover, width, cataloguePrice } = product.fabric
  const [selected, setSelected] = useState('')
  const colour = colours.find(item => item.rawName === selected)
  const image = colour ? colour.image : cover
  const hasGallery = Boolean(cover) || colours.some(item => item.image)

  return (
    <div className={hasGallery ? 'fabric-detail' : 'fabric-detail fabric-detail--catalogue-text'}>
      {hasGallery && <div className="fabric-detail-media">
        <div className="fabric-detail-media-frame">
          {image ? (
            <Image src={image} alt={colour ? `${product.name} — ${colour.name}` : product.name}
              fill loading="eager" fetchPriority={selected ? 'auto' : 'high'} sizes={MAIN_IMAGE_SIZES} />
          ) : (
            <>
              <div className="fabric-media-fallback" aria-hidden="true" />
              <div className="fabric-detail-image-status" role="status">Photo unavailable for this colour</div>
            </>
          )}
        </div>
        <FullResolutionImageLink src={image} originalSrc={originalImages[image]} />
      </div>}
      <div className="fabric-detail-panel">
        <FabricBreadcrumb typePage={typePage} />
        <span className="osr-eyebrow">Catalogue preview</span>
        <h1><ProductName id={product.id} name={product.name} /></h1>
        <p className="fabric-detail-desc">Browse the specifications and colour options. Online ordering is not yet open for this fabric.</p>
        {cataloguePrice > 0 && (
          <div className="fabric-detail-price">
            <strong>{formatMoney(cataloguePrice)}</strong><span>per metre</span>
          </div>
        )}
        <dl className="fabric-spec-table">
          {fabricSpecRows(product, product.fabric).map(([label, value]) => (
            <div key={label} className="fabric-spec-row"><dt><T>{label}</T></dt><dd>{translateSpecValue(t, value)}</dd></div>
          ))}
        </dl>
        <div className="fabric-option-group">
          <div className="fabric-option-head">
            <strong>Colour options</strong>
            <span aria-live="polite">{colour ? colour.name : `${colours.length} options${width ? ` · ${width} wide` : ''}`}</span>
          </div>
          <div className="fabric-swatches">
            {colours.map(item => (
              <button key={item.rawName} type="button" className="fabric-swatch" aria-pressed={item === colour}
                onClick={() => setSelected(item.rawName)}>
                {item.image && <span className="fabric-swatch-preview" aria-hidden="true">
                  <Image src={item.image} alt="" fill sizes={COLOUR_THUMBNAIL_SIZE} />
                </span>}
                {item.name}
              </button>
            ))}
          </div>
        </div>
        <div style={{ marginTop: 24, display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
          <Link
            href={`/bespoke?subject=${encodeURIComponent(`Silk fabric enquiry: ${product.name}${colour ? ` (${colour.name})` : ''}`)}`}
            className="osr-btn osr-btn--ink"
          >
            <T>Enquire / Request Swatch</T>
          </Link>
          <Link href="/collections/silk-fabric" className="osr-textlink"><T>Browse all silk fabrics</T></Link>
        </div>
      </div>
    </div>
  )
}

export default function FabricProductClient(props) {
  if (props.product.fabric?.catalogueOnly) return <FabricCatalogueDetail product={props.product} typePage={props.typePage} originalImages={props.originalImages} />
  return <OrderableFabricProduct {...props} />
}

function OrderableFabricProduct({ product, typePage, initialSkuId = '', initialShippingSettings, related = [], weaveSiblings = EMPTY_SIBLINGS, initialReviews = null, skus = EMPTY_SKUS, originalImages = {} }) {
  const router = useRouter()
  const { money: marketMoney, shippingMoney: marketShipMoney, thresholdMoney: marketThresholdMoney, shipping: marketShipping, currency, ready } = useMarket()
  const { t, lang } = useLanguage()
  const formatMoney = !ready ? marketMoney : currency === 'GBP' ? amount => formatGBP(amount, languageTag(lang)) : marketMoney
  const formatShip = !ready ? marketShipMoney : currency === 'GBP' ? amount => formatGBP(amount, languageTag(lang)) : marketShipMoney
  const formatThreshold = !ready ? marketThresholdMoney : currency === 'GBP' ? amount => formatGBP(amount, languageTag(lang)) : marketThresholdMoney
  const colours = product.fabric?.colours || EMPTY_COLOURS
  const initialColour = colours.find(item => item.skuId === initialSkuId) || colours[0]
  const hasColourPhotos = colours.some(item => item.image)
  const fallbackImage = hasColourPhotos ? null : product.images?.[0] || null
  const initialImage = initialColour?.image || fallbackImage
  const [colourId, setColourId] = useState(() => initialColour?.skuId || '')
  const [imageResult, setImageResult] = useState(null)
  const [metres, setMetres] = useState('1')
  const [added, setAdded] = useState(false)
  const [buyingNow, setBuyingNow] = useState(false)
  const [error, setError] = useState('')
  const [colourQuery, setColourQuery] = useState('')
  const [swatchesExpanded, setSwatchesExpanded] = useState(false)
  const [lightboxOpen, setLightboxOpen] = useState(false)
  const [showStickyBar, setShowStickyBar] = useState(false)
  const hydrated = useSyncExternalStore(NOOP_SUBSCRIBE, () => true, () => false)
  const deliveryWindow = hydrated ? estimatedDeliveryRange(new Date(), languageTag(lang)) : ''
  const addedTimer = useRef(null)
  const preloadIntentTimer = useRef(null)
  const lastWarmedColour = useRef(null)
  const buyControlsRef = useRef(null)
  const lightboxRef = useRef(null)
  const addItem = useCart(state => state.addItem)
  const items = useCart(state => state.items)
  const { settings: baseShipping, error: shippingError } = useShippingSettings(initialShippingSettings)
  const shippingSettings = marketShipping || baseShipping
  const colour = colours.find(item => item.skuId === colourId) || colours[0]
  const analyticsSku = skus.find(item => item.id === colour?.skuId) || null
  useProductAnalytics(product, analyticsSku)
  const image = colour?.image || fallbackImage
  const greigeContact = fabricGreigeContactRequired(product, colour)
  const mainImageSettled = imageResult !== null
  const imageLoading = Boolean(image && imageResult?.src !== image && (mainImageSettled || colourId !== initialColour?.skuId))
  const imageFailed = imageResult?.src === image && imageResult?.failed
  const canZoom = Boolean(!greigeContact && image && !imageFailed)
  const lightboxVisible = Boolean(lightboxOpen && canZoom)
  useBodyScrollLock(lightboxVisible)

  const trimmedQuery = colourQuery.trim().toLowerCase()
  const filteredColours = useMemo(() => {
    if (!trimmedQuery) return colours
    return colours.filter(item =>
      String(item.name || '').toLowerCase().includes(trimmedQuery) ||
      String(item.rawName || '').toLowerCase().includes(trimmedQuery)
    )
  }, [colours, trimmedQuery])
  const shouldCollapseSwatches = !trimmedQuery && !swatchesExpanded && filteredColours.length > COLLAPSED_SWATCH_LIMIT
  const visibleColours = useMemo(() => {
    if (!shouldCollapseSwatches) return filteredColours
    const slice = filteredColours.slice(0, COLLAPSED_SWATCH_LIMIT)
    if (colour && !slice.some(item => item.skuId === colour.skuId)) {
      return [...slice.slice(0, COLLAPSED_SWATCH_LIMIT - 1), colour]
    }
    return slice
  }, [shouldCollapseSwatches, filteredColours, colour])

  useEffect(() => () => {
    clearTimeout(addedTimer.current)
    clearTimeout(preloadIntentTimer.current)
  }, [])

  useEffect(() => {
    if (!lightboxVisible) return
    const previous = document.activeElement
    const dialog = lightboxRef.current
    const closeBtn = dialog?.querySelector('.product-lightbox-close')
    closeBtn?.focus({ preventScroll: true })
    const onKey = event => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setLightboxOpen(false)
        return
      }
      if (event.key === 'Tab' && dialog) {
        const focusables = [...dialog.querySelectorAll('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])')]
        loopTabFocus(event, focusables, document.activeElement, el => dialog.contains(el))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      if (previous?.isConnected && typeof previous.focus === 'function') {
        previous.focus({ preventScroll: true })
      }
    }
  }, [lightboxVisible])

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

  // Apply a shared ?sku= link after mount without making the page dynamic.
  useEffect(() => {
    if (typeof window === 'undefined') return
    const requested = new URLSearchParams(window.location.search).get('sku')
    if (!requested) return
    const match = colours.find(item => item.skuId === requested)
    if (!match) return
    const timer = window.setTimeout(() => setColourId(match.skuId), 0)
    return () => window.clearTimeout(timer)
  }, [colours])

  const cancelColourPreload = () => clearTimeout(preloadIntentTimer.current)
  const queueColourPreload = src => {
    cancelColourPreload()
    const connection = navigator.connection
    if (!src || src === image || (initialImage && !mainImageSettled) ||
        connection?.saveData || /2g$/.test(connection?.effectiveType || '')) return

    preloadIntentTimer.current = setTimeout(() => {
      if (lastWarmedColour.current === src) return
      lastWarmedColour.current = src
      preloadColourImage(src)
    }, 120)
  }

  const selectColour = item => {
    cancelColourPreload()
    setColourId(item.skuId)
    setMetres('1')
    setError('')
    if (typeof window !== 'undefined' && item.skuId) {
      const url = new URL(window.location.href)
      url.searchParams.set('sku', item.skuId)
      window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash)
    }
  }

  useEffect(() => {
    if (!buyingNow) return
    const reset = () => {
      if (window.location.pathname !== '/checkout') setBuyingNow(false)
    }
    const timer = setTimeout(reset, 8000)
    window.addEventListener('pageshow', reset)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('pageshow', reset)
    }
  }, [buyingNow])

  if (!colour) {
    return (
      <div className="fabric-detail fabric-detail--empty">
        <FabricBreadcrumb typePage={typePage} />
        <h1><ProductName id={product.id} name={product.name} /></h1>
        <p>This fabric has no available colour at the moment.</p>
        <Link className="osr-textlink" href="/collections/silk-fabric">Back to the fabric library</Link>
      </div>
    )
  }

  const inBasket = items?.find(item => item.skuId === colour.skuId)?.qty || 0
  const availableStock = Math.max(0, addFabricLengths(colour.stock, -inBasket))
  const maxCut = product.fabric.maxCutM
  const cutRemaining = maxCut ? Math.max(0, addFabricLengths(maxCut, -inBasket)) : 0
  const remaining = Math.min(availableStock, cutRemaining)
  const minimum = 1
  const limit = remaining >= minimum ? remaining : 0
  const parsed = Number(metres)
  const valid = isFabricLength(parsed) && parsed >= minimum && parsed <= limit
  const total = valid ? penceToGBP(lineSubtotalPence({ price: colour.price, qty: parsed })) : '0.00'
  const canBuy = valid && limit > 0
  const specs = fabricSpecRows(product, product.fabric)
  const specValue = pattern => {
    const row = specs.find(([label]) => pattern.test(String(label || '')))
    return row ? String(row[1] || '').trim() : ''
  }
  const heroSummaryParts = [
    translateSpecValue(t, specValue(/composition|fibre|fiber/i)),
    translateSpecValue(t, specValue(/^weight$/i)),
    specValue(/^width$/i) ? t('{width} wide', { width: specValue(/^width$/i) }) : '',
    translateSpecValue(t, specValue(/^use$/i)),
  ].filter(Boolean)
  const careText = typeof product.careInstructions === 'string' ? product.careInstructions.trim() : ''
  const careHtml = typeof product.careInstructionsHtml === 'string' ? product.careInstructionsHtml : ''
  const translatedCareText = lang !== 'en' && careText ? translateMultilineText(t, careText) : ''
  const hasTranslatedCare = Boolean(translatedCareText && translatedCareText !== careText)

  const step = delta => {
    if (!limit) return
    const base = isFabricLength(parsed) ? parsed : minimum
    const next = Math.min(limit, Math.max(minimum, addFabricLengths(base, delta)))
    setMetres(String(next))
  }

  const buildFabricItem = () => ({
    skuId: colour.skuId,
    productId: product.id,
    name: product.name,
    skuDesc: fabricSkuDescription(product, { colour: colour.rawName || colour.name }),
    colour: colour.rawName || colour.name,
    colourLabel: colour.name,
    colourHex: colour.hex,
    price: colour.price,
    qty: parsed,
    stockQty: fabricQuantityLimit(colour.stock, maxCut),
    image,
    unit: 'm',
    href: `/collections/silk-fabric/${product.slug}`,
  })

  const addCut = () => {
    if (!canBuy) return
    if (addItem(buildFabricItem()) === false) {
      setError('The available stock changed. Please reduce the metres or refresh the page.')
      return
    }
    setError('')
    const nextLimit = Math.max(0, Math.round((limit - parsed) * 10) / 10)
    if (nextLimit >= 1 && parsed > nextLimit) setMetres(String(nextLimit))
    trackProductEvent('add_to_cart', product, analyticsSku, parsed)
    setAdded(true)
    clearTimeout(addedTimer.current)
    addedTimer.current = setTimeout(() => setAdded(false), 2000)
  }

  const buyNowCut = () => {
    if (!canBuy || buyingNow) return
    if (addItem(buildFabricItem(), { openDrawer: false }) === false) {
      setError('The available stock changed. Please reduce the metres or refresh the page.')
      return
    }
    setError('')
    setBuyingNow(true)
    trackProductEvent('add_to_cart', product, analyticsSku, parsed)
    const nextItem = buildFabricItem()
    const nextItems = [...(items || []), nextItem]
    const nextSubtotal = nextItems.reduce((sum, entry) => sum + Number(entry.price || 0) * Number(entry.qty || 0), 0)
    trackBeginCheckout(nextItems, nextSubtotal)
    try {
      router.push('/checkout')
    } catch {
      setBuyingNow(false)
    }
  }

  return (
    <>
    <div className="fabric-detail">
      <div className="fabric-detail-media">
        <div
          className={canZoom ? 'fabric-detail-media-frame is-zoomable' : 'fabric-detail-media-frame'}
          onClick={() => { if (canZoom) setLightboxOpen(true) }}
          role={canZoom ? 'button' : undefined}
          tabIndex={canZoom ? 0 : undefined}
          aria-label={canZoom ? t('Product photo viewer') : undefined}
          onKeyDown={event => {
            if (canZoom && (event.key === 'Enter' || event.key === ' ')) {
              event.preventDefault()
              setLightboxOpen(true)
            }
          }}
        >
          {greigeContact ? (
            <Link className="fabric-greige-contact" href="/contact" aria-label="Contact us about Natural Greige">
              <Image src="/images/fabric/greige-contact.webp" alt="Please contact us"
                fill loading="eager" sizes={MAIN_IMAGE_SIZES} />
            </Link>
          ) : image ? (
            <>
              {imageLoading && colour.image && (
                <Image src={image} alt="" fill sizes={COLOUR_THUMBNAIL_SIZE} loading="eager" />
              )}
              <Image key={image} src={image} alt={colour.image ? `${product.name} — ${colour.name}` : product.name}
                fill loading="eager" fetchPriority={colourId === initialColour?.skuId ? 'high' : 'auto'} sizes={MAIN_IMAGE_SIZES}
                className={imageLoading || imageFailed ? 'fabric-detail-image--hidden' : undefined}
                onLoad={() => setImageResult({ src: image, failed: false })}
                onError={() => setImageResult({ src: image, failed: true })} />
            </>
          ) : (
            <div className="fabric-media-fallback" aria-hidden="true" />
          )}
          {!greigeContact && (imageLoading || imageFailed) && (
            <div className={imageLoading ? "fabric-detail-image-status fabric-detail-image-status--loading" : "fabric-detail-image-status"} role="status">
              <T>{imageLoading ? 'Loading image…' : 'Image unavailable'}</T>
            </div>
          )}
          {!greigeContact && !image && hasColourPhotos && (
            <div className="fabric-detail-image-status" role="status"><T>Photo unavailable for this colour</T></div>
          )}
          <span className="osr-badge osr-badge--ink"><T>Sold by the metre</T></span>
          {canZoom && (
            <span className="fabric-zoom-hint" aria-hidden="true">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="11" cy="11" r="7" />
                <line x1="21" y1="21" x2="16.65" y2="16.65" />
                <line x1="11" y1="8" x2="11" y2="14" />
                <line x1="8" y1="11" x2="14" y2="11" />
              </svg>
            </span>
          )}
        </div>
        <div className="fabric-detail-media-note">
          <span>{colour.name}{product.fabric.width ? ` · ${product.fabric.width}` : ''}</span>
          <span className="fabric-colour-dot" style={{ background: colour.hex }} aria-hidden="true" />
        </div>
        {!greigeContact && <FullResolutionImageLink src={image} originalSrc={originalImages[image]} />}
      </div>

      <div className="fabric-detail-panel">
        <FabricBreadcrumb typePage={typePage} />
        <span className="osr-eyebrow"><T>Silk Fabric by the Metre</T></span>
        <h1><ProductName id={product.id} name={product.name} /></h1>
        {heroSummaryParts.length > 0 && (
          <p className="fabric-detail-summary">{heroSummaryParts.join(' · ')}</p>
        )}

        <div className="fabric-detail-price">
          <strong>{formatMoney(colour.price)}</strong>
          <span><T>per metre</T>{product.fabric.width ? ` · ${product.fabric.width}` : ''} · <T>cut to order</T></span>
        </div>
        <p className="fabric-stock-note" style={{ marginTop: 6 }}>
          <T>Shipping calculated at checkout · Import duties depend on destination.</T>
        </p>

        <p className={`fabric-stock-note ${limit === 0 ? 'is-empty' : ''}`}>
          {!maxCut
            ? <T>The maximum continuous cut is not configured for this fabric, so it cannot be ordered yet.</T>
            : limit === 0
              ? (inBasket > 0 && remaining > 0
                ? t('Up to {cut} m more can be adjusted in your basket.', { cut: remaining })
                : <T>No further continuous cut is available.</T>)
              : t('One continuous cut up to {cut} m · {stock} m available in {colour}.', { cut: cutRemaining, stock: availableStock, colour: colour.name })}
        </p>

        <FabricWeaveSiblings productId={product.id} siblings={weaveSiblings} />

        <div className="fabric-option-group">
          <div className="fabric-option-head">
            <strong><T>Colour</T></strong>
            <span>{colour.name}</span>
          </div>
          {colours.length > COLLAPSED_SWATCH_LIMIT && (
            <div className="fabric-swatch-tools">
              <input
                type="search"
                className="fabric-swatch-search"
                value={colourQuery}
                onChange={event => setColourQuery(event.target.value)}
                placeholder={t('Search colour…')}
                aria-label={t('Search colour…')}
              />
              {trimmedQuery && (
                <button type="button" className="fabric-swatch-clear" onClick={() => setColourQuery('')}>
                  <T>Clear</T>
                </button>
              )}
            </div>
          )}
          <div className="fabric-swatches">
            {visibleColours.map(item => (
              <button key={item.skuId} type="button" className="fabric-swatch" aria-pressed={item.skuId === colour.skuId}
                onPointerEnter={event => {
                  if (event.pointerType !== 'touch') queueColourPreload(item.image)
                }} onPointerLeave={cancelColourPreload}
                onFocus={() => queueColourPreload(item.image)} onBlur={cancelColourPreload}
                onClick={() => selectColour(item)} style={{ '--swatch': item.hex }}>
                <span className="fabric-swatch-preview" aria-hidden="true">
                  {item.image && <Image src={item.image} alt="" fill sizes={COLOUR_THUMBNAIL_SIZE} />}
                </span>
                {item.name}
              </button>
            ))}
            {visibleColours.length === 0 && (
              <p className="fabric-metres-note"><T>No matching colour</T></p>
            )}
          </div>
          {!trimmedQuery && filteredColours.length > COLLAPSED_SWATCH_LIMIT && (
            <button type="button" className="fabric-swatch-more" onClick={() => setSwatchesExpanded(value => !value)}>
              {swatchesExpanded
                ? <T>Show fewer colours</T>
                : t('Show all {count} colours', { count: filteredColours.length })}
            </button>
          )}
          <p className="silk-shade-note" style={{ marginTop: 10, marginBottom: 0 }}>
            <T>Natural mulberry silk may vary slightly in tone under different lighting.</T>
          </p>
          <div className="fabric-shade-link">
            <Link href={`/contact?subject=${encodeURIComponent(`Shade check: ${product.name} (${colour.name})`)}`} className="osr-textlink">
              <T>Need a shade check before cutting? Contact us</T>
            </Link>
          </div>
        </div>

        <div className="fabric-option-group">
          <div className="fabric-option-head">
            <strong><T>Metres</T></strong>
            <span><T>1 m minimum · 0.1 m increments</T></span>
          </div>
          <div className="fabric-metres">
            <button type="button" onClick={() => step(-FABRIC_METRE_STEP)} aria-label={t('Decrease metres')} disabled={!limit || parsed <= minimum}>−</button>
            <input type="number" inputMode="decimal" min={minimum} max={limit || minimum} step={FABRIC_METRE_STEP}
              value={metres} onChange={event => setMetres(event.target.value)}
              onBlur={() => { if (!valid && limit) setMetres(String(Math.min(Math.max(minimum, Math.round((parsed || minimum) * 10) / 10), limit))) }}
              aria-label={t('Metres of fabric')} aria-invalid={!valid} aria-describedby="fabric-metres-note" disabled={!limit} />
            <span><T>metres</T></span>
            <button type="button" onClick={() => step(FABRIC_METRE_STEP)} aria-label={t('Increase metres')} disabled={!limit || parsed >= limit}>+</button>
          </div>
          {limit > 0 && (
            <div className="fabric-quick-metres">
              {[1, 2, 3, 5].filter(value => value <= limit).map(value => (
                <button key={value} type="button" className="fabric-quick-metre" aria-pressed={parsed === value} onClick={() => setMetres(String(value))}>
                  {value} m
                </button>
              ))}
            </div>
          )}
          <p className="fabric-metres-note" id="fabric-metres-note">
            {limit > 0
              ? (
                <>
                  {t('Choose {min}–{max} m for one continuous cut.', { min: minimum, max: limit })}
                  {valid && parsed > 0 ? ` (${parsed} m ≈ ${(parsed * 1.09361).toFixed(2)} yd)` : ''}
                </>
              )
              : <T>No additional length is available.</T>}
          </p>
        </div>

        <div className="fabric-total" aria-live="polite" aria-atomic="true">
          <span><T>Total</T></span>
          <div>
            <strong>{valid ? formatMoney(total) : '—'}</strong>
            <small>{valid ? t('{qty} m × {price} per metre', { qty: parsed, price: formatMoney(colour.price) }) : <T>Choose a length in 0.1 m increments</T>}</small>
          </div>
        </div>

        <FreeShippingProgress
          shippingSettings={shippingSettings}
          projectedPriceGbp={canBuy ? colour.price : 0}
          projectedQty={canBuy ? parsed : 0}
        />

        <div ref={buyControlsRef}>
          <button type="button" className="fabric-add" onClick={addCut} disabled={!canBuy}>
            <T>{added ? '✓ Added to Basket' : !maxCut ? 'Cut length not configured' : limit === 0 ? (inBasket > 0 ? (remaining > 0 ? 'Adjust Length in Basket' : 'All Available Stock in Basket') : 'Sold Out') : 'Add to Basket'}</T>
          </button>
          <button
            type="button"
            className="fabric-add"
            style={{ marginTop: 10, background: 'var(--osr-gold)' }}
            onClick={buyNowCut}
            disabled={!canBuy || buyingNow}
          >
            <T>{buyingNow ? 'Redirecting…' : 'Buy Now'}</T>
          </button>
        </div>
        {error && <p className="fabric-error" role="alert">{error}</p>}

        <div className="product-trust-bar">
          <span className="product-trust-item">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>
            <T>Secure Checkout</T>
          </span>
          <span className="product-trust-item">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" /><path d="m3.3 7 8.7 5 8.7-5" /><path d="M12 22V12" /></svg>
            <T>Tracked Delivery</T>
          </span>
          <span className="product-trust-item">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3 14.8 9.2 21 12l-6.2 2.8L12 21l-2.8-6.2L3 12l6.2-2.8Z" /></svg>
            <T>Grade 6A Mulberry Silk</T>
          </span>
        </div>
        <PaymentMethodsStrip />

        {(product.descriptionHtml || product.description) && (
          <section className="fabric-detail-about" aria-label={t('About this cloth')}>
            <h2><T>About this cloth</T></h2>
            {product.descriptionHtml ? (
              <ProductDescription id={product.id}><div className="fabric-detail-desc" dangerouslySetInnerHTML={{ __html: product.descriptionHtml }} /></ProductDescription>
            ) : (
              <ProductDescription id={product.id}><p className="fabric-detail-desc">{product.description}</p></ProductDescription>
            )}
          </section>
        )}

        <details style={{ marginTop: 20, borderTop: '1px solid var(--sand)', borderBottom: '1px solid var(--sand)', padding: '14px 0' }}>
          <summary style={{ cursor: 'pointer', fontSize: 11, letterSpacing: '.18em', textTransform: 'uppercase', color: 'var(--ink)' }}>
            <T>Silk Care &amp; Yardage Reference</T>
          </summary>
          <div style={{ marginTop: 12, fontSize: 13, lineHeight: 1.9, color: 'var(--osr-muted)' }}>
            <p style={{ margin: '0 0 8px' }}><T>1 metre ≈ 1.09 yards (39.37 inches). Typical estimates: scarf or pillowcase 1–1.5 m; camisole or blouse 1.5–2 m; bias dress 2.5–3.5 m.</T></p>
            {hasTranslatedCare ? (
              <p style={{ margin: '0 0 8px', whiteSpace: 'pre-line' }}>{translatedCareText}</p>
            ) : careHtml ? (
              <div className="fabric-care-copy" dangerouslySetInnerHTML={{ __html: careHtml }} />
            ) : careText ? (
              <p style={{ margin: '0 0 8px' }}>{careText}</p>
            ) : (
              <p style={{ margin: '0 0 8px' }}>
                <T>Hand wash gently in cool water with pH-neutral silk detergent or dry clean. Press on reverse at low silk temperature using a pressing cloth.</T>
              </p>
            )}
            <p style={{ margin: 0 }}>
              <Link href="/care-guide" style={{ color: 'var(--osr-gold)', textDecoration: 'underline' }}><T>Read full care guide →</T></Link>
            </p>
          </div>
        </details>

        <section className="fabric-delivery" aria-label={t('Delivery before you order')}>
          <h2><T>Delivery before you order</T></h2>
          {deliveryWindow && (
            <p className="delivery-window-line">{t('Order today — estimated delivery: {window}', { window: deliveryWindow })}</p>
          )}
          <p>{shippingSettings && lang !== 'en'
            ? translatedDelivery(t, shippingSettings, formatMoney, formatShip, formatThreshold)
            : shippingSettings
              ? t('Shipping is {description}.', { description: shippingDescription(shippingSettings, formatShip, formatThreshold) })
              : shippingError
                ? <T>Delivery charges are currently unavailable.</T>
                : <T>Loading delivery charges…</T>}</p>
          <p><T>Ships from our workshop in China. Usually dispatched within 2 business days after payment; estimated transit 7–15 days after dispatch.</T></p>
          <p><T>Multiple metres of the same fabric and colour are cut in one continuous length, up to the maximum shown.</T></p>
          <p><T>Cut-to-order silk fabric is custom cut for your order and is non-returnable for change of mind. Faulty or incorrect items are always refunded or replaced.</T></p>
          <Link className="osr-textlink" href="/shipping-returns"><T>Delivery, customs &amp; returns</T></Link>
        </section>

        <dl className="fabric-spec-table">
          {specs.map(([label, value]) => (
            <div key={label} className="fabric-spec-row">
              <dt><T>{label}</T></dt>
              <dd>{translateSpecValue(t, value)}</dd>
            </div>
          ))}
          <div className="fabric-spec-row">
            <dt><T>Price</T></dt>
            <dd>{t('{price} per metre', { price: formatMoney(colour.price) })}</dd>
          </div>
          <div className="fabric-spec-row">
            <dt><T>Colours</T></dt>
            <dd>{colours.map(item => translateSpecValue(t, item.name)).join(' · ')}</dd>
          </div>
        </dl>

        <nav className="product-guide-links" style={{ padding: '24px 0 0' }} aria-label={t('Product guides')}>
          <Link href="/journal/16-vs-19-vs-22-momme-silk-which-weight-to-choose"><T>16 vs 19 vs 22 momme guide</T></Link>
          <Link href="/journal/chiffon-organza-habotai-silk-fabric-guide"><T>Compare silk weaves</T></Link>
          <Link href="/journal/how-to-cut-and-sew-slippery-silk-fabric"><T>Cutting &amp; sewing silk tips</T></Link>
          <Link href="/care-guide"><T>Silk Care Guide</T></Link>
        </nav>

        <ProductMiniFaq collection="silk-fabric" />

        <ProductReviews
          productId={product.id}
          defaultVariant={colour?.name || ''}
          initialSummary={initialReviews}
        />

        {related.length > 0 && (
          <section className="fabric-related" aria-labelledby="fabric-related-title">
            <div className="fabric-related-head">
              <h2 id="fabric-related-title"><T>Other cloths to compare</T></h2>
              <Link className="osr-textlink" href={localPath('/collections/silk-fabric', lang)}><T>All fabric</T></Link>
            </div>
            <div className="fabric-related-grid">
              {related.map(item => (
                <Link key={item.id} className="fabric-related-card" href={`/collections/silk-fabric/${item.slug}`}>
                  <div className="fabric-related-media">
                    {Array.isArray(item.images) && item.images[0] ? (
                      <Image src={item.images[0]} alt={item.name} fill sizes="72px" style={{ objectFit: 'cover' }} />
                    ) : <div className="fabric-media-fallback" aria-hidden="true" />}
                  </div>
                  <div>
                    <h3><ProductName id={item.id} name={item.name} /></h3>
                    <p>{item.price > 0 ? t('From {price} per metre', { price: formatMoney(item.price) }) : <T>View the cloth</T>}</p>
                  </div>
                </Link>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>

    {showStickyBar && (
      <div className="product-sticky-bar" aria-label={t('Quick add to basket')}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontFamily: 'var(--font-display)', fontSize: 14, color: 'var(--ink)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {colour.name}{valid ? ` · ${parsed} m` : ''}
          </div>
          <div style={{ fontSize: 12, color: 'var(--osr-muted)' }}>
            {valid ? formatMoney(total) : formatMoney(colour.price)}
          </div>
        </div>
        <button
          type="button"
          disabled={!canBuy}
          onClick={addCut}
          style={{
            height: 44, padding: '0 22px', flexShrink: 0,
            background: added ? 'var(--osr-gold)' : 'var(--ink)', color: '#fff', border: 'none',
            fontFamily: 'var(--font-body)', fontSize: 9, letterSpacing: '.24em', textTransform: 'uppercase',
            cursor: canBuy ? 'pointer' : 'not-allowed',
            opacity: canBuy ? 1 : 0.5,
          }}
        >
          <T>{added ? '✓ Added to Basket' : limit === 0 ? (inBasket > 0 ? (remaining > 0 ? 'Adjust Length in Basket' : 'All Available Stock in Basket') : 'Sold Out') : 'Add to Basket'}</T>
        </button>
      </div>
    )}

    {lightboxVisible && (
      <div
        ref={lightboxRef}
        className="product-lightbox"
        role="dialog"
        aria-modal="true"
        aria-label={t('Product photo viewer')}
        onClick={event => { if (event.target === event.currentTarget) setLightboxOpen(false) }}
      >
        <button type="button" className="product-lightbox-close" aria-label={t('Close')} onClick={() => setLightboxOpen(false)}>×</button>
        <div className="product-lightbox-stage">
          <Image
            src={originalImages[image] || image}
            alt={colour.image ? `${product.name} — ${colour.name}` : product.name}
            fill
            sizes="95vw"
            style={{ objectFit: 'contain' }}
          />
        </div>
        <div className="product-lightbox-count">{colour.name}</div>
      </div>
    )}
    </>
  )
}
