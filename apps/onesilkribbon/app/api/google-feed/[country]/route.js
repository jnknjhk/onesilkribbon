import { gzipSync, gunzipSync } from 'node:zlib'
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { clientIpKey as sharedClientIpKey } from '@/lib/client-ip'
import { readFineSilkFamily } from '@/lib/fine-silk-ribbons'
import { readWoodSpoolFamily } from '@/lib/wooden-spools'
import { readVintageCrinkleFamily } from '@/lib/vintage-crinkle-ribbons'
import { currencies, convertGbpAmountString } from '@/lib/markets'
import { markets } from '@/lib/market-server'
import { dictionary } from '@/lib/translations-server'
import { feedLanguageForCountry, localizeFeedColour, localizeFeedDescription, localizeFeedProductType, localizeFeedSize, localizeProductName } from '@/lib/feed-localization'
import { FEED_BRAND, buildFeedXml, emptyFeedResponse, readFeedActiveProducts, readFeedActiveSkus } from '@/lib/google-feed'

// Multi-country Google Merchant Center XML feed:
//   /api/google-feed/us -> USD prices + ?sku=...&market=US landing URLs
//   /api/google-feed/ca -> CAD prices + ?sku=...&market=CA landing URLs
//   /api/google-feed/au -> AUD prices + ?sku=...&market=AU landing URLs
//   /api/google-feed/ie -> EUR prices + ?sku=...&market=IE landing URLs
//   /api/google-feed/gb -> GBP prices + standard ?sku=... landing URLs
// Live FX rates are read via markets(), so this route is dynamic, backed by a
// compact gzipped server-side TTL cache + in-flight request coalescing (since
// the 4MB+ XML exceeds Next.js Data Cache's 2MB item limit and Caddy has no
// upstream CDN cache) plus a lightweight per-IP rate limit.
export const dynamic = 'force-dynamic'

const FEED_CACHE_TTL_MS = 5 * 60 * 1000
const FEED_CACHE_MAX = 16
const FEED_RATE_WINDOW_MS = 60 * 1000
const FEED_RATE_MAX_PER_IP = 30
const feedCache = new Map()
const feedInFlight = new Map()
const feedRateBuckets = new Map()

function allowFeedRequest(request) {
  if (!request || typeof request?.headers?.get !== 'function') return true
  const ip = typeof sharedClientIpKey === 'function' ? sharedClientIpKey(request) : 'unknown'
  const now = Date.now()
  const recent = (feedRateBuckets.get(ip) || []).filter(ts => now - ts < FEED_RATE_WINDOW_MS)
  if (recent.length >= FEED_RATE_MAX_PER_IP) return false
  recent.push(now)
  feedRateBuckets.set(ip, recent)
  if (feedRateBuckets.size > 500) {
    for (const [key, list] of feedRateBuckets) {
      if (!list.some(ts => now - ts < FEED_RATE_WINDOW_MS)) feedRateBuckets.delete(key)
    }
  }
  return true
}

function readCachedFeed(cacheKey) {
  const entry = feedCache.get(cacheKey)
  if (!entry) return null
  if (entry.expiresAt <= Date.now()) {
    feedCache.delete(cacheKey)
    return null
  }
  return typeof gunzipSync === 'function' && Buffer.isBuffer(entry.gz)
    ? gunzipSync(entry.gz).toString('utf8')
    : entry.xml
}

function writeCachedFeed(cacheKey, xml) {
  const entry = typeof gzipSync === 'function'
    ? { gz: gzipSync(Buffer.from(xml, 'utf8')), expiresAt: Date.now() + FEED_CACHE_TTL_MS }
    : { xml, expiresAt: Date.now() + FEED_CACHE_TTL_MS }
  feedCache.set(cacheKey, entry)
  if (feedCache.size > FEED_CACHE_MAX) {
    const now = Date.now()
    for (const [key, item] of feedCache) {
      if (item.expiresAt <= now || feedCache.size > FEED_CACHE_MAX) feedCache.delete(key)
    }
  }
}

