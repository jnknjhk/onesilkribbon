import { fabricType, fabricTypeFilterIds, FABRIC_COLLECTION } from './fabric.js'

const collectionPath = '/collections/silk-fabric'

export const fabricTypePages = [
  {
    id: 'chiffon',
    title: 'Silk Chiffon by the Metre',
    description: 'Shop silk chiffon by the metre and compare weight, width and colour for sheer overlays, flowing sleeves, scarves and occasionwear.',
    guidance: [
      'Silk chiffon is sheer and drapes softly. Try it for an overlay, a loose sleeve or a scarf. For a dress or skirt, test the chiffon over the actual lining to see how the layers change its colour and transparency.',
      'Compare the momme weight and usable width of each cloth before cutting. A pattern that includes gathered or bias-cut pieces may need more fabric than a plain overlay. Test your seam finish on an offcut first.',
    ],
  },
  {
    id: 'satin',
    title: 'Silk Satin by the Metre',
    description: 'Compare silk satin and crepe satin by weight, width and finish for dresses, blouses and occasionwear.',
    guidance: [
      'Satin has a smooth face that catches the light. Silk crepe satin pairs that face with a more matte reverse. Compare both sides in daylight when choosing a cloth for a dress, blouse or contrasting detail.',
      'Use the weight and composition listed on each product to narrow your choice. A lighter satin moves more freely in soft gathers. A heavier cloth can suit a fuller skirt or more structured silhouette. Test a seam and press an offcut before making up the garment.',
    ],
  },
  {
    id: 'organza',
    title: 'Silk Organza by the Metre',
    description: 'Compare organza by width, weight and finish for crisp overlays, sculpted sleeves and structured details.',
    guidance: [
      'Organza adds volume with a sheer finish. Use it when you want a sleeve, bow or overlay to hold its shape. Place a sample over the intended lining in daylight to see how much of the colour underneath comes through.',
      'Compare the width and surface finish before choosing. For patterned organza, allow enough fabric to position the motif on visible pieces and match it at key seams.',
    ],
  },
  {
    id: 'habotai',
    title: 'Silk Habotai by the Metre',
    description: 'Compare habotai by weight, width and fibre composition for lightweight linings, scarves and soft layers.',
    guidance: [
      'Habotai has a smooth surface and is often used for linings or light layers. Compare the weight of the cloth with your outer fabric and test how the two move together.',
      'Check the composition and usable width on each fabric page. For a scarf or unlined piece, hold a sample up to the light and try a narrow hem on an offcut before cutting.',
    ],
  },
  {
    id: 'crepe-de-chine',
    title: 'Silk Crepe de Chine by the Metre',
    description: 'Compare silk crepe de Chine by weight and width for soft blouses, draped dresses and scarves.',
    guidance: [
      'Crepe de Chine has a lightly textured surface and a soft drape. Try it in a blouse, gathered sleeve or loose dress where the cloth can move. Hold a sample against the light to decide whether your project needs a lining.',
      'Compare lighter and heavier options by momme. Pin a sample on the bias and hang it before cutting a bias-cut piece. Use the listed cloth width to check that your pattern pieces fit.',
    ],
  },
  {
    id: 'georgette',
    title: 'Silk Georgette by the Metre',
    description: 'Compare georgette by weight, width and finish for draped sleeves, layered dresses and textured skirts.',
    guidance: [
      'Georgette has a grainy surface and a fluid drape. A lighter cloth can work well in a sleeve or overlay. Compare a heavier or double georgette if you want more weight and coverage in a draped skirt.',
      'Check the composition and stretch of the particular cloth. Test a seam on an offcut and try the sample over your lining to see how the colour and texture read together.',
    ],
  },
].map(page => ({ ...page, path: collectionPath + '/types/' + page.id }))

export function matchesFabricType(product, id) {
  return product.collection === FABRIC_COLLECTION && fabricTypeFilterIds(fabricType(product))[0] === id
}
