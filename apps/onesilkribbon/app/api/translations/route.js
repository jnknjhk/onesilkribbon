import { dictionary, publicEntries } from '@/lib/translations-server'
import { targets } from '@/lib/languages'
export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'

export async function GET(req) {
  const lang = req.nextUrl.searchParams.get('lang')
  if (!targets.includes(lang)) return Response.json({}, { status:400 })
  try {
    const { entries } = await dictionary(lang)
    return Response.json(await publicEntries(entries), { headers:{ 'Cache-Control':'public, max-age=60, stale-while-revalidate=300' } })
  } catch { return Response.json({}, { status:503 }) }
}