function normalizeCountryParam(raw) {
  const cleaned = String(raw || '').trim().replace(/\.xml$/i, '').toUpperCase()
  return Object.hasOwn(currencies, cleaned) ? cleaned : null
}

async function generateCountryFeedXml({ country, currency, rate, lang }) {
  const market = { country, currency, rate }
  const [products, family, spoolFamily, vintageFamily, translationDict] = await Promise.all([
    readFeedActiveProducts(supabaseAdmin),
    readFineSilkFamily(supabaseAdmin),
    readWoodSpoolFamily(supabaseAdmin),
    readVintageCrinkleFamily(supabaseAdmin),
    lang !== 'en' ? dictionary(lang) : Promise.resolve(null),
  ])

  const productIds = (products || []).map(p => p.id)
  const skus = productIds.length > 0 ? await readFeedActiveSkus(supabaseAdmin, productIds) : []
  return buildFeedXml({
    products,
    skus,
    family,
    spoolFamily,
    vintageFamily,
    market,
    formatPrice: priceGbp => `${convertGbpAmountString(priceGbp, market.currency, market.rate)} ${market.currency}`,
    lang,
    entries: translationDict?.entries || null,
    localizers: {
      feedLanguageForCountry,
      localizeProductName,
      localizeFeedColour,
      localizeFeedSize,
      localizeFeedDescription,
      localizeFeedProductType,
    },
    channelTitle: `${FEED_BRAND} Product Feed (${country} / ${currency})`,
    channelDescription: `Google Shopping product feed for ${FEED_BRAND} (${country} in ${currency})`,
  })
}

export async function GET(request, context) {
  try {
    if (!allowFeedRequest(request)) {
      return new Response('Too many feed requests', {
        status: 429,
        headers: { 'Retry-After': '60', 'Cache-Control': 'no-store' },
      })
    }

    const params = await context?.params
    const country = normalizeCountryParam(params?.country)
    if (!country) return emptyFeedResponse(404, 'Unsupported feed country')

    const requestedLang = request?.nextUrl?.searchParams?.get('lang')
      || (request?.url ? new URL(request.url).searchParams.get('lang') : '')
    const lang = feedLanguageForCountry(country, requestedLang)

    const marketSnapshot = await markets()
    const rules = marketSnapshot?.model?.rules || {}
    if (rules[country]?.mode === 'closed') {
      return emptyFeedResponse(404, `Destination ${country} is currently closed`)
    }

    const currency = currencies[country]
    const rate = country === 'GB' ? 1 : Number(marketSnapshot?.rates?.[currency])
    if (country !== 'GB' && !(Number.isFinite(rate) && rate > 0)) {
      return emptyFeedResponse(503, `Exchange rate unavailable for ${currency}`)
    }

    const cacheKey = `${country}:${lang}:${rate}`
    let xml = readCachedFeed(cacheKey)
    let cacheStatus = 'HIT'
    if (!xml) {
      cacheStatus = 'MISS'
      let pending = feedInFlight.get(cacheKey)
      if (!pending) {
        pending = generateCountryFeedXml({ country, currency, rate, lang })
          .then(built => {
            writeCachedFeed(cacheKey, built)
            return built
          })
          .finally(() => {
            feedInFlight.delete(cacheKey)
          })
        feedInFlight.set(cacheKey, pending)
      }
      xml = await pending
    }

    return new Response(xml, {
      status: 200,
      headers: {
        'Content-Type': 'application/xml; charset=utf-8',
        'Cache-Control': 'public, max-age=60, s-maxage=300, stale-while-revalidate=600',
        'X-Feed-Cache': cacheStatus,
      },
    })
  } catch (err) {
    console.error('[google-feed-country]', err)
    return emptyFeedResponse(500, 'Temporarily unavailable')
  }
}
