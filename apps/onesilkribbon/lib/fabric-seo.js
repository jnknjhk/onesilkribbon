import { fabricTypeSlug, fabricTypeSpecification, FABRIC_COLLECTION } from './fabric.js'

const collectionPath = '/collections/silk-fabric'

export const fabricTypePages = [
  {
    id: 'chiffon',
    title: 'Silk Chiffon by the Metre',
    description: 'Shop silk chiffon fabric by the metre, cut to order in 0.1m increments. Compare momme weights, widths and colours for sheer overlays, sleeves and scarves.',
    guidance: [
      'Silk chiffon is sheer and drapes softly. Try it for an overlay, a loose sleeve or a scarf. For a dress or skirt, test the chiffon over the actual lining to see how the layers change its colour and transparency.',
      'Compare the momme weight and usable width of each cloth before cutting. A pattern that includes gathered or bias-cut pieces may need more fabric than a plain overlay. Test your seam finish on an offcut first.',
    ],
  },
  {
    id: 'organza',
    title: 'Silk Organza by the Metre',
    description: 'Shop silk organza fabric by the metre, cut to order in 0.1m increments. Compare widths, weights and finishes for crisp overlays and sculpted sleeves.',
    guidance: [
      'Organza adds volume with a sheer finish. Use it when you want a sleeve, bow or overlay to hold its shape. Place a sample over the intended lining in daylight to see how much of the colour underneath comes through.',
      'Compare the width and surface finish before choosing. For patterned organza, allow enough fabric to position the motif on visible pieces and match it at key seams.',
    ],
  },
  {
    id: 'habotai',
    title: 'Silk Habotai by the Metre',
    description: 'Shop silk habotai fabric by the metre, cut to order in 0.1m increments. Compare momme weights, widths and colours for smooth linings and lightweight scarves.',
    guidance: [
      'Habotai has a smooth surface and is often used for linings or light layers. Compare the weight of the cloth with your outer fabric and test how the two move together.',
      'Check the composition and usable width on each fabric page. For a scarf or unlined piece, hold a sample up to the light and try a narrow hem on an offcut before cutting.',
    ],
  },
  {
    id: 'crepe-de-chine',
    title: 'Silk Crepe de Chine by the Metre',
    description: 'Shop silk crepe de Chine fabric by the metre, cut to order in 0.1m increments. Compare momme weights and widths for soft blouses, draped dresses and scarves.',
    guidance: [
      'Crepe de Chine has a lightly textured surface and a soft drape. Try it in a blouse, gathered sleeve or loose dress where the cloth can move. Hold a sample against the light to decide whether your project needs a lining.',
      'Compare lighter and heavier options by momme. Pin a sample on the bias and hang it before cutting a bias-cut piece. Use the listed cloth width to check that your pattern pieces fit.',
    ],
  },
  {
    id: 'georgette',
    title: 'Silk Georgette by the Metre',
    description: 'Shop silk georgette fabric by the metre, cut to order in 0.1m increments. Compare momme weights, widths and colours for draped sleeves and fluid dresses.',
    guidance: [
      'Georgette has a grainy surface and a fluid drape. A lighter cloth can work well in a sleeve or overlay. Compare a heavier or double georgette if you want more weight and coverage in a draped skirt.',
      'Check the composition and stretch of the particular cloth. Test a seam on an offcut and try the sample over your lining to see how the colour and texture read together.',
    ],
  },
  {
    id: 'silk-twill',
    title: 'Silk Twill by the Metre',
    description: 'Shop silk twill fabric by the metre, cut to order in 0.1m increments. Compare momme weights, widths and colours for scarves, blouses and tailored linings.',
    guidance: [
      'Silk twill has a fine diagonal weave with a soft sheen and crisp drape. Try it for square scarves, structured blouses, ties or tailored linings where the cloth needs body without feeling stiff.',
      'Compare momme weight and usable width across the range before ordering. Lighter 12 to 14 momme twill knots cleanly for scarves, while 16 to 18 momme gives extra structure for garments. Test your needle size and pressing heat on an offcut first.',
    ],
  },
].map(page => ({ ...page, path: collectionPath + '/types/' + page.id }))

export function matchesFabricType(product, id) {
  return product.collection === FABRIC_COLLECTION && fabricTypeSlug(fabricTypeSpecification(product)) === id
}
