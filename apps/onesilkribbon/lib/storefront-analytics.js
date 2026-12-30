import { hasConsented } from '@/lib/consent'
import { gbpToPence } from '@/lib/pricing'
import { merchantVariantAttributes } from '@/lib/product-variants'

export const GA_ID = 'G-D48ERTWL0R'
export const PINTEREST_TAG_ID = '2613048201876'
const pending = []
const pendingPinterest = []

export function isPrivateAnalyticsPath(pathname) {
  return ['/admin', '/admin-login', '/account', '/auth', '/login', '/checkout', '/order-confirmed', '/track-order', '/unsubscribe', '/api']
    .some(path => pathname === path || pathname.startsWith(path + '/'))
}

function canTrackProduct() {
  return typeof window !== 'undefined' && hasConsented() &&
    window.location.origin === 'https://onesilkribbon.com' &&
    /^\/collections\/[a-z0-9-]+\/[a-z0-9-]+\/?$/.test(window.location.pathname) &&
    !isPrivateAnalyticsPath(window.location.pathname)
}

export function flushProductEvents() {
  try {
    if (!canTrackProduct()) { pending.length = 0; pendingPinterest.length = 0; return }
    // Never carry an event to a different page or replay it after a private flow.
    const pathname = window.location.pathname
    for (let index = pending.length - 1; index >= 0; index--) {
      if (pending[index].pathname !== pathname) pending.splice(index, 1)
    }
    for (let index = pendingPinterest.length - 1; index >= 0; index--) {
      if (pendingPinterest[index].pathname !== pathname) pendingPinterest.splice(index, 1)
    }
    if (!window[`ga-disable-${GA_ID}`] && typeof window.gtag === 'function') {
      while (pending.length) {
        const event = pending[0]
        window.gtag('event', event.name, event.params)
        pending.shift()
      }
    }
    if (window[`pintrk-disable-${PINTEREST_TAG_ID}`]) {
      pendingPinterest.length = 0
    } else if (typeof window.pintrk === 'function') {
      while (pendingPinterest.length) {
        const event = pendingPinterest[0]
        window.pintrk('track', event.name, event.params)
        pendingPinterest.shift()
      }
    }
  } catch { /* Analytics must never interrupt shopping. */ }
}

// Cut-to-order silk fabric is sold in fractional metres (for example 1.5 m),
// so its events accept decimal quantities while still requiring the value to be
// an exact integer number of pence. Other collections remain whole units only.
function fractionalQuantityPence(pricePence, quantity) {
  const text = String(quantity)
  if (!/^\d+(?:\.\d{1,3})?$/.test(text)) return null
  const [whole, fraction = ''] = text.split('.')
  const denominator = 10n ** BigInt(fraction.length)
  const numerator = BigInt(pricePence) * BigInt(whole + fraction)
  const rounded = (numerator + denominator / 2n) / denominator
  const value = Number(rounded)
  return Number.isSafeInteger(value) ? value : null
}

export function trackProductEvent(name, product, sku, quantity = 1) {
  try {
    if (!['view_item', 'select_item', 'add_to_cart'].includes(name) || !canTrackProduct()) return false
    if (!product?.id || !sku?.id || sku.is_active === false) return false
    const wholeUnits = Number.isSafeInteger(quantity) && quantity >= 1
    const fabricMetres = product?.collection === 'silk-fabric' &&
      typeof quantity === 'number' && Number.isFinite(quantity) && quantity > 0 &&
      /^\d+(?:\.\d{1,3})?$/.test(String(quantity))
    if (!wholeUnits && !fabricMetres) return false
    const price = gbpToPence(sku.price_gbp)
    const value = wholeUnits ? price * quantity : fractionalQuantityPence(price, quantity)
    if (price <= 0 || !Number.isSafeInteger(value) || value <= 0) return false
    const text = value => typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 200) : ''
    const itemId = text(sku.sku_code) || text(sku.id)
    const itemName = text(product.name)
    if (!itemId || !itemName) return false
    const variant = merchantVariantAttributes(product, sku)
    const pathname = window.location.pathname
    // Only public catalog fields enter the event; URLs never include query data.
    const params = {
      send_to: GA_ID, currency: 'GBP', value: value / 100,
      page_location: `https://onesilkribbon.com${pathname}`,
      page_referrer: '', page_title: itemName,
      items: [{
        item_id: itemId, item_name: itemName, item_brand: 'One Silk Ribbon',
        item_category: text(product.collection),
        item_variant: text(Object.values(variant).join(', ')),
        price: price / 100, quantity,
      }],
    }
    if (pending.length >= 20) pending.shift()
    pending.push({ name, pathname, params })
    if (name === 'view_item' || name === 'add_to_cart') {
      const item = params.items[0]
      const pinterestParams = {
        currency: 'GBP',
        value: params.value,
        ...(name === 'add_to_cart' ? { order_quantity: quantity } : {}),
        line_items: [{
          product_id: item.item_id,
          product_name: item.item_name,
          product_category: item.item_category,
          ...(item.item_variant ? { product_variant: item.item_variant } : {}),
          product_price: item.price,
          product_quantity: quantity,
        }],
      }
      if (pendingPinterest.length >= 20) pendingPinterest.shift()
      pendingPinterest.push({
        name: name === 'view_item' ? 'pagevisit' : 'addtocart',
        pathname,
        params: pinterestParams,
      })
    }
    flushProductEvents()
    return true
  } catch { return false }
}

