// /api/admin/journal —— 文章
//   GET            文章列表（服务端分页）
//   GET ?id=x      单篇文章
//   POST           { action: 'create' | 'update' | 'delete', post }
// 写入的字段和旧接口完全一样
import { supabaseAdmin as supabase } from '@osr/core/lib/supabase'
import { verifyAdmin } from '../auth'
import { errorResponse } from '@osr/core/lib/api-error'
import { cleanSearch, pageRange } from './_helpers'
import { revalidatePath, revalidateTag } from 'next/cache'
import { recordAdminAction } from '../lib/audit'
import { STOREFRONT_JOURNAL_CACHE_TAG } from '@/lib/cache-tags'

function refreshJournal() {
  try { revalidateTag(STOREFRONT_JOURNAL_CACHE_TAG, { expire: 0 }) } catch {}
  revalidatePath('/')
  revalidatePath('/journal')
  revalidatePath('/journal/[slug]', 'page')
  revalidatePath('/sitemap.xml')
}

export async function GET(req) {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const { searchParams } = new URL(req.url)
    const id = searchParams.get('id')
    if (id) {
      const { data, error } = await supabase.from('journal_posts').select('*').eq('id', id).maybeSingle()
      if (error) return errorResponse(error, { tag: 'admin-journal-get-one' })
      if (!data) return Response.json({ error: '找不到这篇文章，可能已经被删除' }, { status: 404 })
      return Response.json(data)
    }

    const { page, pageSize, from, to } = pageRange(searchParams)
    const search = cleanSearch(searchParams.get('q'))
    const applySearch = query => search
      ? query.or(`title.ilike.%${search}%,slug.ilike.%${search}%`)
      : query
    const listQuery = applySearch(supabase.from('journal_posts').select('*', { count: 'exact' }))
    const publishedQuery = applySearch(
      supabase.from('journal_posts').select('id', { count: 'exact', head: true }).eq('is_published', true)
    )
    const [listRes, publishedRes] = await Promise.all([
      listQuery
        .order('created_at', { ascending: false }).order('id', { ascending: false })
        .range(from, to),
      publishedQuery,
    ])
    if (listRes.error) return errorResponse(listRes.error, { tag: 'admin-journal-get' })
    if (publishedRes.error) return errorResponse(publishedRes.error, { tag: 'admin-journal-count' })

    const total = listRes.count || 0
    return Response.json({
      posts: listRes.data || [],
      total,
      published: publishedRes.count || 0,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    })
  } catch (err) {
    return errorResponse(err, { tag: 'admin-journal-get' })
  }
}

const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/
const isPlainObject = value => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}
const isPostId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value)
const POST_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const badRequest = error => Response.json({ error }, { status: 400 })

function isAllowedImageUrl(value) {
  if (typeof value !== 'string' || !value || value.length > 2000 || /[\s\u0000-\u001F\u007F]/.test(value)) return false
  if (value.startsWith('/storage/') || value.startsWith('/images/')) return !value.startsWith('//') && !value.includes('\\')
  try {
    const url = new URL(value)
    return url.protocol === 'https:'
  } catch {
    return false
  }
}

function validText(value, max) {
  return typeof value === 'string' && value.length <= max && !CONTROL_CHARS.test(value)
}

