import { randomUUID } from 'node:crypto'
import { revalidateTag } from 'next/cache'
import { supabaseAdmin as db } from '@osr/core/lib/supabase'
import { verifyAdmin } from '@/admin/auth'
import { recordAdminAction } from '@/admin/lib/audit'
import { targets } from '@/lib/languages'
import { STOREFRONT_TRANSLATIONS_CACHE_TAG } from '@/lib/cache-tags'
import { translationEditor, languageKey, applyChanges } from '@/lib/translations-server'

export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'
const fail = (error,status) => Response.json({ error }, { status })
const conflict = () => fail('译文已在其他窗口更新，请复制修改内容后刷新页面。',409)

export async function GET(req) {
  if (!await verifyAdmin()) return fail('Unauthorized',401)
  const lang = req.nextUrl.searchParams.get('lang')
  if (!targets.includes(lang)) return fail('请选择目标语言',400)
  try {
    const { rows, revision, overrides } = await translationEditor(lang)
    return Response.json({ rows, revision, overrides }, { headers:{ 'Cache-Control':'private, no-store' } })
  } catch { return fail('读取翻译失败，请重试',503) }
}

export async function POST(req) {
  const admin = await verifyAdmin()
  if (!admin) return fail('Unauthorized',401)
  const { lang, revision, changes } = await req.json().catch(() => null) ?? {}
  if (!targets.includes(lang)) return fail('请选择目标语言',400)
  try {
    const editor = await translationEditor(lang)
    if (revision !== editor.revision) return conflict()
    const overrides = applyChanges(editor, changes)
    if (!overrides) return fail('请核对词条及占位符，只能输入纯文本。',400)
    const next = randomUUID()
    const key = languageKey(lang)
    const value = JSON.stringify({ revision:next, overrides })
    const result = revision === null ? await db.from('settings').insert({ key, value })
      : await db.from('settings').update({ value }).eq('key',key).like('value','{"revision":"' + revision + '"%').select('key')
    if (result.error?.code === '23505' || (!result.error && revision && !result.data?.length)) return conflict()
    if (result.error) return fail('译文保存失败',500)
    await recordAdminAction(admin,'translations.update',{ targetType:'settings',detail:{ lang, count:Object.keys(changes).length } })
    try { revalidateTag(STOREFRONT_TRANSLATIONS_CACHE_TAG, { expire: 0 }) } catch {}
    return Response.json({ revision:next, overrides })
  } catch { return fail('发布失败，请刷新后核对',503) }
}
