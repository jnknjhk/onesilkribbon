import { supabaseAdmin } from '@osr/core/lib/supabase'
import { getAuthUser as getUser } from '@osr/core/lib/get-auth-user'
import { errorResponse } from '@osr/core/lib/api-error'

const addressPayload = body => ({
  label: body?.label ?? null,
  first_name: body?.first_name ?? null,
  last_name: body?.last_name ?? null,
  line1: body?.line1 ?? null,
  line2: body?.line2 ?? null,
  city: body?.city ?? null,
  postcode: body?.postcode ?? null,
  country: body?.country ?? null,
  phone: body?.phone ?? null,
})

const missingAddress = error => /address_not_found|invalid_address/.test(error?.message || '')

// GET /api/user/addresses — 获取所有地址
export async function GET(request) {
  const user = await getUser(request)
  if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: addresses, error } = await supabaseAdmin
    .from('user_addresses')
    .select('*')
    .eq('user_id', user.id)
    .order('is_default', { ascending: false })
    .order('created_at', { ascending: false })

  if (error) return errorResponse(error, { tag: 'user-addresses-get' })
  return Response.json({ addresses })
}

// POST /api/user/addresses — 新增地址（默认地址切换与插入同一事务）
export async function POST(request) {
  const user = await getUser(request)
  if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const body = await request.json()
    const { data: address, error } = await supabaseAdmin.rpc('save_user_address', {
      p_user_id: user.id,
      p_id: null,
      p_address: addressPayload(body),
      p_default: Boolean(body?.is_default),
      p_dedupe: false,
    })
    if (error) throw error
    if (!address) throw new Error('Address was not saved')
    return Response.json({ address }, { status: 201 })
  } catch (error) {
    if (missingAddress(error)) return Response.json({ error: 'Please check the address details.' }, { status: 400 })
    return errorResponse(error, { tag: 'user-addresses-create' })
  }
}

// PATCH /api/user/addresses — 更新地址
export async function PATCH(request) {
  const user = await getUser(request)
  if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const body = await request.json()
    if (!body?.id) return Response.json({ error: 'Missing id' }, { status: 400 })
    const { data: address, error } = await supabaseAdmin.rpc('save_user_address', {
      p_user_id: user.id,
      p_id: body.id,
      p_address: addressPayload(body),
      p_default: Boolean(body.is_default),
      p_dedupe: false,
    })
    if (error) throw error
    if (!address) throw new Error('Address was not saved')
    return Response.json({ address })
  } catch (error) {
    if (missingAddress(error)) {
      return Response.json({ error: 'Forbidden' }, { status: /address_not_found/.test(error?.message || '') ? 403 : 400 })
    }
    return errorResponse(error, { tag: 'user-addresses-update' })
  }
}

// DELETE /api/user/addresses — 删除地址
export async function DELETE(request) {
  const user = await getUser(request)
  if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const body = await request.json()
    if (!body?.id) return Response.json({ error: 'Missing id' }, { status: 400 })
    const { data: deleted, error } = await supabaseAdmin.rpc('delete_user_address', {
      p_user_id: user.id, p_id: body.id,
    })
    if (error) throw error
    if (!deleted) return Response.json({ error: 'Forbidden' }, { status: 403 })
    return Response.json({ ok: true })
  } catch (error) {
    if (missingAddress(error)) return Response.json({ error: 'Please check the address details.' }, { status: 400 })
    return errorResponse(error, { tag: 'user-addresses-delete' })
  }
}