const TRACKED_ORDERS_KEY = 'osr_tracked_orders'

function cleanText(value) {
  return typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 200) : ''
}

function normalizeCartItemsForAnalytics(items, { currency = 'GBP', fxRate = 1 } = {}) {
  if (!Array.isArray(items)) return []
  const zeroDecimal = currency === 'JPY' || currency === 'KRW'
  const convert = currency !== 'GBP' && Number.isFinite(Number(fxRate)) && Number(fxRate) > 0
  const result = []
  for (const item of items) {
    if (!item || typeof item !== 'object') continue
    const itemId = cleanText(item.skuCode || item.skuId || item.productId)
    const itemName = cleanText(item.name)
    const rawPrice = Number(item.price)
    const qty = Number(item.qty)
    if (!itemId || !itemName || !Number.isFinite(rawPrice) || rawPrice <= 0 || !Number.isFinite(qty) || qty <= 0) continue
    const converted = convert ? rawPrice * Number(fxRate) : rawPrice
    const price = zeroDecimal ? Math.round(converted) : Number(converted.toFixed(2))
    result.push({
      item_id: itemId,
      item_name: itemName,
      item_brand: 'One Silk Ribbon',
      ...(cleanText(item.collection) ? { item_category: cleanText(item.collection) } : {}),
      ...(cleanText(item.skuDesc) ? { item_variant: cleanText(item.skuDesc) } : {}),
      price,
      quantity: qty,
    })
  }
  return result
}

export function trackBeginCheckout(items, subtotalGbp) {
  try {
    if (typeof window === 'undefined' || !hasConsented()) return false
    if (window.location.origin !== 'https://onesilkribbon.com') return false
    const pathname = window.location.pathname || '/'
    if (isPrivateAnalyticsPath(pathname)) return false
    const gaItems = normalizeCartItemsForAnalytics(items)
    const pence = gbpToPence(subtotalGbp)
    if (!gaItems.length || !Number.isSafeInteger(pence) || pence <= 0) return false
    if (window[`ga-disable-${GA_ID}`] || typeof window.gtag !== 'function') return false
    window.gtag('event', 'begin_checkout', {
      send_to: GA_ID,
      currency: 'GBP',
      value: pence / 100,
      page_location: `https://onesilkribbon.com${pathname}`,
      page_referrer: '',
      items: gaItems,
    })
    return true
  } catch { return false }
}

function hasTrackedOrder(orderNumber) {
  try {
    if (typeof localStorage === 'undefined') return false
    const raw = JSON.parse(localStorage.getItem(TRACKED_ORDERS_KEY) || '[]')
    return Array.isArray(raw) && raw.includes(orderNumber)
  } catch { return false }
}

function markTrackedOrder(orderNumber) {
  try {
    if (typeof localStorage === 'undefined') return
    const raw = JSON.parse(localStorage.getItem(TRACKED_ORDERS_KEY) || '[]')
    const list = Array.isArray(raw) ? raw.filter(item => typeof item === 'string' && item !== orderNumber) : []
    list.push(orderNumber)
    localStorage.setItem(TRACKED_ORDERS_KEY, JSON.stringify(list.slice(-20)))
  } catch {}
}

