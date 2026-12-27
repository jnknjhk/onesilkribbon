// Storefront navigation for the live catalogue.
// The fabric group appears only when shopGroupsFor(true) confirms an active
// fabric product; preview-only rooms (pillowcases, masks, scrunchies) stay out.
import { COLLECTIONS } from './collections.js'

export const RIBBON_HUB_PATH = '/collections/silk-ribbons'
// Update this date when the hub's main content changes.
export const RIBBON_HUB_CONTENT_UPDATED_AT = '2026-12-03T03:06:24Z'

// Display-only copy for the ribbon houses on the hub. Slug, label and href are
// derived from the shared collection directory in lib/collections.js so adding
// or renaming a house only needs to happen in one place.
const RIBBON_HOUSE_COPY = new Map([
  ['fine-silk-ribbons', {
    note: '2–13 mm · 10 m spool',
    blurb: 'Ultra-fine mulberry silk ribbon for embroidery, miniatures and fine stationery.',
  }],
  ['hand-frayed-silk-ribbons', {
    note: '5 widths · 16–30 momme',
    blurb: 'Hand-torn crepe satin on reusable wooden spools, with a soft, organic edge.',
  }],
  ['vintage-inspired-ribbons', {
    note: '10 mm crinkle · wooden spool',
    blurb: 'Hand-distressed mulberry silk with an heirloom texture and a quiet lustre.',
  }],
])

export const RIBBON_HOUSES = COLLECTIONS.filter(collection => RIBBON_HOUSE_COPY.has(collection.slug)).map(collection => ({
  slug: collection.slug,
  label: collection.name,
  href: '/collections/' + collection.slug,
  ...RIBBON_HOUSE_COPY.get(collection.slug),
}))

export const RIBBON_HOUSE_SLUGS = RIBBON_HOUSES.map(house => house.slug)

const SHOP_GROUPS = [
  {
    id: 'ribbons',
    label: 'Silk Ribbons',
    href: RIBBON_HUB_PATH,
    note: 'Three ribbon houses',
    links: RIBBON_HOUSES.map(({ label, href, note }) => ({ label, href, note })),
  },
  {
    id: 'adornments',
    label: 'Handcrafted Adornments',
    href: '/collections/handcrafted-adornments',
    note: 'Mini bows & brooches',
    links: [
      {
        label: 'Silk Mini Bows',
        href: '/collections/handcrafted-adornments/handcrafted-1-5cm-mulberry-silk-mini-bows',
        note: 'Hand-tied · 1.5 cm',
      },
      {
        label: 'Gold Pumpkin Brooch',
        href: '/collections/handcrafted-adornments/handcrafted-gold-silk-pumpkin-brooch-with-ribbon-embroidery-coquette-cottagecore-floral-pin',
        note: 'Ribbon embroidery',
      },
      {
        label: 'Blue Morning Glory Brooch',
        href: '/collections/handcrafted-adornments/blue-morning-glory-brooch',
        note: 'Ribbon embroidery',
      },
    ],
  },
  {
    id: 'studio-tools',
    label: 'Studio Tools',
    href: '/collections/studio-tools',
    note: 'For the workbench',
    links: [
      {
        label: 'Wooden Spool · 2.3 × 3 cm',
        href: '/collections/studio-tools/artisan-wooden-spool-2-3-x-3cm',
        note: 'Beechwood',
      },
      {
        label: 'Embroidery Hoops',
        href: '/collections/studio-tools/adjustable-beechwood-embroidery-hoop',
        note: 'Adjustable beechwood',
      },
      {
        label: 'Embroidery Stands',
        href: '/collections/studio-tools/adjustable-beechwood-embroidery-stand',
        note: 'Tabletop butterfly clamp',
      },
    ],
  },
]

const FABRIC_GROUP = {
  id: 'silk-fabric',
  label: 'Silk Fabric by the Metre',
  href: '/collections/silk-fabric',
  note: 'Cut to order by the metre',
  links: [
    { label: 'Fabric Library', href: '/collections/silk-fabric', note: 'All cloths by the metre' },
    { label: 'Silk Crepe Satin', href: '/collections/silk-fabric/types/crepe-satin', note: '15–40 momme · bridal & gowns' },
    { label: 'Silk Crepe de Chine', href: '/collections/silk-fabric/types/crepe-de-chine', note: 'Soft drape · blouses & dresses' },
    { label: 'Silk Habotai', href: '/collections/silk-fabric/types/habotai', note: 'Smooth weave · linings & scarves' },
    { label: 'Silk Chiffon', href: '/collections/silk-fabric/types/chiffon', note: 'Sheer & airy · overlays & veils' },
  ],
}

// Fabric is only offered once at least one active fabric product exists.
// Inactive drafts never create a storefront entry.
export function shopGroupsFor(fabricAvailable) {
  if (!fabricAvailable) return SHOP_GROUPS
  return [SHOP_GROUPS[0], FABRIC_GROUP, ...SHOP_GROUPS.slice(1)]
}

const FOOTER_SHOP_LINKS = [
  { label: 'Silk Ribbons', href: RIBBON_HUB_PATH },
  ...RIBBON_HOUSES.map(({ label, href }) => ({ label, href })),
  { label: 'Handcrafted Adornments', href: '/collections/handcrafted-adornments' },
  { label: 'Studio Tools', href: '/collections/studio-tools' },
]

export function footerShopLinksFor(fabricAvailable) {
  if (!fabricAvailable) return FOOTER_SHOP_LINKS
  return [
    FOOTER_SHOP_LINKS[0],
    { label: 'Silk Fabric by the Metre', href: '/collections/silk-fabric' },
    ...FOOTER_SHOP_LINKS.slice(1),
  ]
}
