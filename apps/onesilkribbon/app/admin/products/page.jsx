import { redirect } from 'next/navigation'
import ProductsPage from '@/admin/pages/products/ProductsPage'
import { productsRedirect } from '@/admin/pages/products/route-redirect'

export default async function ProductsRoute({ searchParams }) {
  const params = await searchParams
  const target = productsRedirect(params)
  if (target) redirect(target)
  return <ProductsPage />
}
