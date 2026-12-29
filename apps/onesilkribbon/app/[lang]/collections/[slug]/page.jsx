import { notFound } from 'next/navigation'
import CollectionPage, { generateMetadata as collectionMetadata } from '../../../collections/[slug]/page'
import SilkRibbonHub, { generateMetadata as hubMetadata } from '../../../collections/silk-ribbons/page'
import { COLLECTION_META } from '@/lib/collections'
import { localizedMetadata, localizedPage } from '@/lib/localized-seo'
import { hubDescription } from '@/lib/locale-paths'
import { targets } from '@/lib/languages'
import { RIBBON_HOUSE_SLUGS } from '@/lib/storefront-nav'
import { LocalizedContent } from '@/components/Language'

export const revalidate = 60
export function generateStaticParams() {
  const slugs = ['silk-ribbons', ...RIBBON_HOUSE_SLUGS, 'studio-tools', 'handcrafted-adornments', 'silk-fabric']
  return targets.flatMap(lang => slugs.map(slug => ({ lang, slug })))
}
export async function generateMetadata({ params }) {
  const { lang, slug } = await params
  const path = '/collections/' + slug
  await localizedPage(lang,path)
  const hub = slug === 'silk-ribbons'
  const meta = hub ? null : COLLECTION_META[slug]
  if (!hub && !meta) notFound()
  const original = await (hub ? hubMetadata() : collectionMetadata({params}))
  if (original.robots?.index === false) notFound()
  return localizedMetadata(lang,path,hub ? 'Mulberry Silk Ribbons' : meta.seoTitle,
    hub ? hubDescription : meta.desc,original.openGraph?.images?.[0]?.url)
}

export default async function InternationalCollection({ params }) {
  const { lang, slug } = await params
  if (slug !== 'silk-ribbons' && !COLLECTION_META[slug]) notFound()
  const { words } = await localizedPage(lang,'/collections/' + slug)
  return <LocalizedContent lang={lang} words={words}>
    {slug === 'silk-ribbons' ? <SilkRibbonHub params={params} /> : <CollectionPage params={params} />}
  </LocalizedContent>
}
