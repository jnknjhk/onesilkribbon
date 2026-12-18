import { redirect } from 'next/navigation'
import { safeNextPath } from '@osr/core/lib/safe-next'

// 这个页面现在只是一个过渡页，session 已在服务端完成；直接在 Server Component 重定向，避免前端二次水合与闪烁。
export default async function AuthConfirmPage({ searchParams }) {
  const params = await searchParams
  const rawNext = Array.isArray(params?.next) ? params.next[0] : params?.next
  redirect(safeNextPath(rawNext))
}
