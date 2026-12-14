import { redirect } from 'next/navigation'

// Keep bookmarks and SKU searches from the former profit page.
export default async function ProfitPage({ searchParams }) {
  const params = await searchParams
  const target = new URLSearchParams({ view: 'cost' })
  for (const key of ['q','collection']) {
    if (typeof params?.[key] === 'string' && params[key]) target.set(key,params[key])
  }
  redirect('/admin/products?' + target)
}
