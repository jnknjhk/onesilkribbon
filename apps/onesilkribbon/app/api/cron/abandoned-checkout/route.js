import crypto from 'node:crypto'
import { processAbandonedCheckouts } from '@/lib/abandoned-checkout'

function expectedCronToken() {
  if (process.env.CRON_SECRET) return process.env.CRON_SECRET.trim()
  const key = process.env.SUPABASE_SERVICE_KEY || ''
  if (!key) return ''
  return crypto.createHmac('sha256', key).update('osr-cron:abandoned-checkout').digest('hex')
}

function authorizedCronRequest(req) {
  const expected = expectedCronToken()
  if (!expected) return false
  const header = req.headers.get('authorization') || ''
  const match = header.match(/^Bearer\s+(.+)$/i)
  if (!match) return false
  const provided = Buffer.from(match[1].trim())
  const target = Buffer.from(expected)
  return provided.length === target.length && crypto.timingSafeEqual(provided, target)
}

async function runCron(req) {
  if (!authorizedCronRequest(req)) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 })
  }
  try {
    const result = await processAbandonedCheckouts({ limit: 25 })
    return Response.json({ ok: true, ...result })
  } catch (err) {
    console.error('[cron/abandoned-checkout]', err?.message || err)
    return Response.json({ error: 'Failed to process abandoned checkouts' }, { status: 500 })
  }
}

export async function POST(req) {
  return runCron(req)
}

export async function GET(req) {
  return runCron(req)
}
