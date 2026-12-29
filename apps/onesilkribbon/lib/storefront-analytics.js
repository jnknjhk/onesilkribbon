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
