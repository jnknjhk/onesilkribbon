import { supabaseAdmin } from '@osr/core/lib/supabase'
import { getAuthUser as getUser } from '@osr/core/lib/get-auth-user'
import { errorResponse } from '@osr/core/lib/api-error'
import { checkoutAdminAreaError, isCheckoutCountry } from '@/lib/checkout-countries'

const adminAreaText = body => {
  const raw = body?.admin_area1 ?? body?.adminArea1
  return typeof raw === 'string' ? raw.trim() : ''
}

const addressPayload = body => ({
  label: body?.label ?? null,
  first_name: body?.first_name ?? null,
  last_name: body?.last_name ?? null,
  line1: body?.line1 ?? null,
  line2: body?.line2 ?? null,
  city: body?.city ?? null,
  postcode: body?.postcode ?? null,
  country: body?.country ?? null,
  admin_area1: adminAreaText(body) || null,
  phone: body?.phone ?? null,
})

const invalidAdminArea = body => {
  const raw = body?.admin_area1 ?? body?.adminArea1
  if (raw != null && typeof raw !== 'string') return true
  const value = adminAreaText(body)
  if (value.length > 50 || /[\x00-\x1f\x7f]/.test(value)) return true
  const country = typeof body?.country === 'string' && body.country.trim()
    ? body.country.trim().toUpperCase()
    : 'GB'
  return isCheckoutCountry(country) ? Boolean(checkoutAdminAreaError(country, value)) : false
}

const missingAddress = error => /address_not_found|invalid_address/.test(error?.message || '')
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const PRIVATE_HEADERS = { 'Cache-Control': 'private, no-store', Vary: 'Authorization, Cookie' }
const reply = (data, init = {}) => Response.json(data, {
  ...init,
  headers: { ...PRIVATE_HEADERS, ...(init.headers || {}) },
})
const privateError = (err, options) => {
  const response = errorResponse(err, options)
  response.headers?.set?.('Cache-Control', PRIVATE_HEADERS['Cache-Control'])
  response.headers?.set?.('Vary', PRIVATE_HEADERS.Vary)
  return response
}
const invalidAddressId = body =>
  body?.id != null && (typeof body.id !== 'string' || !UUID_RE.test(body.id))

// GET /api/user/addresses — 获取所有地址
export async function GET(request) {
  const user = await getUser(request)
  if (!user) return reply({ error: 'Unauthorized' }, { status: 401 })

  const { data: addresses, error } = await supabaseAdmin
    .from('user_addresses')
    .select('*')
    .eq('user_id', user.id)
    .order('is_default', { ascending: false })
    .order('created_at', { ascending: false })

  if (error) return privateError(error, { tag: 'user-addresses-get' })
  return reply({ addresses })
}

const parseJsonObject = async request => {
  try {
    const body = await request.json()
    return body && typeof body === 'object' && !Array.isArray(body) ? body : null
  } catch {
    return null
  }
}

// POST /api/user/addresses — 新增地址（默认地址切换与插入同一事务）
export async function POST(request) {
  const user = await getUser(request)
  if (!user) return reply({ error: 'Unauthorized' }, { status: 401 })

  try {
    const body = await parseJsonObject(request)
    if (!body) return reply({ error: 'Invalid request body' }, { status: 400 })
    if (invalidAdminArea(body)) return reply({ error: 'Please check the address details.' }, { status: 400 })
    const { data: address, error } = await supabaseAdmin.rpc('save_user_address', {
      p_user_id: user.id,
      p_id: null,
      p_address: addressPayload(body),
      p_default: Boolean(body?.is_default),
      p_dedupe: false,
    })
    if (error) throw error
    if (!address) throw new Error('Address was not saved')
    return reply({ address }, { status: 201 })
  } catch (error) {
    if (missingAddress(error)) return reply({ error: 'Please check the address details.' }, { status: 400 })
    return privateError(error, { tag: 'user-addresses-create' })
  }
}

// PATCH /api/user/addresses — 更新地址
export async function PATCH(request) {
  const user = await getUser(request)
  if (!user) return reply({ error: 'Unauthorized' }, { status: 401 })

  try {
    const body = await parseJsonObject(request)
    if (!body) return reply({ error: 'Invalid request body' }, { status: 400 })
    if (!body.id) return reply({ error: 'Missing id' }, { status: 400 })
    if (invalidAddressId(body)) return reply({ error: 'Invalid address id' }, { status: 400 })
    if (invalidAdminArea(body)) return reply({ error: 'Please check the address details.' }, { status: 400 })
    const { data: address, error } = await supabaseAdmin.rpc('save_user_address', {
      p_user_id: user.id,
      p_id: body.id,
      p_address: addressPayload(body),
      p_default: Boolean(body.is_default),
      p_dedupe: false,
    })
    if (error) throw error
    if (!address) throw new Error('Address was not saved')
    return reply({ address })
  } catch (error) {
    if (missingAddress(error)) {
      const notFound = /address_not_found/.test(error?.message || '')
      return reply({ error: notFound ? 'Forbidden' : 'Please check the address details.' }, { status: notFound ? 403 : 400 })
    }
    return privateError(error, { tag: 'user-addresses-update' })
  }
}

// DELETE /api/user/addresses — 删除地址
export async function DELETE(request) {
  const user = await getUser(request)
  if (!user) return reply({ error: 'Unauthorized' }, { status: 401 })

  try {
    const body = await parseJsonObject(request)
    if (!body) return reply({ error: 'Invalid request body' }, { status: 400 })
    if (!body.id) return reply({ error: 'Missing id' }, { status: 400 })
    if (invalidAddressId(body)) return reply({ error: 'Invalid address id' }, { status: 400 })
    const { data: deleted, error } = await supabaseAdmin.rpc('delete_user_address', {
      p_user_id: user.id, p_id: body.id,
    })
    if (error) throw error
    if (!deleted) return reply({ error: 'Forbidden' }, { status: 403 })
    return reply({ ok: true })
  } catch (error) {
    if (missingAddress(error)) return reply({ error: 'Please check the address details.' }, { status: 400 })
    return privateError(error, { tag: 'user-addresses-delete' })
  }
}
