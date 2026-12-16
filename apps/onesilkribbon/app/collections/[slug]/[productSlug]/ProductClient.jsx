'use client'
import { T, ProductName, ProductDescription, useLanguage, translatedDelivery } from '@/components/Language'
import { useMarket } from '@/components/Market'
import { STANDARD_RETURN_DAYS } from '@/lib/merchant-return-policy'
import { useState, useEffect, useRef, useMemo } from 'react'
import Link from 'next/link'
import dynamic from 'next/dynamic'
import NextImage from 'next/image'
import FullResolutionImageLink from '@/components/FullResolutionImageLink'
import { useRouter } from 'next/navigation'
import { useCart } from '@/lib/cart'
import { skuAttributes, matchSku, merchantVariantAttributes, variantUrl } from '@/lib/product-variants'
import { shippingDescription, formatGBP } from '@/lib/pricing'
import { languageTag } from '@/lib/locale-paths'
import { useShippingSettings } from '@/lib/use-shipping-settings'
import { productOptionGroups, selectionIsComplete, selectedOptionRows } from '@/lib/product-selection'
import { useProductAnalytics } from '@/lib/use-product-analytics'
import { trackProductEvent } from '@/lib/storefront-analytics'

export const FabricProductClient = dynamic(() => import('@/components/fabric/FabricProductClient'))

const EMPTY_LIST = []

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

function ProductFamilyNav({ active, choices, className, label, heading, attribute, optionsKey, navigate, swatches }) {
  const { t } = useLanguage()
  if (!active) return null
  return (
    <nav className={className} aria-label={t(label)}>
      <p><T>{heading}</T> · <T>{active.name}</T></p>
      <ul>
        {choices.map(choice => {
          const targetSku = attribute ? choice[optionsKey][attribute] : null
          const names = swatches ? { 'aria-label': choice.name, title: choice.name } : {}
          const content = swatches
            ? choice.image
              ? <NextImage src={choice.image} alt="" width={42} height={42} loading="lazy" />
              : <span aria-hidden="true">{choice.name.slice(0, 2)}</span>
            : choice.name
          return <li key={choice.id}>
            {choice.id === active.id
              ? <span className={swatches ? 'current-colour' : undefined} aria-current="page" {...names}>{content}</span>
              : <Link href={choice.path} prefetch={false} {...names} onNavigate={targetSku ? event => {
                event.preventDefault()
                navigate(variantUrl(choice.path, { id: targetSku }))
              } : undefined}>{content}</Link>}
          </li>
        })}
      </ul>
    </nav>
  )
}

