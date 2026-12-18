import { supabaseAdmin } from '@osr/core/lib/supabase'
import { getAuthUser as getUser } from '@osr/core/lib/get-auth-user'
import { errorResponse } from '@osr/core/lib/api-error'
import { ensureUserProfile } from '@/lib/user-records'

const PRIVATE_HEADERS = { 'Cache-Control': 'private, no-store', Vary: 'Authorization, Cookie' }
const privateJson = (data, init = {}) => Response.json(data, {
  ...init,
  headers: { ...PRIVATE_HEADERS, ...(init.headers || {}) },
})
const privateError = (err, options) => {
  const response = errorResponse(err, options)
  response.headers?.set?.('Cache-Control', PRIVATE_HEADERS['Cache-Control'])
  response.headers?.set?.('Vary', PRIVATE_HEADERS.Vary)
  return response
}

// 与 save_user_address 的限制保持一致：trim 后超长或非字符串一律拒绝。
function cleanField(value, max) {
  if (value == null) return null
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed.length <= max ? trimmed : undefined
}

// GET /api/user/profile
export async function GET(request) {
  const user = await getUser(request)
  if (!user) return privateJson({ error: 'Unauthorized' }, { status: 401 })

  // 之前这里直接 .single() 查档案，而档案从来没被创建过——
  // 查不到行会抛 "Cannot coerce the result to a single JSON object"，
  // 客户的"编辑资料"页因此对所有人都是报错的。改成没有就建一条。
  const { data: profile, error } = await supabaseAdmin
    .from('user_profiles')
    .select('*')
    .eq('id', user.id)
    .maybeSingle()

  if (error) return privateError(error, { tag: 'user-profile-get' })
  if (profile) return privateJson({ profile })

  const created = await ensureUserProfile(user)
  if (!created) return privateError(new Error('failed to create profile'), { tag: 'user-profile-create' })
  return privateJson({ profile: created })
}

// PATCH /api/user/profile
export async function PATCH(request) {
  const user = await getUser(request)
  if (!user) return privateJson({ error: 'Unauthorized' }, { status: 401 })

  let body
  try {
    body = await request.json()
  } catch {
    return privateJson({ error: 'Please check your profile details.' }, { status: 400 })
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return privateJson({ error: 'Please check your profile details.' }, { status: 400 })
  }

  // Only write keys that were actually supplied: a partial PATCH must not wipe
  // unspecified fields to null. Explicit null clears a field; invalid types
  // and overlong strings are rejected.
  const updates = {}
  for (const [key, max] of [['first_name', 100], ['last_name', 100], ['phone', 40]]) {
    if (!Object.hasOwn(body, key) || body[key] === undefined) continue
    const value = cleanField(body[key], max)
    if (value === undefined) {
      return privateJson({ error: 'Please check your profile details.' }, { status: 400 })
    }
    updates[key] = value
  }
  if (Object.keys(updates).length === 0) {
    return privateJson({ error: 'Please check your profile details.' }, { status: 400 })
  }

  // upsert 而不是 update：档案可能还不存在（老账号），update 会静默更新 0 行，
  // 客户会以为保存成功了其实什么都没写进去
  const { data: profile, error } = await supabaseAdmin
    .from('user_profiles')
    .upsert({
      id: user.id,
      email: user.email,
      ...updates,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'id' })
    .select()
    .single()

  if (error) return privateError(error, { tag: 'user-profile-update' })

  if (Object.hasOwn(updates, 'first_name') || Object.hasOwn(updates, 'last_name')) {
    const fullName = [profile?.first_name, profile?.last_name].filter(Boolean).join(' ').trim()
    try {
      await supabaseAdmin.auth?.admin?.updateUserById?.(user.id, {
        user_metadata: { ...(user.user_metadata || {}), full_name: fullName },
      })
    } catch {}
  }

  return privateJson({ profile })
}
