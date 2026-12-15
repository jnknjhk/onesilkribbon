import { redirect } from 'next/navigation'
import ProductsPage from '@/admin/pages/products/ProductsPage'

export default async function ProductsRoute({ searchParams }) {
  const params = await searchParams
  if (params?.view === 'cost') {
    const target = new URLSearchParams()
    for (const key of ['q', 'collection']) {
      if (typeof params[key] === 'string' && params[key]) target.set(key, params[key])
    }
    const query = target.toString()
    redirect('/admin/profit' + (query ? '?' + query : ''))
  }
  return <ProductsPage />
}