function validatePost(post) {
  if (!isPlainObject(post)) return '无效的文章数据'
  if (typeof post.title !== 'string' || !post.title.trim() || !validText(post.title, 200)) return '无效的文章标题'
  if (typeof post.slug !== 'string' || post.slug.length > 200 || !POST_SLUG.test(post.slug)) return '无效的文章网址'
  if (post.category != null && !validText(post.category, 80)) return '无效的文章分类'
  if (post.excerpt != null && !validText(post.excerpt, 500)) return '无效的文章摘要'
  if (post.intro != null && !validText(post.intro, 4000)) return '无效的文章引言'
  if (post.closing != null && !validText(post.closing, 4000)) return '无效的文章结尾'
  if (post.read_time != null && !validText(post.read_time, 40)) return '无效的阅读时间'
  if (post.cover_image != null && post.cover_image !== '' && !isAllowedImageUrl(post.cover_image)) return '无效的封面图地址'
  if (post.is_published !== undefined && typeof post.is_published !== 'boolean') return '无效的发布状态'
  if (post.was_published !== undefined && typeof post.was_published !== 'boolean') return '无效的发布状态'
  if (post.sections !== undefined) {
    if (!Array.isArray(post.sections) || post.sections.length > 100) return '无效的文章段落'
    for (const section of post.sections) {
      if (!isPlainObject(section)) return '无效的文章段落'
      const type = section.type ?? 'text'
      if (type !== 'text' && type !== 'image') return '无效的文章段落'
      if (section.heading != null && !validText(section.heading, 300)) return '无效的段落小标题'
      if (section.body != null && !validText(section.body, 20000)) return '无效的段落正文'
      if (section.caption != null && !validText(section.caption, 500)) return '无效的图片说明'
      if (type === 'image' && !isAllowedImageUrl(section.url)) return '无效的图片地址'
    }
  }
  return ''
}

function postRow(post) {
  return {
    title: post.title,
    slug: post.slug,
    category: post.category,
    excerpt: post.excerpt,
    intro: post.intro,
    cover_image: post.cover_image || null,
    sections: post.sections || [],
    closing: post.closing || '',
    read_time: post.read_time || '3 min read',
    is_published: post.is_published,
    updated_at: new Date().toISOString(),
  }
}

export async function POST(req) {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await req.json().catch(() => null)
  if (!isPlainObject(body)) return badRequest('无效的请求')
  const { action, post } = body
  if (!['create', 'update', 'delete'].includes(action)) return badRequest('不支持的操作')
  if (action === 'delete') {
    if (!isPlainObject(post) || !isPostId(post.id)) return badRequest('无效的文章')
  } else {
    if (!isPlainObject(post)) return badRequest('无效的文章数据')
    if (action === 'update' && !isPostId(post.id)) return badRequest('无效的文章')
    const invalid = validatePost(post)
    if (invalid) return badRequest(invalid)
  }

  try {
    if (action === 'create') {
      const { data, error } = await supabase.from('journal_posts')
        .insert({ ...postRow(post), published_at: post.is_published ? new Date().toISOString() : null })
        .select('id').single()
      if (error) return dbError(error, 'admin-journal-create')
      if (typeof recordAdminAction === 'function') {
        await recordAdminAction(admin, 'journal.create', {
          targetType: 'journal_post', targetId: data.id, detail: { slug: post.slug, is_published: Boolean(post.is_published) },
        })
      }
      refreshJournal()
      return Response.json({ id: data.id })
    }

    if (action === 'update') {
      const row = postRow(post)
      // 第一次发布时记下发布时间
      if (post.is_published && !post.was_published) row.published_at = new Date().toISOString()
      const { error } = await supabase.from('journal_posts').update(row).eq('id', post.id)
      if (error) return dbError(error, 'admin-journal-update')
      if (typeof recordAdminAction === 'function') {
        await recordAdminAction(admin, 'journal.update', {
          targetType: 'journal_post', targetId: post.id, detail: { slug: post.slug, is_published: Boolean(post.is_published) },
        })
      }
      refreshJournal()
      return Response.json({ ok: true })
    }

    // 以前删除失败也会返回成功
    const { error } = await supabase.from('journal_posts').delete().eq('id', post.id)
    if (error) return errorResponse(error, { tag: 'admin-journal-delete', message: '删除失败，请重试' })
    if (typeof recordAdminAction === 'function') {
      await recordAdminAction(admin, 'journal.delete', {
        targetType: 'journal_post', targetId: post.id,
      })
    }
    refreshJournal()
    return Response.json({ ok: true })
  } catch (err) {
    return errorResponse(err, { tag: 'admin-journal-post' })
  }
}

function dbError(error, tag) {
  if (error.code === '23505') return Response.json({ error: '这个网址已经被另一篇文章用了，请换一个' }, { status: 409 })
  return errorResponse(error, { tag })
}
