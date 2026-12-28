import { notFound } from 'next/navigation'
import { getFabricTypePage } from '@/lib/fabric-type-pages-server'
import { pageMetadata } from '@/lib/page-metadata'
import { alternateLinks, ogAlternateLocales } from '@/lib/locale-paths'
import FabricTypePageView from '@/components/fabric/FabricTypePageView'

export const revalidate = 60

export function generateStaticParams() {
  return []
}

const EN_FABRIC_TYPE_SEO = {
  chiffon: {
    title: 'Silk Chiffon Fabric by the Metre & Yard',
    description: 'Shop 100% mulberry silk chiffon fabric by the metre (1 m ≈ 1.09 yd), cut to order in 0.1 m steps. Compare momme weights & widths for sheer dresses & scarves.',
  },
  organza: {
    title: 'Silk Organza Fabric by the Metre & Yard',
    description: 'Shop 100% mulberry silk organza fabric by the metre (1 m ≈ 1.09 yd), cut to order in 0.1 m steps. Crisp sheer weave for bridal overlays, sleeves & bows.',
  },
  habotai: {
    title: 'Silk Habotai Lining Fabric by Metre & Yard',
    description: 'Shop 100% mulberry silk habotai lining fabric by the metre (1 m ≈ 1.09 yd), cut to order in 0.1 m steps. Smooth 8–16 momme silk for dress linings & scarves.',
  },
  'crepe-de-chine': {
    title: 'Silk Crepe de Chine Fabric by Metre & Yard',
    description: 'Shop 100% mulberry silk crepe de Chine fabric by the metre (1 m ≈ 1.09 yd), cut to order in 0.1 m steps. Matte drape in 12–30 momme for blouses & dresses.',
  },
  georgette: {
    title: 'Silk Georgette Fabric by the Metre & Yard',
    description: 'Shop 100% mulberry silk georgette fabric by the metre (1 m ≈ 1.09 yd), cut to order in 0.1 m steps. Textured sheer & double georgette for fluid dresses.',
  },
  'silk-twill': {
    title: 'Silk Twill Fabric by the Metre & Yard',
    description: 'Shop 100% mulberry silk twill fabric by the metre (1 m ≈ 1.09 yd), cut to order in 0.1 m steps. Fine diagonal weave in 12–18 momme for scarves & blouses.',
  },
  'crepe-satin': {
    title: 'Silk Charmeuse & Crepe Satin by the Metre',
    description: 'Shop 100% mulberry silk crepe satin (silk charmeuse) by the metre (1 m ≈ 1.09 yd), cut to order in 0.1 m steps. 15–40 momme for bridal gowns & bias dresses.',
  },
  'stretch-satin': {
    title: 'Stretch Silk Satin Fabric by Metre & Yard',
    description: 'Shop stretch silk charmeuse satin (90% mulberry silk, 10% elastane) by the metre (1 m ≈ 1.09 yd), cut to order in 0.1 m steps. 16–22 momme for fitted dresses.',
  },
}

export async function generateMetadata({ params }) {
  const { type } = await params
  const page = await getFabricTypePage(type)
  if (!page) notFound()
  const image = page.featured ? { url: page.featured.first_image, alt: page.featured.name } : undefined
  const seo = EN_FABRIC_TYPE_SEO[type]
  const base = pageMetadata({
    title: seo?.title || page.title,
    description: seo?.description || page.description,
    path: page.path,
    image,
  })
  const alternateLocale = ogAlternateLocales(page.path)
  return {
    ...base,
    alternates: alternateLinks(page.path),
    openGraph: {
      ...base.openGraph,
      ...(alternateLocale ? { alternateLocale } : {}),
    },
  }
}

export default async function SilkFabricTypePage({ params }) {
  const { type } = await params
  const page = await getFabricTypePage(type)
  if (!page) notFound()
  return <FabricTypePageView page={page} type={type} />
}
