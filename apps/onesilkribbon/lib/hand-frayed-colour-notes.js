const INITIAL_CONTENT_DATE = '2026-11-21'
const EXPANDED_CONTENT_DATE = '2026-12-29'

const colourNotes = {
  'burgundy-hand-frayed-silk-ribbon': 'Pair Burgundy hand-frayed silk ribbon with cream roses and muted greenery. For a bouquet, tie a loose knot and leave the tails long enough for the frayed edges to show.',
  'pearl-white-hand-frayed-silk-ribbon': 'Pair Pearl White hand-frayed silk ribbon with white flowers and greenery. For ivory stationery, compare a sample against the paper in daylight before tying the full set.',
  'lotus-pink-hand-frayed-silk-ribbon': 'Pair Lotus Pink hand-frayed silk ribbon with blush flowers and grey-green foliage. Tie a test bow on your invitation to see how the pink reads against the paper.',
  'aqua-mist-hand-frayed-silk-ribbon': 'Pair Aqua Mist hand-frayed silk ribbon with white garden roses, eucalyptus and coastal blue-grey stationery. Lighter 16 or 19 momme weights give this pale shade an effortless, airy drift in outdoor wedding photos.',
  'champagne-gold-hand-frayed-silk-ribbon': 'Pair Champagne Gold hand-frayed silk ribbon with ivory blooms, warm parchment invitations and brass wax seals. Choose 22 or 30 momme when you want a richer satin gleam on gift boxes or structured bridal bows.',
  'cinnamon-rose-hand-frayed-silk-ribbon': 'Pair Cinnamon Rose hand-frayed silk ribbon with terracotta accents, dried grasses and warm blush florals. Its earthy pink depth suits autumn weddings, editorial flat-lays and textured cotton paper.',
  'espresso-brown-hand-frayed-silk-ribbon': 'Pair Espresso Brown hand-frayed silk ribbon with ivory linen, antique cream stationery or champagne blooms for crisp editorial contrast. A 1.5" or 2" width anchors winter bouquets and luxury gift parcels.',
}

const UPDATED_DATES = {
  'burgundy-hand-frayed-silk-ribbon': '2026-11-26',
  'pearl-white-hand-frayed-silk-ribbon': INITIAL_CONTENT_DATE,
  'lotus-pink-hand-frayed-silk-ribbon': INITIAL_CONTENT_DATE,
  'aqua-mist-hand-frayed-silk-ribbon': EXPANDED_CONTENT_DATE,
  'champagne-gold-hand-frayed-silk-ribbon': EXPANDED_CONTENT_DATE,
  'cinnamon-rose-hand-frayed-silk-ribbon': EXPANDED_CONTENT_DATE,
  'espresso-brown-hand-frayed-silk-ribbon': EXPANDED_CONTENT_DATE,
}

export function handFrayedColourNoteUpdatedAt(collection, slug) {
  if (!handFrayedColourNote(collection, slug)) return undefined
  return UPDATED_DATES[slug] || INITIAL_CONTENT_DATE
}

export function handFrayedColourNote(collection, slug) {
  if (collection !== 'hand-frayed-silk-ribbons') return undefined
  return Object.hasOwn(colourNotes, slug) ? colourNotes[slug] : undefined
}