function ensureGaForConversion() {
  window[`ga-disable-${GA_ID}`] = false
  if (typeof window.gtag === 'function') return true
  if (typeof document === 'undefined' || !document.head) return false
  window.dataLayer = window.dataLayer || []
  window.gtag = function () { window.dataLayer.push(arguments) }
  window.gtag('js', new Date())
  window.gtag('config', GA_ID, {
    send_page_view: false,
    page_location: 'https://onesilkribbon.com/order-confirmed',
    page_referrer: '',
  })
  if (!document.querySelector(`script[src*="googletagmanager.com/gtag/js?id=${GA_ID}"]`)) {
    const script = document.createElement('script')
    script.async = true
    script.src = `https://www.googletagmanager.com/gtag/js?id=${GA_ID}`
    document.head.appendChild(script)
  }
  return true
}

function ensurePinterestForConversion() {
  window[`pintrk-disable-${PINTEREST_TAG_ID}`] = false
  if (typeof window.pintrk === 'function') return true
  if (typeof document === 'undefined' || !document.head) return false
  const pintrk = function () { pintrk.queue.push(Array.prototype.slice.call(arguments)) }
  pintrk.queue = []
  pintrk.version = '3.0'
  window.pintrk = pintrk
  if (!document.querySelector('script[src*="s.pinimg.com/ct/core.js"]')) {
    const script = document.createElement('script')
    script.async = true
    script.src = 'https://s.pinimg.com/ct/core.js'
    document.head.appendChild(script)
  }
  window.pintrk('load', PINTEREST_TAG_ID)
  return true
}

export function trackConfirmedPurchase({ orderNumber, value, currency = 'GBP', fxRate = 1, items = [] } = {}) {
  try {
    if (typeof window === 'undefined' || !hasConsented()) return false
    if (window.location.origin !== 'https://onesilkribbon.com') return false
    if (window.location.pathname !== '/order-confirmed') return false
    const cleanOrder = cleanText(orderNumber)
    const cleanCurrency = typeof currency === 'string' && /^[A-Z]{3}$/.test(currency.trim().toUpperCase())
      ? currency.trim().toUpperCase()
      : 'GBP'
    const numericValue = Number(value)
    if (!cleanOrder || !Number.isFinite(numericValue) || numericValue <= 0) return false
    if (hasTrackedOrder(cleanOrder)) return false

    const zeroDecimal = cleanCurrency === 'JPY' || cleanCurrency === 'KRW'
    const cleanValue = zeroDecimal ? Math.round(numericValue) : Number(numericValue.toFixed(2))
    const gaItems = normalizeCartItemsForAnalytics(items, { currency: cleanCurrency, fxRate })
    const totalQuantity = gaItems.length
      ? Math.max(1, Math.round(gaItems.reduce((sum, item) => sum + (Number.isInteger(item.quantity) ? item.quantity : 1), 0)))
      : 1

    let fired = false
    if (ensureGaForConversion()) {
      window.gtag('event', 'purchase', {
        send_to: GA_ID,
        transaction_id: cleanOrder,
        currency: cleanCurrency,
        value: cleanValue,
        page_location: 'https://onesilkribbon.com/order-confirmed',
        page_referrer: '',
        ...(gaItems.length ? { items: gaItems } : {}),
      })
      fired = true
    }
    if (ensurePinterestForConversion()) {
      window.pintrk('track', 'checkout', {
        order_id: cleanOrder,
        currency: cleanCurrency,
        value: cleanValue,
        order_quantity: totalQuantity,
        ...(gaItems.length ? {
          line_items: gaItems.map(item => ({
            product_id: item.item_id,
            product_name: item.item_name,
            ...(item.item_category ? { product_category: item.item_category } : {}),
            ...(item.item_variant ? { product_variant: item.item_variant } : {}),
            product_price: item.price,
            product_quantity: item.quantity,
          })),
        } : {}),
      })
      fired = true
    }
    if (fired) markTrackedOrder(cleanOrder)
    return fired
  } catch { return false }
}
