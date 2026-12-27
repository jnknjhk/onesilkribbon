'use client'
import { T, ProductName, ProductDescription, useLanguage } from '@/components/Language'
import { useMarket } from '@/components/Market'
import { languageTag } from '@/lib/locale-paths'

import '../../app/fabric.css'
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import Image, { getImageProps } from 'next/image'
import { useCart } from '@/lib/cart'
import { formatGBP, lineSubtotalPence, penceToGBP, shippingDescription } from '@/lib/pricing'
import { FABRIC_METRE_STEP, addFabricLengths, fabricGreigeContactRequired, fabricQuantityLimit, fabricSkuDescription, fabricSpecRows, isFabricLength } from '@/lib/fabric'
import { useShippingSettings } from '@/lib/use-shipping-settings'
import { STANDARD_RETURN_DAYS } from '@/lib/merchant-return-policy'
import { useProductAnalytics } from '@/lib/use-product-analytics'
import { trackProductEvent } from '@/lib/storefront-analytics'
import FullResolutionImageLink from '@/components/FullResolutionImageLink'

const COLOUR_THUMBNAIL_SIZE = '30px'
const MAIN_IMAGE_SIZES = '(max-width: 960px) 100vw, (max-width: 1440px) 47vw, 666px'
const EMPTY_COLOURS = []
const EMPTY_SKUS = []

function preloadColourImage(src) {
  const { props } = getImageProps({ src, alt: '', fill: true, sizes: MAIN_IMAGE_SIZES })
  const image = new window.Image()
  image.fetchPriority = 'low'
  image.sizes = props.sizes
  image.srcset = props.srcSet
  image.src = props.src
}

function FabricBreadcrumb({ typePage }) {
  return (
    <nav className="fabric-crumb" aria-label="Breadcrumb">
      <Link href="/"><T>Home</T></Link>
      <span aria-hidden="true">—</span>
      <Link href="/collections/silk-fabric"><T>Silk Fabric by the Metre</T></Link>
      {typePage && <>
        <span aria-hidden="true">—</span>
        <Link href={typePage.path}>{typePage.title}</Link>
      </>}
    </nav>
  )
}

