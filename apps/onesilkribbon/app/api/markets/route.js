import { markets } from '@/lib/market-server'

export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'

export async function GET(req) {
  try {
    const { model, rates, base, fx } = await markets()
    const hint = req.headers.get('cf-ipcountry') || req.headers.get('x-vercel-ip-country')
    return Response.json({ rules: model.rules, rates, base, checked: fx?.checked, hint: /^[A-Z]{2}$/.test(hint) ? hint : null },
      { headers: { 'Cache-Control': 'private, no-store' } })
  } catch { return Response.json({ error: 'Markets unavailable' }, { status: 503 }) }
}
