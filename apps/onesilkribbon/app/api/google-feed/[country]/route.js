import { supabaseAdmin } from '@osr/core/lib/supabase'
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
// Live FX rates are read via markets(), so this route is dynamic with CDN/edge
// caching headers (60s fresh, 5m stale-while-revalidate).
export const dynamic = 'force-dynamic'

function normalizeCountryParam(raw) {
  const cleaned = String(raw || '').trim().replace(/\.xml$/i, '').toUpperCase()
  return Object.hasOwn(currencies, cleaned) ? cleaned : null
}

export async function GET(request, context) {
  try {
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
    const xml = buildFeedXml({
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
        localizeProductName,
        localizeFeedColour,
        localizeFeedSize,
        localizeFeedDescription,
        localizeFeedProductType,
      },
      channelTitle: `${FEED_BRAND} Product Feed (${country} / ${currency})`,
      channelDescription: `Google Shopping product feed for ${FEED_BRAND} (${country} in ${currency})`,
    })

    return new Response(xml, {
      status: 200,
      headers: {
        'Content-Type': 'application/xml; charset=utf-8',
        'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300',
      },
    })
  } catch (err) {
    console.error('[google-feed-country]', err)
    return emptyFeedResponse(500, 'Temporarily unavailable')
  }
}
