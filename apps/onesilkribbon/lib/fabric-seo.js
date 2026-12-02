import { fabricType, fabricTypeFilterIds, FABRIC_COLLECTION } from './fabric.js'

const collectionPath = '/collections/silk-fabric'

export const fabricTypePages = [
  {
    id: 'chiffon',
    title: 'Silk Chiffon by the Metre',
    description: 'Compare silk chiffon by weight, width and colour for sheer overlays, flowing sleeves, scarves and occasionwear.',
    guidance: [
      'Silk chiffon is sheer and drapes softly. Try it for an overlay, a loose sleeve or a scarf. For a dress or skirt, test the chiffon over the actual lining to see how the layers change its colour and transparency.',
      'Compare the momme weight and usable width of each cloth before cutting. A pattern that includes gathered or bias-cut pieces may need more fabric than a plain overlay. Test your seam finish on an offcut first.',
    ],
  },
  {
    id: 'satin',
    title: 'Silk Satin by the Metre',
    description: 'Compare silk satin and crêpe satin by weight, width and finish for dresses, blouses and occasionwear.',
    guidance: [
      'Satin has a smooth face that catches the light. Silk crêpe satin pairs that face with a more matte reverse. Compare both sides in daylight when choosing a cloth for a dress, blouse or contrasting detail.',
      'Use the weight and composition listed on each product to narrow your choice. A lighter satin moves more freely in soft gathers. A heavier cloth can suit a fuller skirt or more structured silhouette. Test a seam and press an offcut before making up the garment.',
    ],
  },
].map(page => ({ ...page, path: collectionPath + '/types/' + page.id }))

export function matchesFabricType(product, id) {
  return product.collection === FABRIC_COLLECTION && fabricTypeFilterIds(fabricType(product))[0] === id
}