function FabricCatalogueDetail({ product, typePage, originalImages = {} }) {
  const { money: marketMoney, currency, ready } = useMarket()
  const { lang } = useLanguage()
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
            <div key={label} className="fabric-spec-row"><dt>{label}</dt><dd>{value}</dd></div>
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

function OrderableFabricProduct({ product, typePage, initialSkuId = '', initialShippingSettings, related = [], skus = EMPTY_SKUS, originalImages = {} }) {
  const router = useRouter()
  const { money: marketMoney, shippingMoney: marketShipMoney, thresholdMoney: marketThresholdMoney, shipping: marketShipping, currency, ready } = useMarket()
  const { lang } = useLanguage()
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
  const addedTimer = useRef(null)
  const preloadIntentTimer = useRef(null)
  const lastWarmedColour = useRef(null)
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

  useEffect(() => () => {
    clearTimeout(addedTimer.current)
    clearTimeout(preloadIntentTimer.current)
  }, [])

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
    try {
      router.push('/checkout')
    } catch {
      setBuyingNow(false)
    }
  }

  return (
    <div className="fabric-detail">
      <div className="fabric-detail-media">
        <div className="fabric-detail-media-frame">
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
              {imageLoading ? 'Loading image…' : 'Image unavailable'}
            </div>
          )}
          {!greigeContact && !image && hasColourPhotos && (
            <div className="fabric-detail-image-status" role="status">Photo unavailable for this colour</div>
          )}
          <span className="osr-badge osr-badge--ink">Sold by the metre</span>
        </div>
        <div className="fabric-detail-media-note">
          <span>{colour.name}{product.fabric.width ? ` · ${product.fabric.width} wide` : ''}</span>
          <span className="fabric-colour-dot" style={{ background: colour.hex }} aria-hidden="true" />
        </div>
        {!greigeContact && <FullResolutionImageLink src={image} originalSrc={originalImages[image]} />}
      </div>

      <div className="fabric-detail-panel">
        <FabricBreadcrumb typePage={typePage} />
        <span className="osr-eyebrow"><T>Silk Fabric by the Metre</T></span>
        <h1><ProductName id={product.id} name={product.name} /></h1>
        {product.descriptionHtml ? (
          <ProductDescription id={product.id}><div className="fabric-detail-desc" dangerouslySetInnerHTML={{ __html: product.descriptionHtml }} /></ProductDescription>
        ) : (
          <ProductDescription id={product.id}><p className="fabric-detail-desc">{product.description}</p></ProductDescription>
        )}

        <div className="fabric-detail-price">
          <strong>{formatMoney(colour.price)}</strong>
          <span>per metre{product.fabric.width ? ` · ${product.fabric.width} wide` : ''} · cut to order</span>
        </div>

        <p className={`fabric-stock-note ${limit === 0 ? 'is-empty' : ''}`}>
          {!maxCut
            ? 'The maximum continuous cut is not configured for this fabric, so it cannot be ordered yet.'
            : limit === 0
              ? `No further continuous cut is available${availableStock > 0 ? ` (${availableStock} m in stock, ${cutRemaining} m left in the cut limit)` : ''}.`
              : `One continuous cut up to ${cutRemaining} m · ${availableStock} m available in ${colour.name}.`}
        </p>

        <div className="fabric-option-group">
          <div className="fabric-option-head">
            <strong><T>Colour</T></strong>
            <span>{colour.name}</span>
          </div>
          <div className="fabric-swatches">
            {colours.map(item => (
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
          </div>
        </div>

        <div className="fabric-option-group">
          <div className="fabric-option-head">
            <strong>Metres</strong>
          <span>1 m minimum · 0.1 m increments</span>
          </div>
          <div className="fabric-metres">
            <button type="button" onClick={() => step(-FABRIC_METRE_STEP)} aria-label="Decrease metres" disabled={!limit || parsed <= minimum}>−</button>
            <input type="number" inputMode="decimal" min={minimum} max={limit || minimum} step={FABRIC_METRE_STEP}
              value={metres} onChange={event => setMetres(event.target.value)}
              onBlur={() => { if (!valid && limit) setMetres(String(Math.min(Math.max(minimum, Math.round((parsed || minimum) * 10) / 10), limit))) }}
              aria-label="Metres of fabric" aria-invalid={!valid} aria-describedby="fabric-metres-note" disabled={!limit} />
            <span>metres</span>
            <button type="button" onClick={() => step(FABRIC_METRE_STEP)} aria-label="Increase metres" disabled={!limit || parsed >= limit}>+</button>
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
            {limit > 0 ? `Choose ${minimum}–${limit} m for one continuous cut.` : 'No additional length is available.'}
          </p>
        </div>

        <div className="fabric-total" aria-live="polite" aria-atomic="true">
          <span><T>Total</T></span>
          <div>
            <strong>{valid ? formatMoney(total) : '—'}</strong>
            <small>{valid ? `${parsed} m × ${formatMoney(colour.price)} per metre` : 'Choose a length in 0.1 m increments'}</small>
          </div>
        </div>

        <button type="button" className="fabric-add" onClick={addCut} disabled={!canBuy}>
          <T>{added ? '✓ Added to Basket' : !maxCut ? 'Cut length not configured' : limit === 0 ? (inBasket > 0 ? 'All Available Stock in Basket' : 'Sold Out') : 'Add to Basket'}</T>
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
        {error && <p className="fabric-error" role="alert">{error}</p>}

        <details style={{ marginTop: 20, borderTop: '1px solid var(--sand)', borderBottom: '1px solid var(--sand)', padding: '14px 0' }}>
          <summary style={{ cursor: 'pointer', fontSize: 11, letterSpacing: '.18em', textTransform: 'uppercase', color: 'var(--ink)' }}>
            <T>Silk Care &amp; Yardage Reference</T>
          </summary>
          <div style={{ marginTop: 12, fontSize: 13, lineHeight: 1.9, color: 'var(--osr-muted)' }}>
            <p style={{ margin: '0 0 8px' }}>1 metre ≈ 1.09 yards (39.37 inches). Typical estimates: scarf or pillowcase 1–1.5 m; camisole or blouse 1.5–2 m; bias dress 2.5–3.5 m.</p>
            <p style={{ margin: 0 }}>Hand wash gently in cool water with pH-neutral silk detergent or dry clean. Press on reverse at low silk temperature using a pressing cloth. <Link href="/care-guide" style={{ color: 'var(--osr-gold)', textDecoration: 'underline' }}>Read full care guide →</Link></p>
          </div>
        </details>

        <section className="fabric-delivery" aria-label="Delivery and cutting">
          <h2><T>Delivery before you order</T></h2>
          <p>{shippingSettings ? `Shipping is ${shippingDescription(shippingSettings, formatShip, formatThreshold)}.` : shippingError ? 'Delivery charges are currently unavailable.' : 'Loading delivery charges…'}</p>
          <p>Ships from our workshop in China. Usually dispatched within 2 business days after payment; estimated transit 7–15 days after dispatch.</p>
          <p>Multiple metres of the same fabric and colour are cut in one continuous length, up to the maximum shown. Standard products: request a return within {STANDARD_RETURN_DAYS} days of delivery. Faulty-item rights are unaffected.</p>
          <Link className="osr-textlink" href="/shipping-returns">Delivery, customs &amp; returns</Link>
        </section>

        <dl className="fabric-spec-table">
          {specs.map(([label, value]) => (
            <div key={label} className="fabric-spec-row">
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
          <div className="fabric-spec-row">
            <dt>Price</dt>
            <dd>{formatMoney(colour.price)} per metre</dd>
          </div>
          <div className="fabric-spec-row">
            <dt>Colours</dt>
            <dd>{colours.map(item => item.name).join(' · ')}</dd>
          </div>
        </dl>

        {related.length > 0 && (
          <section className="fabric-related" aria-labelledby="fabric-related-title">
            <div className="fabric-related-head">
              <h2 id="fabric-related-title">Other cloths to compare</h2>
              <Link className="osr-textlink" href="/collections/silk-fabric">All fabric</Link>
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
                    <p>{item.price > 0 ? `From ${formatMoney(item.price)} per metre` : 'View the cloth'}</p>
                  </div>
                </Link>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  )
}