export default function ProductClient({ initialProduct, initialSkus, initialSku, initialShippingSettings, slug, related, colours = EMPTY_LIST, colourNote, spoolSizes = EMPTY_LIST, originalImages = {} }) {
  const { t, lang } = useLanguage()
  const { money: marketMoney, shipping: marketShipping, currency, ready } = useMarket()
  const fmt = !ready ? marketMoney : currency === 'GBP' ? amount => formatGBP(amount, languageTag(lang)) : marketMoney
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
  const [galleryTouched, setGalleryTouched] = useState(false)
  useEffect(() => () => clearTimeout(addedTimer.current), [])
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
    // 从系列页往下滑很多之后点进商品，Next.js 的默认滚动还原有时候不会把新页面滚回顶部
    // （尤其是从系列页跳到商品详情页这种嵌套路由场景），手动强制归零，
    // 用 'instant' 而不是默认的 smooth，避免落地后又能看到一段"慢慢滚上去"的动画
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' })
  }, [slug, product, initialSku])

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
  const careText = typeof product.care_instructions === 'string' ? product.care_instructions.trim() : ''
  const careHtml = typeof product.careInstructionsHtml === 'string' ? product.careInstructionsHtml : ''
  const showCareTab = Boolean(ribbonProduct || careText || careHtml)
  const detailTabs = [
    ['description', 'Description'],
    ...(showCareTab ? [['care', 'Care']] : []),
    ['shipping', 'Delivery'],
  ]
  const activeColour = colours.find(colour => colour.id === product.id)
  const selectedSize = activeColour && selectionComplete && selectedSku ? merchantVariantAttributes(product, selectedSku).size : undefined
  const activeSpoolSize = spoolSizes.find(size => size.id === product.id)
  const selectedFinish = activeSpoolSize && selectionComplete && selectedSku ? merchantVariantAttributes(product, selectedSku).color : undefined

  const handleAttrChange = (attrName, value) => {
    setGalleryTouched(true)
    setSelectedAttrs(prev => ({ ...prev, [attrName]: value }))
    setImgIdx(0)  // 切换颜色时重置到第一张图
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

  // Buy Now — 加入购物车后直接跳转结账
  const handleBuyNow = () => {
    if (buyingNow) return
    const item = buildCartItem()
    if (!item) return
    if (addItem(item) === false) return
    setBuyingNow(true)
    trackProductEvent('add_to_cart', product, selectedSku, item.qty)
    router.push('/checkout')
  }

  const navImg = (d) => {
    setGalleryTouched(true)
    setImgIdx(i => (i + d + images.length) % images.length)
  }

  return (
    <>
      <div style={{ paddingTop: 'calc(68px + env(safe-area-inset-top, 0px))', background: 'var(--cream)', minHeight: '100vh' }}>

        {/* Breadcrumb */}
        <div style={{ padding: '16px 60px', borderBottom: '1px solid var(--sand)', fontSize: 10, letterSpacing: '0.18em', textTransform: 'uppercase', color: 'var(--taupe)' }} className="bc-pad">
          <Link href="/collections" style={{ color: 'inherit', textDecoration: 'none' }}><T>Collections</T></Link>
          <span style={{ margin: '0 10px', opacity: 0.3 }}>·</span>
          <Link href={`/collections/${collectionSlug}`} style={{ color: 'inherit', textDecoration: 'none' }}><T>{collectionName}</T></Link>
          <span style={{ margin: '0 10px', opacity: 0.3 }}>·</span>
          <span style={{ color: 'var(--ink)' }}><ProductName id={product.id} name={safe(product.name)} /></span>
        </div>

        {/* ═══ ZONE 1: IMAGE + ATTRIBUTES ═══ */}
        <div style={{
          display: 'grid', gridTemplateColumns: '1fr 1fr',
          maxWidth: 1360, margin: '0 auto',
          padding: '48px 60px', gap: 64, alignItems: 'start',
        }} className="zone1">

          {/* LEFT: gallery */}
          <div>
            <div style={{ position: 'relative', width: '100%', aspectRatio: '1/1', overflow: 'hidden', background: 'var(--sand)', cursor: 'default' }} className="main-wrap">
              {(images.length > 0) ? (
                <NextImage
                  src={images[imgIdx]} alt={imageAlt(product, imgIdx, images.length)} fill
                  sizes="(max-width: 960px) 100vw, (max-width: 1360px) 44vw, 588px"
                  style={{ objectFit: 'cover', transition: 'transform .8s cubic-bezier(.25,.46,.45,.94)' }}
                  className="main-img-hover"
                  preload={!galleryTouched}
                  fetchPriority={!galleryTouched ? 'high' : 'auto'}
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
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <p style={{ fontSize: 9, letterSpacing: '.38em', textTransform: 'uppercase', color: 'var(--gold)', marginBottom: 14 }}><T>{collectionName}</T></p>
            <h1 className="product-title" style={{ fontFamily: 'var(--font-display)', fontSize: 36, fontWeight: 300, lineHeight: 1.12, color: 'var(--ink)', marginBottom: 28 }}><ProductName id={product.id} name={safe(product.name)} /></h1>

            {/* Price — 改为含税说明 + 运费提示 */}
            <div style={{ padding: '20px 0', borderTop: '1px solid var(--sand)', borderBottom: '1px solid var(--sand)', marginBottom: 30 }}>
              <div style={{ fontFamily: 'var(--font-display)', fontSize: 38, fontWeight: 300, color: 'var(--ink)', lineHeight: 1 }}>
                {hasSelected && price > 0 ? fmt(price) : minPrice > 0 ? <span style={{ fontSize: 24 }}><T>From</T> {fmt(minPrice)}</span> : '—'}
              </div>
              <p style={{ fontSize: 10, color: 'var(--taupe)', letterSpacing: '.06em', marginTop: 6, lineHeight: 1.6 }}>
                <T>Tax included. Shipping calculated at checkout.</T>
              </p>
            </div>

            <ProductFamilyNav active={activeColour} choices={colours} className="product-colours"
              label="Choose a ribbon colour" heading="Colour" attribute={selectedSize} optionsKey="sizes"
              navigate={href => router.push(href)} swatches />
            <ProductFamilyNav active={activeSpoolSize} choices={spoolSizes} className="spool-sizes"
              label="Choose a wooden spool size" heading="Size" attribute={selectedFinish} optionsKey="finishes"
              navigate={href => router.push(href)} />

            {/* 属性下拉框 */}
            {attributeOptions.map((attr, attrIndex) => (
              <div key={attr.name} style={{ marginBottom: 24 }}>
                <label htmlFor={`product-option-${attrIndex}`} style={{ display: 'block', fontSize: 9, letterSpacing: '.3em', textTransform: 'uppercase', color: 'var(--taupe)', marginBottom: 10 }}>
                  <T>{attr.name}</T>
                </label>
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
              </div>
            ))}

            <section className="selection-summary" aria-label={t('Selected product option')} aria-live="polite" aria-atomic="true">
              <p className="selection-summary-title"><T>Your selection</T></p>
              {hasSelected && selectionComplete ? <>
                <dl>
                  {optionRows.map(row => <div key={row.label}><dt><T>{row.label}</T></dt><dd>{row.value}</dd></div>)}
                  {activeColour && selectedSku.length_m && !optionRows.some(row => row.label === 'Length') &&
                    <div><dt><T>Length</T></dt><dd>{t('{length}m per spool',{ length:selectedSku.length_m })}</dd></div>}
                  <div><dt><T>Quantity</T></dt><dd>{orderQty}</dd></div>
                  <div><dt><T>Items total</T></dt><dd>{fmt(price * orderQty)}</dd></div>
                </dl>
                <p className="selection-summary-note"><T>{ribbonProduct ? 'Check the listed length for your selected option; width and length are different measurements.' : 'Check the dimensions and what is included in the product description.'}</T></p>
              </> : <p className="selection-summary-note"><T>Choose each option above to confirm your selection.</T></p>}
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

            {/* Qty + Add to Basket */}
            <div className="product-buy-controls" style={{ display: 'flex', height: 50 }}>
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
                <T>{added ? '✓  Added to Basket' : !hasSelected || !selectionComplete ? 'Please Select Options' : !inStock ? 'Sold Out' : !availableQty ? 'All Available Stock in Basket' : 'Add to Basket'}</T>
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
              <T>{buyingNow ? 'Redirecting…' : !hasSelected || !selectionComplete ? 'Please Select Options' : 'Buy Now'}</T>
            </button>

            <section className="purchase-delivery" aria-labelledby="purchase-delivery-title">
              <h2 id="purchase-delivery-title"><T>Delivery before you order</T></h2>
              <p><T>Ships from our workshop in China. Usually dispatched within 2 business days after payment.</T></p>
              <p><T>Estimated transit: 5–14 days after dispatch. Delivery times are estimates.</T></p>
              <p>{shippingSettings && lang !== "en" ? translatedDelivery(t,shippingSettings,fmt) : shippingSettings ? t('Shipping is {description}.', { description: shippingDescription(shippingSettings, fmt) }) : shippingError ? <T>Delivery charges are currently unavailable.</T> : <T>Loading delivery charges…</T>}</p>
              {shippingError && <button type="button" onClick={retryShipping}><T>Retry delivery charges</T></button>}
              <p>{t('Standard products, including fixed ribbon options: request a return within {days} days of delivery. Faulty-item rights are unaffected.',{ days:STANDARD_RETURN_DAYS })}</p>
              <Link href="/shipping-returns"><T>Delivery, customs &amp; returns details</T></Link>
            </section>

            {/* Trust badges */}
            <div style={{ display: 'flex', justifyContent: 'center', gap: 28, marginTop: 24, flexWrap: 'wrap' }}>
              {['🔒 Secure Checkout', '📦 Tracked Delivery'].map(t => (
                <span key={t} style={{ fontSize: 10, color: 'var(--taupe)', letterSpacing: '0.06em' }}><T>{t}</T></span>
              ))}
            </div>
          </div>
        </div>

        {/* ═══ ZONE 2: PRODUCT DETAIL ═══ */}
        <div style={{ borderTop: '1px solid var(--sand)', padding: '80px 60px 100px' }} className="zone2-pad">
          <div style={{ maxWidth: 860, margin: '0 auto' }}>
            <div className="product-detail-tabs" style={{ display: 'flex', justifyContent: 'center', borderBottom: '1px solid var(--sand)', marginBottom: 56 }}>
              {detailTabs.map(([id, label]) => (
                <button key={id} onClick={() => setTab(id)} aria-pressed={tab === id} style={{
                  background: 'none', border: 'none', padding: '18px 0', margin: '0 24px',
                  fontFamily: 'var(--font-body)', fontSize: 9, letterSpacing: '.28em', textTransform: 'uppercase',
                  color: tab === id ? 'var(--ink)' : 'var(--taupe)', cursor: 'pointer',
                  borderBottom: tab === id ? '1px solid var(--gold)' : '1px solid transparent',
                  marginBottom: -1, transition: 'color .2s',
                }}><T>{label}</T></button>
              ))}
            </div>

            {tab === 'description' && (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 60, alignItems: 'start' }} className="desc-grid">
                <div style={{ fontSize: 15, fontWeight: 400, lineHeight: 2.2, color: 'var(--taupe)' }}>
                  {colourNote && <p style={{ marginBottom: 16 }}>{colourNote}</p>}
                  {safe(product.description) ? (
                    <ProductDescription id={product.id}><div dangerouslySetInnerHTML={{ __html: product.descriptionHtml || '' }} /></ProductDescription>
                  ) : (
                    <p><span style={{ color: 'var(--gold)' }}>✦</span>{' '}<T>A beautiful silk ribbon, handcrafted with care.</T></p>
                  )}
                </div>
                <div>
                  {specificationRows.map((spec, i) => (
                    <div key={i} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', padding: '13px 0', borderBottom: '1px solid var(--sand)', fontSize: 12 }}>
                      <span style={{ fontSize: 9, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--taupe)' }}>{spec.key}</span>
                      <span style={{ color: 'var(--ink)', textAlign: 'right', maxWidth: 200, lineHeight: 1.6 }}>{spec.value}</span>
                    </div>
                  ))}
                  {specificationRows.length === 0 && (
                    <p style={{ fontSize: 12, color: 'var(--warm)', fontStyle: 'italic' }}><T>No specifications listed.</T></p>
                  )}
                </div>
              </div>
            )}

            {tab === 'care' && (
              <div style={{ maxWidth: 560, margin: '0 auto' }}>
                {careHtml ? (
                  <div style={{ fontSize: 15, fontWeight: 400, color: 'var(--taupe)', lineHeight: 2.2 }} dangerouslySetInnerHTML={{ __html: careHtml }} />
                ) : careText ? (
                  <p style={{ fontSize: 15, fontWeight: 400, color: 'var(--taupe)', lineHeight: 2.2, whiteSpace: 'pre-line' }}>{careText}</p>
                ) : ribbonProduct ? (
                  SILK_CARE_SECTIONS.map(({ title, items }) => (
                    <div key={title}>
                      <p style={{ fontSize: 9, letterSpacing: '.28em', textTransform: 'uppercase', color: 'var(--ink)', marginBottom: 16, marginTop: 36, paddingBottom: 12, borderBottom: '1px solid var(--sand)' }} className="first-section-title"><T>{title}</T></p>
                      {items.map((item, i) => <p key={i} style={{ fontSize: 15, fontWeight: 400, color: 'var(--taupe)', lineHeight: 2.2, marginBottom: 8 }}>· <T>{item}</T></p>)}
                    </div>
                  ))
                ) : null}
              </div>
            )}

            {tab === 'shipping' && (
              <div style={{ maxWidth: 560, margin: '0 auto' }}>
                {shippingError && <div role="alert" style={{ marginTop: 24 }}>
                  <p style={{ fontSize: 14, lineHeight: 1.8 }}><T>We could not load delivery charges. Please try again.</T></p>
                  <button type="button" onClick={retryShipping} style={{ minHeight: 44, padding: '10px 16px', marginTop: 8, cursor: 'pointer' }}><T>Retry delivery charges</T></button>
                </div>}
                {[
                  { title: 'Delivery', items: [shippingSettings ? (lang !== 'en' ? translatedDelivery(t, shippingSettings, fmt) : `Shipping is ${shippingDescription(shippingSettings, fmt)}.`) : shippingError ? 'Delivery charges are currently unavailable.' : 'Loading delivery charges…', 'Shipped by air, typically arriving within 5–14 days of dispatch'] },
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
            <Link href="/care-guide"><T>Caring for silk ribbon</T></Link>
          </>}
          {collectionSlug === 'fine-silk-ribbons' && <Link href="/collections/studio-tools"><T>Studio tools for embroidery</T></Link>}
          <Link href={`/collections/${collectionSlug}`}><T>Browse</T> <T>{collectionName}</T></Link>
          <Link href="/shipping-returns"><T>Delivery &amp; returns</T></Link>
        </nav>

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

      <style dangerouslySetInnerHTML={{ __html: `
        .spool-sizes { margin-bottom: 24px; }
        .spool-sizes p { font-size: 11px; letter-spacing: .1em; margin-bottom: 10px; }
        .spool-sizes ul { display: flex; flex-wrap: wrap; gap: 6px; list-style: none; margin: 0; padding: 0; }
        .spool-sizes li > * { display: inline-flex; align-items: center; min-height: 44px; padding: 0 10px; border: 1px solid var(--warm); color: var(--ink); font-size: 12px; }
        .spool-sizes a:hover, .spool-sizes [aria-current] { border-color: var(--ink); }
        .product-colours { margin-bottom: 24px; }
        .product-colours p { font-size: 11px; letter-spacing: .1em; margin-bottom: 10px; }
        .product-colours ul { display: flex; flex-wrap: wrap; gap: 6px; list-style: none; margin: 0; padding: 0; }
        .product-colours li > * { display: grid; place-items: center; width: 46px; height: 46px; border: 1px solid var(--sand); background: var(--cream); color: var(--ink); }
        .product-colours img { width: 42px; height: 42px; object-fit: cover; }
        .product-colours a:hover, .product-colours .current-colour { border-color: var(--ink); }
        .product-colours a:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }
        .selection-summary { padding: 20px; margin: 0 0 24px; border: 1px solid var(--sand); background: rgba(255,255,255,.35); overflow-wrap: anywhere; }
        .selection-summary-title { font-size: 11px; font-weight: 500; letter-spacing: .14em; text-transform: uppercase; margin-bottom: 14px; color: var(--ink); }
        .selection-summary dl { margin: 0; }
        .selection-summary dl > div { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.5fr); gap: 16px; margin-top: 8px; font-size: 14px; line-height: 1.6; }
        .selection-summary dt { color: var(--deep); }
        .selection-summary dd { margin: 0; text-align: right; color: var(--ink); font-weight: 400; }
        .selection-summary-note { font-size: 12px; font-weight: 400; line-height: 1.8; color: var(--deep); margin-top: 14px; }
        .buying-help-links { display: flex; flex-wrap: wrap; gap: 0 20px; margin-top: 8px; }
        .buying-help-links a, .purchase-delivery a { display: inline-flex; align-items: center; min-height: 44px; font-size: 12px; line-height: 1.6; color: var(--deep); text-decoration: underline; text-underline-offset: 3px; }
        .purchase-delivery { margin-top: 24px; padding-top: 20px; border-top: 1px solid var(--sand); overflow-wrap: anywhere; }
        .purchase-delivery h2 { font-family: var(--font-body); font-size: 12px; font-weight: 500; letter-spacing: .08em; margin-bottom: 12px; }
        .purchase-delivery p { font-size: 13px; font-weight: 400; line-height: 1.8; color: var(--deep); margin-top: 8px; }
        .purchase-delivery button { min-height: 44px; padding: 8px 12px; margin-top: 8px; cursor: pointer; }
        .zone1 select { border: 1px solid var(--warm); }
        .zone1 select:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }
        .qty-step { background: none; cursor: pointer; transition: background .2s, opacity .2s; }
        .qty-step:active:not(:disabled) { background: var(--sand); }
        .qty-step:disabled { opacity: .4; cursor: not-allowed; }
        .product-add, .product-buy { transition: background .28s, filter .2s, transform .1s; }
        .product-add:focus-visible, .product-buy:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }
        .product-add:active:not(:disabled), .product-buy:active:not(:disabled) { transform: translateY(1px); }
        .product-thumbnail { opacity: .38; transition: opacity .3s, box-shadow .3s; }
        .product-thumbnail[aria-pressed="true"] { opacity: 1; }
        .product-thumbnail[aria-pressed="true"]::after { content: ""; position: absolute; inset: 0; box-shadow: inset 0 0 0 2px var(--gold); pointer-events: none; }
        .product-thumbnail:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; opacity: 1; }
        @media (hover: hover) {
          .zone1 select:hover { border-color: var(--ink); }
          .qty-step:hover:not(:disabled) { background: var(--sand); }
          .product-add:hover:not(:disabled), .product-buy:hover:not(:disabled) { filter: brightness(.92); }
          .product-thumbnail:hover { opacity: 1; filter: brightness(.96); }
        }
        .main-wrap:hover .main-img-hover { transform: scale(1.04); }
        .product-guide-links { max-width: 980px; margin: 0 auto; padding: 32px var(--page-padding); display: flex; flex-wrap: wrap; gap: 8px 28px; }
        .product-guide-links a { display: inline-flex; align-items: center; min-height: 44px; color: var(--deep); font-size: 14px; line-height: 1.6; text-decoration: underline; text-underline-offset: 4px; overflow-wrap: anywhere; }
        @media(max-width: 960px) {
          .zone1 { grid-template-columns: 1fr !important; gap: 40px !important; padding: 32px 24px !important; }
          .desc-grid { grid-template-columns: 1fr !important; }
          .story-grid { grid-template-columns: 1fr !important; gap: 48px !important; padding: 60px 24px !important; }
          .bc-pad { padding-left: 24px !important; padding-right: 24px !important; }
          .zone2-pad { padding-left: 24px !important; padding-right: 24px !important; }
          .related-pad { padding-left: 24px !important; padding-right: 24px !important; }
          .related-grid { grid-template-columns: repeat(auto-fit, minmax(140px, 220px)) !important; gap: 20px !important; }
        }
        .first-section-title { margin-top: 0 !important; }
        .zone1 > * { min-width: 0; }
        .product-title { overflow-wrap: anywhere; }
        .product-thumbnails { position: relative; overscroll-behavior-x: contain; }
        @media (hover: none) { .main-wrap:hover .main-img-hover { transform: none; } }
        @media (prefers-reduced-motion: reduce) {
          .main-wrap .main-img-hover { transition: none !important; }
          .main-wrap:hover .main-img-hover { transform: none; }
          .product-thumbnail, .qty-step, .product-add, .product-buy { transition: none; }
        }
        @media (max-width: 600px) {
          .zone1 { padding: 24px 20px 40px !important; gap: 28px !important; }
          .product-title { font-size: 28px !important; line-height: 1.2 !important; margin-bottom: 20px !important; }
          .zone1 select { min-height: 48px; }
          .product-buy-controls { flex-wrap: wrap; height: auto !important; gap: 12px; }
          .product-buy-controls > div { height: 48px; border-right: 1px solid var(--warm) !important; }
          .product-buy-controls > button { flex-basis: 100% !important; min-height: 50px; font-size: 11px !important; letter-spacing: .18em !important; }
          .product-detail-tabs { gap: 0; margin-bottom: 32px !important; }
          .product-detail-tabs button { flex: 1; margin-left: 0 !important; margin-right: 0 !important; min-height: 48px; letter-spacing: .12em !important; }
          .zone2-pad, .related-pad { padding: 48px 20px !important; }
          .desc-grid { gap: 28px !important; overflow-wrap: anywhere; }
          .related-grid { grid-template-columns: repeat(2, minmax(0,1fr)) !important; gap: 24px 12px !important; }
        }
      ` }} />
    </>
  )
}
