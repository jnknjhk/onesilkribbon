import { notFound } from 'next/navigation'
import { getFabricTypePage } from '@/lib/fabric-type-pages-server'
import { pageMetadata } from '@/lib/page-metadata'
import FabricTypePageView from '@/components/fabric/FabricTypePageView'

export const revalidate = 60

export function generateStaticParams() {
  return []
}

export async function generateMetadata({ params }) {
  const { type } = await params
  const page = await getFabricTypePage(type)
  if (!page) notFound()
  const image = page.featured ? { url: page.featured.first_image, alt: page.featured.name } : undefined
  return pageMetadata({ title: page.title, description: page.description, path: page.path, image })
}

export default async function SilkFabricTypePage({ params }) {
  const { type } = await params
  const page = await getFabricTypePage(type)
  if (!page) notFound()
  return <FabricTypePageView page={page} type={type} />
}
