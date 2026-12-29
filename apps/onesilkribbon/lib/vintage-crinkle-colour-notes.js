export const VINTAGE_CRINKLE_CONTENT_UPDATED_AT = '2026-12-29'

const colourNotes = {
  'berry-red': 'Style Berry Red 10mm crinkle silk ribbon on autumn wreaths, antique Christmas parcels or rich BJD bodice ties. Its crushed matte texture softens the deep red against unbleached linen and aged paper.',
  black: 'Use Black 10mm crinkle silk ribbon for Victorian doll chokers, gothic journal closures or crisp contrast on ivory wedding invitations. The hand-crinkled finish gives black silk a softer, velvet-like depth.',
  'blue-grey': 'Pair Blue Grey 10mm crinkle silk ribbon with slate wax seals, linen bookbinding or muted botanical flat-lays. Its dusty cool undertone blends naturally with antique lace and pewter charms.',
  'chocolate-brown': 'Style Chocolate Brown 10mm crinkle silk ribbon on kraft gift parcels, coffee-dyed junk journals or heirloom teddy bears. It brings warm rustic character to dried foliage and cream cotton paper.',
  'cloud-white': 'Use Cloud White 10mm crinkle silk ribbon for bridal garters, christening bonnets and delicate invitation belly bands. Its softly crushed texture adds quiet dimension to all-white arrangements.',
  'cool-lavender': 'Pair Cool Lavender 10mm crinkle silk ribbon with dried lavender bundles, silver filigree charms or pastel BJD dresses. The crinkled surface catches soft light without looking overly glossy.',
  'creamy-beige': 'Style Creamy Beige 10mm crinkle silk ribbon with deckle-edge paper, heirloom sewing and neutral dried florals. It is the easiest everyday shade for toning down bright white cards or natural wood tags.',
  'deep-blue-grey': 'Use Deep Blue Grey 10mm crinkle silk ribbon for vintage sailor trims, moody editorial flat-lays or winter stationery wraps. Pair it with brass eyelets or cream lace for classic contrast.',
  'distant-mountain-blue': 'Pair Distant Mountain Blue 10mm crinkle silk ribbon with botanical sketches, stoneware gift tags or layered blue doll outfits. Its weathered slate-blue hue feels naturally aged right off the spool.',
  'dusty-pink': 'Style Dusty Pink 10mm crinkle silk ribbon on antique rose bouquets, romantic junk journals and vintage doll bonnets. Combine it with Vintage Green or Creamy Beige for an instant heirloom palette.',
  'fresh-mint-green': 'Use Fresh Mint Green 10mm crinkle silk ribbon for spring gift favours, pastel easter vignettes or delicate collar bows. The subtle crinkle keeps this bright shade soft and storybook-like.',
  'golden-goose': 'Pair Golden Goose 10mm crinkle silk ribbon with pressed autumn leaves, honey-toned wax seals and warm storybook doll outfits. Its muted golden sheen reads like vintage brass in natural light.',
  'grapefruit-pink': 'Style Grapefruit Pink 10mm crinkle silk ribbon as a cheerful accent on summer stationery, miniature aprons or citrus-toned floral posies. The matte crinkle softens its coral-pink warmth.',
  'light-mist-blue': 'Use Light Mist Blue 10mm crinkle silk ribbon for "something blue" bridal charms, keepsake boxes and airy doll ribbons. It pairs effortlessly with pearls, silver bells and sheer organza.',
  'light-pink': 'Pair Light Pink 10mm crinkle silk ribbon with ballet-inspired doll attire, baby keepsake albums and soft floral favours. Its gentle crushed folds tie into dainty, effortless bows.',
  'mauve-pink': 'Style Mauve Pink 10mm crinkle silk ribbon with dried hydrangeas, sepia photographs and antique ephemera. Its dusky violet-pink tone adds nostalgic romance to journals and bouquet wraps.',
  'meadow-green': 'Use Meadow Green 10mm crinkle silk ribbon for botanical herbarium tags, woodland doll accessories and garden-party invitations. Its organic green reads naturally beside twine and pressed stems.',
  'mint-green': 'Pair Mint Green 10mm crinkle silk ribbon with pale lavender stationery, vintage French lace or miniature bonnets. The hand-distressed texture lends this soft pastel a gentle antique charm.',
  'pale-blue': 'Style Pale Blue 10mm crinkle silk ribbon on heirloom baby gifts, classic BJD pinafores and delicate porcelain favours. Its whisper-light sky hue looks crisp against warm cream paper.',
  'peach-sorbet': 'Use Peach Sorbet 10mm crinkle silk ribbon for warm spring stationery, terracotta-and-blush flat-lays and soft doll hair bows. Its sunlit apricot tint glows gently on textured handmade paper.',
  'sakura-pink': 'Pair Sakura Pink 10mm crinkle silk ribbon with cherry-blossom cards, kimono-inspired doll sashes and delicate bridal favours. Its petal-soft pink looks timeless against ivory and sage.',
  'soft-green': 'Style Soft Green 10mm crinkle silk ribbon around rosemary sprigs, garden wedding menus and cottagecore doll trims. Its gentle sage-leaf tone complements cream, blush and natural kraft.',
  'soft-lake-blue': 'Use Soft Lake Blue 10mm crinkle silk ribbon for coastal invitation suites, vintage travel journals and miniature dress sashes. Its tranquil aqua-blue shade pairs smoothly with linen and driftwood tones.',
  'soft-lavender': 'Pair Soft Lavender 10mm crinkle silk ribbon with antique lilac lace, wisteria stationery or dreamy doll gowns. The crushed silk texture gives this pale violet subtle depth in photographs.',
  'soft-pink': 'Style Soft Pink 10mm crinkle silk ribbon on romantic gift boxes, heirloom embroidery hoops and classic doll bows. Its muted blush hue blends seamlessly with vintage ivory and antique gold.',
  'vintage-green': 'Use Vintage Green 10mm crinkle silk ribbon for botanical journals, moss-toned wreaths and Victorian doll trims. Pair it with Dusty Pink or Berry Red for a rich, time-worn floral palette.',
  'whisper-pink': 'Pair Whisper Pink 10mm crinkle silk ribbon with ivory cotton paper, bridal keepsakes and tonal lace trims. Its barely-there blush tint adds softness without overpowering neutral palettes.',
  'wild-rose': 'Style Wild Rose 10mm crinkle silk ribbon on berry-toned floral posies, romantic letter bundles and statement doll sashes. The crinkled mulberry silk tempers this vivid rose into a rich antique hue.',
  'young-grass-green': 'Use Young Grass Green 10mm crinkle silk ribbon for fresh spring favours, botanical scrapbooks and lively miniature trims. Combine it with Creamy Beige or Cloud White to keep the palette crisp.',
}

const prefix = 'vintage-crinkle-silk-ribbon-'

export function vintageCrinkleColourNote(collection, slug) {
  if (collection !== 'vintage-inspired-ribbons' || !slug.startsWith(prefix)) return undefined
  const colour = slug.slice(prefix.length)
  return Object.hasOwn(colourNotes, colour) ? colourNotes[colour] : undefined
}
