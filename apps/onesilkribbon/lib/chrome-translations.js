import { catalog } from './translation-catalog.js'
import { RIBBON_HOUSES, footerShopLinksFor, shopGroupsFor } from './storefront-nav.js'

// Chrome groups: navigation, account, language and delivery defaults rendered by
// the root layout on every page.
export const CHROME_GROUPS = ['导航与账户', '语言与地区']

// Catalog sources outside those groups that are rendered by Navbar, Footer,
// Market, Language or the layout-level cart drawer.
export const CHROME_EXTRA_SOURCES = [
  'Free delivery',
  'Free delivery from {threshold}, otherwise {amount} per order.',
  'Delivery costs {amount} per order.',
  'Your Basket',
  'Empty',
  '{count} item',
  '{count} items',
  'Your basket is empty',
  'Continue Shopping',
  'Add {amount} more for free shipping',
  'Free shipping unlocked',
  'Subtotal',
  'Shipping',
  'Calculated at checkout',
  'Calculating…',
  'Free',
  'Total',
  'Estimate only · Charged in GBP ({amount})',
  'All prices include tax · Charged in {currency}',
  'All prices include tax',
  'UK VAT included',
  'UK VAT included · Charged in {currency}',
  'Local import duties or VAT may apply on delivery',
  'Charged in {currency} · Local import duties or VAT may apply on delivery',
  'Proceed to Checkout',
  'Close basket',
  'Decrease quantity of {name}',
  'Increase quantity of {name}',
  'Remove {name} from basket',
]

export function chromeSourceStrings() {
  const sources = new Set()
  for (const [group, source] of catalog) {
    if (CHROME_GROUPS.includes(group)) sources.add(source)
  }
  for (const fabricAvailable of [false, true]) {
    for (const group of shopGroupsFor(fabricAvailable)) {
      sources.add(group.label)
      sources.add(group.note)
      for (const link of group.links) {
        sources.add(link.label)
        sources.add(link.note)
      }
    }
    for (const link of footerShopLinksFor(fabricAvailable)) sources.add(link.label)
  }
  for (const house of RIBBON_HOUSES) {
    sources.add(house.label)
    sources.add(house.note)
    sources.add(house.blurb)
  }
  for (const source of CHROME_EXTRA_SOURCES) sources.add(source)
  return sources
}

// Keep only the chrome-relevant dictionary sources (including admin overrides
// for those keys) so localized pages do not ship the whole catalog payload.
export function chromeEntries(entries) {
  const sources = chromeSourceStrings()
  return Object.fromEntries(Object.entries(entries || {}).filter(([key]) => sources.has(key)))
}
