const { storefrontCopy } = require('../lib/storefront-copy.js')
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const source = fs.readFileSync(path.join(__dirname, '..', 'lib', 'fabric.js'), 'utf8')
  .replace(/^import .*$/gm, '')
  .replace(/^export /gm, '')
const fabric = new Function('storefrontCopy', `${source};return {
  FABRIC_COLLECTION,FABRIC_WEIGHT_GROUPS,FABRIC_COLOUR_NAMES,FABRIC_TYPE_ALIASES,
  fabricView,fabricCollectionCard,compactFabricCard,fabricQuantityError,fabricQuantityLimit,
  fabricSkuDescription,fabricFilterSlug,buildFabricFilters,filterFabricProducts,parseFabricFilters,fabricDraftTemplate,
  fabricSpecRows,fabricType,fabricWeight,fabricWidth,fabricUses,fabricMaxCutM,parseFabricMaxCut,
  fabricMomme,parseFabricMomme,fabricWeightGroup,fabricPublishErrors,normalizeFabricDraftSkus,
  orderFabricSkus,canonicalFabricType,fabricTypeDisplay,fabricTypeFilterIds,normalizeFabricSpecifications,
  fabricColourDisplayName,normalizeColourName,fabricCartItemDescription,fabricGreigeContactRequired,
  fabricTypeSlug,findFabricType
}`)(storefrontCopy)

const typeFixture = (value, slug, nameZh, nameEn, position, isActive = true) => ({
  id: `type-${slug}`, value, slug, nameZh, nameEn, position, isActive,
})

// Mirrors the 24 seeded rows of supabase/migrations/2026-12-15-admin-fabric-types.sql.
const TYPES = [
  typeFixture('Crêpe Satin', 'crepe-satin', '真丝素绉缎', 'Crepe Satin', 10),
  typeFixture('Crêpe de Chine', 'crepe-de-chine', '真丝双绉', 'Crepe de Chine', 20),
  typeFixture('Chiffon', 'chiffon', '真丝雪纺', 'Chiffon', 30),
  typeFixture('Georgette', 'georgette', '真丝乔其', 'Georgette', 40),
  typeFixture('Stretch Satin', 'stretch-satin', '弹力缎', 'Stretch Satin', 50),
  typeFixture('Stretch Double Georgette', 'stretch-double-georgette', '弹力双乔', 'Stretch Double Georgette', 60),
  typeFixture('Organza', 'organza', '欧根纱', 'Organza', 70),
  typeFixture('Habotai', 'habotai', '电力纺', 'Habotai', 80),
  typeFixture('Silk-Wool Twill', 'silk-wool-twill', '丝毛斜纹', 'Silk-Wool Twill', 90),
  typeFixture('Silk-Wool Satin', 'silk-wool-satin', '丝毛缎', 'Silk-Wool Satin', 100),
  typeFixture('Ghost Crêpe', 'ghost-crepe', '鬼绉', 'Ghost Crepe', 110),
  typeFixture('Silk Twill', 'silk-twill', '斜纹绸', 'Silk Twill', 120),
  typeFixture('Pearl Satin', 'pearl-satin', '珍珠缎', 'Pearl Satin', 130),
  typeFixture('Medallion Floral', 'medallion-floral', '团花', 'Medallion Floral', 140),
  typeFixture('Snag-Resistant Crêpe Satin', 'snag-resistant-crepe-satin', '防勾丝素绉缎', 'Snag-Resistant Crepe Satin', 150),
  typeFixture('Fancy Silk Voile', 'fancy-silk-voile', '花式真丝绡', 'Fancy Silk Voile', 160),
  typeFixture('Heavy Georgette', 'heavy-georgette', '重乔', 'Heavy Georgette', 170),
  typeFixture('Double-Faced Satin', 'double-faced-satin', '双面缎', 'Double-Faced Satin', 180),
  typeFixture('Double Georgette', 'double-georgette', '双乔', 'Double Georgette', 190),
  typeFixture('Crinkled Georgette', 'crinkled-georgette', '顺纡乔其', 'Crinkled Georgette', 200),
  typeFixture('Silk-Wool Heavy Georgette', 'silk-wool-heavy-georgette', '丝毛重乔', 'Silk-Wool Heavy Georgette', 210),
  typeFixture('Silk-Cotton Habotai', 'silk-cotton-habotai', '丝棉纺', 'Silk-Cotton Habotai', 220),
  typeFixture('Chazi Yanhong', 'chazi-yanhong', '丝人丝姹紫嫣红', 'Vivid Blossoms', 230),
  typeFixture('Phoenix & Peony Jacquard Organza', 'phoenix-peony-jacquard-organza', '欧根纱提花凤穿牡丹', 'Phoenix & Peony Jacquard Organza', 240),
]

const product = {
  id: 'fabric-product',
  name: '16 Momme Silk Crêpe de Chine',
  slug: '16-momme-silk-crepe-de-chine',
  collection: 'silk-fabric',
  description: 'A matte, dry-handed cloth for blouses and bridal separations. Cut to order.',
  images: ['https://example.test/crepe.jpg'],
  specifications: [
    { key: 'Fabric type', value: 'Crêpe de Chine' },
    { key: 'Weight', value: '16 momme' },
    { key: 'Width', value: '114 cm' },
    { key: 'Use', value: 'Dresses, Bridal & Décor' },
    { key: 'Max continuous cut', value: '12 m' },
    { key: 'Weave', value: 'Crêpe weave' },
  ],
  attribute_config: [{ name: 'Colour', options: ['Pearl White', 'Oyster'] }],
}

const skus = [
  { id: 'sku-pearl', colour: 'Pearl White', colour_hex: '#EFE7D9', price_gbp: '28.00', stock_qty: 8, is_active: true },
  { id: 'sku-oyster', colour: 'Oyster', colour_hex: '#C9BCA8', price_gbp: '30.00', stock_qty: 4, is_active: true },
  { id: 'sku-off', colour: 'Ink', colour_hex: '#2A2522', price_gbp: '28.00', stock_qty: 9, is_active: false },
]

const withSpec = (key, value) => ({
  ...product,
  specifications: product.specifications.map(spec => spec.key === key ? { ...spec, value } : spec),
})

const typedProduct = (type, { id, weight = '16 momme', colour = 'Pearl White' } = {}) => {
  const key = id || fabric.fabricFilterSlug(type)
  return fabric.fabricView({
    ...product,
    id: key,
    slug: key,
    name: `${type} cloth`,
    specifications: product.specifications.map(spec => {
      if (spec.key === 'Fabric type') return { ...spec, value: type }
      if (spec.key === 'Weight') return { ...spec, value: weight }
      return spec
    }),
  }, [{ id: `sku-${key}`, colour, colour_hex: '#D4C5B0', price_gbp: '28.00', stock_qty: 8, is_active: true }])
}

test('fabric view reads type, weight, width, use, group and max continuous cut', () => {
  const view = fabric.fabricView(product, skus)
  assert.equal(view.fabric.type, 'Crepe de Chine')
  assert.equal(view.fabric.weave, 'Crepe weave')
  assert.equal(view.fabric.weight, '16 momme')
  assert.equal(view.fabric.momme, 16)
  assert.equal(view.fabric.weightGroup.id, 'medium')
  assert.equal(view.fabric.width, '114 cm')
  assert.deepEqual(view.fabric.uses, ['Dresses', 'Bridal & Décor'])
  assert.equal(view.fabric.maxCutM, 12)
  assert.equal(view.fabric.priceFrom, 28)
  assert.deepEqual(view.fabric.colours.map(colour => colour.name), ['Pearl White', 'Oyster'])
  assert.equal(view.fabric.colours[0].stock, 8)
  assert.equal(view.fabric.image, 'https://example.test/crepe.jpg')
  assert.equal(fabric.fabricType(product), 'Crepe de Chine')
  assert.equal(fabric.fabricWeight(product), '16 momme')
  assert.equal(fabric.fabricWidth(product), '114 cm')
  assert.equal(fabric.fabricMaxCutM(product), 12)
})

test('fabric colour images prefer the SKU photo, then the matching colour option photo', () => {
  const photographed = {
    ...product,
    attribute_config: [
      { name: 'Width', options: [{ value: 'Matte', image: '/width.jpg' }] },
      { name: '颜色', options: [
        { value: 'Pearl White', image: '/pearl-option.jpg' },
        { value: ' oyster ', image: ' /oyster-option.jpg ' },
        'Matte',
      ] },
    ],
  }
  const variants = [
    { ...skus[0], images: ['', '/pearl-sku.jpg'] },
    { ...skus[1], images: [' '] },
    { ...skus[2], colour: 'Matte', is_active: true },
  ]
  assert.deepEqual(fabric.fabricView(photographed, variants).fabric.colours.map(({ image }) => image), [
    '/pearl-sku.jpg', '/oyster-option.jpg', null,
  ])
})

test('the greige contact notice applies to plain crepe satin without a colour photo', () => {
  const greige = { name: 'Natural Greige', image: null }
  for (const slug of ['16-momme-silk-crepe-satin', 'crepe-satin-22-momme-140-cm']) {
    assert.equal(fabric.fabricGreigeContactRequired({ slug }, greige), true)
    assert.equal(fabric.fabricGreigeContactRequired({ slug }, { ...greige, image: '/greige.webp' }), false)
    assert.equal(fabric.fabricGreigeContactRequired({ slug }, { ...greige, name: 'Natural White' }), false)
    assert.equal(fabric.fabricGreigeContactRequired({ slug }, undefined), false)
  }
  for (const slug of ['stretch-satin-19-momme-140-cm', 'snag-resistant-crepe-satin-30-momme-140-cm']) {
    assert.equal(fabric.fabricGreigeContactRequired({ slug }, greige), false)
  }
})

test('maximum continuous cut accepts only a complete positive integer metres value', () => {
  const valid = ['5', '5 m', '5m', '5 metres', '5 metre', '5 meters', '5 meter', '5 M', '5 米', '05']
  for (const value of valid) assert.equal(fabric.parseFabricMaxCut(value), 5, value)
  const invalid = [
    '-5 m', '+5', '0', '0 m', '5.5', '5.0 m', '5–8 m', '5-8 m', '5 to 8 m',
    '500 cm', '5 yd', '5 yards', 'about 5 m', '5 m approx', '5m2', '5.', '5,0',
    '5 m long', '5 m (roll)', '', null, undefined, '米', 'm',
  ]
  for (const value of invalid) assert.equal(fabric.parseFabricMaxCut(value), null, String(value))
  assert.equal(fabric.fabricMaxCutM(withSpec('Max continuous cut', '-5 m')), null)
  assert.equal(fabric.fabricQuantityError(withSpec('Max continuous cut', '-5 m'), skus[0], 1), 'The maximum continuous cut is not configured for this fabric')
  assert.equal(fabric.fabricQuantityError(withSpec('Max continuous cut', '500 cm'), skus[0], 1), 'The maximum continuous cut is not configured for this fabric')
  assert.equal(fabric.fabricQuantityError(withSpec('Max continuous cut', '5–8 m'), skus[0], 1), 'The maximum continuous cut is not configured for this fabric')
})

test('fabric quantity is whole metres, within stock and within one continuous cut', () => {
  assert.equal(fabric.fabricQuantityLimit(8, 12), 8)
  assert.equal(fabric.fabricQuantityLimit(20, 12), 12)
  assert.equal(fabric.fabricQuantityLimit(0, 12), 0)
  assert.equal(fabric.fabricQuantityLimit(8, null), 0)
  assert.equal(fabric.fabricQuantityError(product, skus[0], 1), null)
  assert.equal(fabric.fabricQuantityError(product, { ...skus[0], stock_qty: 20 }, 12), null)
  assert.match(fabric.fabricQuantityError(product, { ...skus[0], stock_qty: 20 }, 13), /longest continuous cut is 12 m/)
  assert.equal(fabric.fabricQuantityError(product, skus[0], 1.5), null)
  assert.match(fabric.fabricQuantityError(product, skus[0], 1.05), /0.1 m increments/)
  assert.match(fabric.fabricQuantityError({ ...product, specifications: product.specifications.filter(spec => spec.key !== 'Max continuous cut') }, skus[0], 1), /not configured/)
  assert.match(fabric.fabricQuantityError(product, { ...skus[0], stock_qty: 2 }, 3), /Only 2 m/)
  assert.equal(fabric.fabricQuantityError({ ...product, collection: 'fine-silk-ribbons' }, skus[0], 100), null)
})

test('fabric descriptions and filter slugs stay consistent', () => {
  assert.equal(fabric.fabricSkuDescription(product, skus[0]), 'Pearl White · 114 cm wide · sold by the metre')
  assert.equal(fabric.fabricFilterSlug('Crêpe de Chine'), 'crepe-de-chine')
  assert.equal(fabric.fabricFilterSlug('Bridal & Décor'), 'bridal-decor')
  assert.equal(fabric.fabricFilterSlug('19 momme'), '19-momme')
  assert.equal(fabric.fabricFilterSlug('中国红'), '中国红')
  assert.equal(fabric.fabricFilterSlug('孔雀蓝'), '孔雀蓝')
})

test('fabric colours display in English but keep their raw name and SKU link', () => {
  const chineseProduct = {
    ...product,
    id: 'chinese-product',
    slug: 'chinese-product',
    attribute_config: [{ name: 'Colour', options: ['中国红', '孔雀蓝'] }],
  }
  const chineseSkus = [
    { id: 'cn-red', colour: '中国红', colour_hex: '#C3272B', price_gbp: '14.99', stock_qty: 999, is_active: true },
    { id: 'cn-blue', colour: '孔雀蓝', colour_hex: '#0F7C8C', price_gbp: '14.99', stock_qty: 999, is_active: true },
  ]
  const view = fabric.fabricView(chineseProduct, chineseSkus)
  assert.deepEqual(view.fabric.colours.map(item => item.name), ['Classic Red', 'Peacock Blue'])
  assert.deepEqual(view.fabric.colours.map(item => item.rawName), ['中国红', '孔雀蓝'])
  assert.deepEqual(view.fabric.colours.map(item => item.skuId), ['cn-red', 'cn-blue'])
  assert.equal(fabric.fabricSkuDescription(chineseProduct, chineseSkus[0]), 'Classic Red · 114 cm wide · sold by the metre')
  assert.equal(
    fabric.fabricCartItemDescription({ unit: 'm', skuDesc: '中国红 · 114 cm wide · sold by the metre' }),
    'Classic Red · 114 cm wide · sold by the metre',
  )
  assert.equal(fabric.fabricCartItemDescription({ skuDesc: '2mm · Pearl White' }), '2mm · Pearl White')

  const products = [view]
  const options = fabric.buildFabricFilters(products)
  assert.equal(options.colours.length, 2)
  assert.deepEqual(options.colours.map(item => item.id).sort(), ['classic-red', 'peacock-blue'])
  assert.deepEqual(options.colours.map(item => item.label).sort(), ['Classic Red', 'Peacock Blue'].sort())
  assert.deepEqual(options.colours.find(item => item.id === 'classic-red').legacyIds, ['中国红', 'china-red'])
  assert.deepEqual(options.colours.find(item => item.id === 'peacock-blue').legacyIds, ['孔雀蓝'])
  assert.deepEqual(fabric.filterFabricProducts(products, { colour: '中国红' }).map(item => item.id), ['chinese-product'])
  assert.deepEqual(fabric.filterFabricProducts(products, { colour: 'classic-red' }).map(item => item.id), ['chinese-product'])
  assert.equal(fabric.fabricColourDisplayName('China Red'), 'Classic Red')
  assert.deepEqual(fabric.filterFabricProducts(products, { colour: '孔雀蓝' }).map(item => item.id), ['chinese-product'])
  assert.deepEqual(fabric.filterFabricProducts(products, { colour: 'china-red' }).map(item => item.id), ['chinese-product'])
  assert.deepEqual(fabric.filterFabricProducts(products, { colour: 'peacock-blue' }).map(item => item.id), ['chinese-product'])
})

test('fabric specs display the recorded fibre composition and care instructions', () => {
  const care = 'Professional dry cleaning recommended.'
  const rows = fabric.fabricSpecRows({
    ...product,
    specifications: [...product.specifications, { key: 'Fibre composition', value: '100% Mulberry Silk (Grade 6A)' }],
    care_instructions: care,
  })
  assert.equal(new Map(rows).get('Fibre composition'), '100% Mulberry Silk (Grade 6A)')
  assert.equal(new Map(rows).get('Care'), care)
})

test('the silk fabric colour table is complete, unique and confirmed', () => {
  assert.equal(fabric.FABRIC_COLOUR_NAMES.length, 133)
  assert.equal(new Set(fabric.FABRIC_COLOUR_NAMES.map(entry => fabric.normalizeColourName(entry.english))).size, 133)
  assert.equal(fabric.fabricColourDisplayName('中国红'), 'Classic Red')
  assert.equal(fabric.fabricColourDisplayName('孔雀蓝'), 'Peacock Blue')
  assert.equal(fabric.fabricColourDisplayName('荷粉色'), 'Lotus Pink')
  assert.equal(fabric.fabricColourDisplayName('37#'), 'Shade 37')
  assert.equal(fabric.fabricColourDisplayName('Not mapped'), 'Not mapped')
  assert.ok(fabric.FABRIC_COLOUR_NAMES.every(entry => entry.needsReview === false))
  assert.ok(fabric.FABRIC_COLOUR_NAMES.every(entry => entry.english && typeof entry.needsReview === 'boolean'))
})

test('additional supplier shades display in English without changing their selection values', () => {
  const labels = [
    ['37#杏黄色', 'Apricot Yellow'],
    ['45#深血牙', 'Deep Peach Ivory'],
    ['62#藕紫色', 'Lotus Mauve'],
  ]
  for (const [raw, name] of labels) assert.equal(fabric.fabricColourDisplayName(raw), name)
  const duplicateLabels = [
    { ...skus[0], colour: '1#珍珠白' },
    { ...skus[1], colour: '2#珍珠白' },
  ]
  const view = fabric.fabricView(product, duplicateLabels)
  assert.deepEqual(view.fabric.colours.map(({ rawName, name }) => [rawName, name]), [
    ['1#珍珠白', 'Pearl White (Shade 1)'],
    ['2#珍珠白', 'Pearl White (Shade 2)'],
  ])
  assert.equal(fabric.fabricType(withSpec('Fabric type', 'Chazi Yanhong')), 'Vivid Blossoms')
  assert.equal(fabric.fabricTypeFilterIds('Vivid Blossoms')[0], 'chazi-yanhong')
})

test('legacy and standard fabric type values resolve through the managed catalog', () => {
  assert.equal(fabric.canonicalFabricType('真丝素绉缎', TYPES), 'Crêpe Satin')
  assert.equal(fabric.canonicalFabricType('Crêpe Satin', TYPES), 'Crêpe Satin')
  assert.equal(fabric.canonicalFabricType('Silk Crepe Satin', TYPES), 'Crêpe Satin')
  assert.equal(fabric.canonicalFabricType('真丝双绉', TYPES), 'Crêpe de Chine')
  assert.equal(fabric.canonicalFabricType('Silk Chiffon', TYPES), 'Chiffon')
  assert.equal(fabric.canonicalFabricType('乔其纱', TYPES), 'Georgette')
  assert.equal(fabric.canonicalFabricType('Charmeuse', TYPES), '')
  assert.equal(fabric.canonicalFabricType('丝毛缎', TYPES), 'Silk-Wool Satin')
  assert.equal(fabric.fabricType(withSpec('Fabric type', '真丝素绉缎'), TYPES), 'Crepe Satin')
  assert.equal(fabric.fabricType(withSpec('Fabric type', 'Chazi Yanhong'), TYPES), 'Vivid Blossoms')

  const legacyProduct = {
    ...withSpec('Fabric type', '真丝素绉缎'),
    id: 'legacy-type',
    slug: 'legacy-type',
  }
  const legacy = fabric.fabricView(legacyProduct, skus, TYPES)
  const modern = fabric.fabricView(withSpec('Fabric type', 'Silk Crepe Satin'), skus, TYPES)
  assert.equal(legacy.fabric.type, 'Crepe Satin')
  assert.equal(legacy.fabric.typeId, 'crepe-satin')
  assert.equal(legacy.fabric.typeValue, 'Crêpe Satin')
  const options = fabric.buildFabricFilters([legacy, modern], TYPES)
  assert.equal(options.types.length, 1)
  assert.equal(options.types[0].id, 'crepe-satin')
  assert.equal(options.types[0].label, 'Crepe Satin')
  assert.equal(options.types[0].count, 2)
  assert.ok(options.types[0].legacyIds.includes('真丝素绉缎'))
  assert.ok(options.types[0].legacyIds.includes('silk-crepe-satin'))
  assert.deepEqual(fabric.filterFabricProducts([legacy, modern], { type: '真丝素绉缎' }, TYPES).map(item => item.id),
    ['legacy-type', 'fabric-product'])
  assert.deepEqual(fabric.filterFabricProducts([legacy, modern], { type: 'crepe-satin' }, TYPES).map(item => item.id),
    ['legacy-type', 'fabric-product'])
  assert.deepEqual(fabric.filterFabricProducts([legacy, modern], { type: 'silk-crepe-satin' }, TYPES), [])

  // Renaming a managed type only changes its visible labels; stored value and slug stay stable.
  const renamed = TYPES.map(type => type.slug === 'crepe-satin'
    ? { ...type, nameZh: '真丝缎改名', nameEn: 'Relabelled Crepe Satin' }
    : type)
  const renamedView = fabric.fabricView(withSpec('Fabric type', 'Crêpe Satin'), skus, renamed)
  assert.equal(renamedView.fabric.type, 'Relabelled Crepe Satin')
  assert.equal(renamedView.fabric.typeId, 'crepe-satin')
  assert.equal(renamedView.fabric.typeValue, 'Crêpe Satin')
  assert.equal(fabric.canonicalFabricType('Crêpe Satin', renamed), 'Crêpe Satin')
})

test('collection fabric filters list concrete managed types in admin order', () => {
  const selected = ['Double Georgette', 'Crêpe Satin', 'Chiffon', 'Crêpe de Chine', 'Silk-Wool Satin', 'Georgette', 'Organza', 'Phoenix & Peony Jacquard Organza']
  const products = selected.map(type => typedProduct(type))
  const options = fabric.buildFabricFilters(products, TYPES)
  assert.deepEqual(options.types.map(item => `${item.id}:${item.count}`), [
    'crepe-satin:1', 'crepe-de-chine:1', 'chiffon:1', 'georgette:1', 'organza:1',
    'silk-wool-satin:1', 'double-georgette:1', 'phoenix-peony-jacquard-organza:1',
  ])
  assert.equal(options.types.find(item => item.id === 'double-georgette').label, 'Double Georgette')
  assert.ok(!options.types.some(item => item.id === 'satin'))
  assert.ok(!options.types.some(item => item.id === 'twill'))

  // Inactive types are not offered in the storefront filter.
  const inactiveChiffon = TYPES.map(type => type.slug === 'chiffon' ? { ...type, isActive: false } : type)
  const activeOptions = fabric.buildFabricFilters(products, inactiveChiffon)
  assert.ok(!activeOptions.types.some(item => item.id === 'chiffon'))
  assert.equal(activeOptions.types.length, 7)

  // Any unknown type still has its own entry rather than being folded into another type.
  const unknownProduct = typedProduct('Charmeuse', { id: 'charmeuse' })
  const withUnknown = fabric.buildFabricFilters([...products, unknownProduct], TYPES)
  assert.equal(withUnknown.types.find(item => item.id === 'charmeuse').count, 1)

  // Cards and the product page keep the specific type, not a family label.
  const specific = products.find(item => item.fabric.type === 'Double Georgette')
  assert.equal(specific.fabric.type, 'Double Georgette')
  assert.deepEqual(
    fabric.fabricSpecRows(specific).find(([label]) => label === 'Fabric type'),
    ['Fabric type', 'Double Georgette'],
  )
  const cardSource = fs.readFileSync(path.join(__dirname, '..', 'components', 'fabric', 'FabricCollectionClient.jsx'), 'utf8')
  assert.match(cardSource, /\{product\.fabric\.type\}/)
})

test('old fabric type links resolve to concrete types and retired satin/twill links stay hidden', () => {
  const products = [
    typedProduct('Georgette', { id: 'georgette' }),
    typedProduct('Double Georgette', { id: 'double-georgette' }),
    typedProduct('Heavy Georgette', { id: 'heavy-georgette' }),
    typedProduct('Crêpe Satin', { id: 'crepe-satin' }),
    typedProduct('Silk-Wool Satin', { id: 'silk-wool-satin' }),
    typedProduct('Silk Twill', { id: 'silk-twill' }),
    typedProduct('Silk-Wool Twill', { id: 'silk-wool-twill' }),
    typedProduct('Chiffon', { id: 'chiffon' }),
    typedProduct('Chazi Yanhong', { id: 'chazi' }),
  ]
  assert.equal(fabric.fabricTypeFilterIds('Double Georgette', TYPES)[0], 'double-georgette')
  assert.equal(fabric.fabricTypeFilterIds('乔其纱', TYPES)[0], 'georgette')
  assert.equal(fabric.fabricTypeFilterIds('Silk Crepe Satin', TYPES)[0], 'crepe-satin')
  assert.equal(fabric.fabricTypeFilterIds('Silk Chiffon', TYPES)[0], 'chiffon')
  assert.equal(fabric.fabricTypeFilterIds('Charmeuse', TYPES)[0], 'charmeuse')

  assert.deepEqual(fabric.filterFabricProducts(products, { type: 'double-georgette' }, TYPES).map(item => item.id),
    ['double-georgette'])
  assert.deepEqual(fabric.filterFabricProducts(products, { type: 'georgette' }, TYPES).map(item => item.id),
    ['georgette'])
  assert.deepEqual(fabric.filterFabricProducts(products, { type: 'satin' }, TYPES).map(item => item.id),
    ['crepe-satin', 'silk-wool-satin'])
  assert.deepEqual(fabric.filterFabricProducts(products, { type: 'twill' }, TYPES).map(item => item.id),
    ['silk-twill', 'silk-wool-twill'])

  const options = fabric.buildFabricFilters(products, TYPES)
  const parsed = { type: 'double-georgette', use: '', weight: '', width: '', colour: '' }
  assert.deepEqual(fabric.parseFabricFilters({ type: ['double-georgette', 'chiffon'], width: 'bogus' }, options), parsed)
  assert.deepEqual(fabric.parseFabricFilters(new URLSearchParams('type=double-georgette&type=chiffon&width=bogus'), options), parsed)
  assert.equal(fabric.parseFabricFilters({ type: 'silk-crepe-satin' }, options).type, 'crepe-satin')
  assert.equal(fabric.parseFabricFilters({ type: 'vivid-blossoms' }, options).type, 'chazi-yanhong')
  assert.equal(fabric.parseFabricFilters({ type: 'satin' }, options).type, 'satin')
  assert.equal(options.types.find(item => item.id === 'double-georgette').count, 1)
  assert.equal(options.types.find(item => item.id === 'crepe-satin').label, 'Crepe Satin')
})

test('concrete fabric type filters combine with weight, colour and use filters', () => {
  const products = [
    typedProduct('Georgette', { id: 'light-georgette', weight: '6 momme', colour: '中国红' }),
    typedProduct('Double Georgette', { id: 'medium-double-georgette', weight: '16 momme' }),
    typedProduct('Silk-Wool Heavy Georgette', { id: 'heavy-georgette', weight: '22 momme' }),
    typedProduct('Crêpe Satin', { id: 'satin', weight: '19 momme', colour: '荷粉色' }),
    typedProduct('Charmeuse', { id: 'charmeuse', weight: '19 momme' }),
    typedProduct('Chiffon', { id: 'chiffon', weight: '6 momme' }),
    typedProduct('Crêpe de Chine', { id: 'crepe-de-chine', weight: '16 momme' }),
  ]
  const options = fabric.buildFabricFilters(products, TYPES)
  assert.equal(options.types.find(item => item.id === 'georgette').count, 1)
  assert.equal(options.types.find(item => item.id === 'double-georgette').count, 1)
  assert.equal(options.types.find(item => item.id === 'silk-wool-heavy-georgette').count, 1)
  assert.equal(options.types.find(item => item.id === 'crepe-satin').count, 1)
  assert.equal(options.types.find(item => item.id === 'charmeuse').count, 1)
  assert.deepEqual(
    fabric.filterFabricProducts(products, { type: 'georgette', weight: 'lightweight' }, TYPES).map(item => item.id),
    ['light-georgette'],
  )
  assert.deepEqual(
    fabric.filterFabricProducts(products, { type: 'double-georgette', weight: 'medium' }, TYPES).map(item => item.id),
    ['medium-double-georgette'],
  )
  assert.deepEqual(
    fabric.filterFabricProducts(products, { type: 'silk-wool-heavy-georgette', weight: 'heavier' }, TYPES).map(item => item.id),
    ['heavy-georgette'],
  )
  // Retired family link: ?type=satin still combines with the other filters.
  assert.deepEqual(
    fabric.filterFabricProducts(products, { type: 'satin', weight: 'medium', colour: 'lotus-pink' }, TYPES).map(item => item.id),
    ['satin'],
  )
  assert.deepEqual(
    fabric.filterFabricProducts(products, { type: 'satin', use: 'bridal-decor' }, TYPES).map(item => item.id),
    ['satin'],
  )
  assert.deepEqual(fabric.filterFabricProducts(products, { type: 'satin', colour: 'china-red' }, TYPES), [])
  // Charmeuse keeps its own entry and is not merged into Satin.
  assert.deepEqual(fabric.filterFabricProducts(products, { type: 'charmeuse' }, TYPES).map(item => item.id), ['charmeuse'])
  assert.deepEqual(fabric.filterFabricProducts(products, { type: 'chiffon' }, TYPES).map(item => item.id), ['chiffon'])
  assert.deepEqual(fabric.filterFabricProducts(products, { type: 'crepe-de-chine' }, TYPES).map(item => item.id), ['crepe-de-chine'])
})

test('catalogue-only fabrics are discoverable by width and colour without a sale SKU', () => {
  const listing = {
    ...product,
    specifications: [
      ...product.specifications.slice(0, 3),
      { key: 'Catalogue only', value: 'Yes' },
      { key: 'Catalogue price per metre (GBP)', value: '21.99' },
    ],
    attribute_config: [{ name: 'Colour', options: [{ value: '03#特黑色' }, { value: '1639#' }] }],
  }
  const preparedSku = { id: 'catalogue-black', colour: '03#特黑色', price_gbp: 0, stock_qty: 0, is_active: false }
  const view = fabric.fabricView(listing, [preparedSku])
  assert.equal(view.fabric.catalogueOnly, true)
  assert.equal(view.fabric.cataloguePrice, 21.99)
  assert.equal(view.fabric.priceFrom, 0)
  assert.deepEqual(view.fabric.colours.map(({ rawName, skuId, hex }) => [rawName, skuId, hex]), [
    ['03#特黑色', undefined, null], ['1639#', undefined, null],
  ])
  const filters = fabric.buildFabricFilters([view])
  assert.equal(filters.widths[0].id, '114-cm')
  assert.deepEqual(fabric.filterFabricProducts([view], { width: '114-cm', colour: filters.colours[0].id }), [view])
  assert.deepEqual(fabric.filterFabricProducts([view], { width: '140-cm' }), [])
  assert.deepEqual(fabric.fabricPublishErrors(listing, [preparedSku], TYPES), [])
  assert.ok(fabric.fabricPublishErrors(listing, [{ ...preparedSku, is_active: true, price_gbp: 20 }], TYPES).some(field => field.includes('最大连续裁剪')))
  assert.equal(fabric.fabricView(product, [preparedSku]).fabric.colours.length, 0)
  const orderable = fabric.fabricView(listing, [{ ...preparedSku, is_active: true, price_gbp: 28 }])
  assert.equal(orderable.fabric.cataloguePrice, 0)
  assert.equal(orderable.fabric.priceFrom, 28)
})

test('publishing an unrecognised fabric type asks for a managed type', () => {
  assert.match(fabric.fabricPublishErrors(withSpec('Fabric type', 'Charmeuse'), skus, TYPES)[0], /无法识别/)
  assert.deepEqual(fabric.fabricPublishErrors(withSpec('Fabric type', 'Silk Crepe Satin'), skus, TYPES), [])
  assert.deepEqual(fabric.fabricPublishErrors(withSpec('Fabric type', '真丝素绉缎'), skus, TYPES), [])
  assert.equal(fabric.fabricType(withSpec('Fabric type', '真丝素绉缎'), TYPES), 'Crepe Satin')
  assert.deepEqual(
    fabric.normalizeFabricSpecifications([{ key: '面料类型', value: '真丝双绉' }], TYPES),
    [{ key: 'Fabric type', value: 'Crêpe de Chine' }],
  )
  assert.deepEqual(
    fabric.normalizeFabricSpecifications([{ key: 'Fabric type', value: 'Charmeuse' }], TYPES),
    [{ key: 'Fabric type', value: 'Charmeuse' }],
  )
})

test('weight filters only list tiers represented by public products', () => {
  const onlyMedium = [fabric.fabricView(withSpec('Weight', '16 momme'), skus)]
  const options = fabric.buildFabricFilters(onlyMedium)
  assert.deepEqual(options.weights.map(item => item.id), ['medium'])
  assert.deepEqual(options.weights.map(item => item.count), [1])
  assert.deepEqual(fabric.filterFabricProducts(onlyMedium, { weight: 'lightweight' }), [])
  assert.deepEqual(fabric.filterFabricProducts(onlyMedium, { weight: 'medium' }).map(item => item.id), ['fabric-product'])
})

test('the admin fabric type field renders a bilingual managed dropdown', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'admin', 'pages', 'products', 'ProductSpecificationsCard.jsx'), 'utf8')
  assert.match(source, /fabricTypes/)
  assert.match(source, /nameZh.*nameEn/)
  assert.match(source, /<Select/)
  assert.match(source, /canonicalFabricType/)
  assert.doesNotMatch(source, /FABRIC_TYPE_OPTIONS/)
})

test('momme parsing rejects ranges, approximations and unrelated units', () => {
  for (const value of ['19', '19 momme', '19momme', '19 姆米', '19.5 momme']) {
    assert.ok(fabric.parseFabricMomme(value) > 0, value)
  }
  for (const value of ['19 mm', 'about 19 momme', '19–20 momme', '19 momme approx', '0', '-19', '', null, '19g']) {
    assert.equal(fabric.parseFabricMomme(value), null, String(value))
  }
  assert.equal(fabric.fabricMomme(product), 16)
})

test('weight groups partition every valid momme exactly once at 12 and 20', () => {
  const group = value => fabric.fabricWeightGroup(value)?.id || null
  assert.equal(group(0.5), 'lightweight')
  assert.equal(group(6), 'lightweight')
  assert.equal(group(11.99), 'lightweight')
  assert.equal(group(12), 'medium')
  assert.equal(group(16), 'medium')
  assert.equal(group(19), 'medium')
  assert.equal(group(20), 'medium')
  assert.equal(group(20.01), 'heavier')
  assert.equal(group(21), 'heavier')
  assert.equal(group(22), 'heavier')
  assert.equal(group(30), 'heavier')
  for (const value of [0, -1, null, undefined, NaN, Infinity, '19']) assert.equal(group(value), null, String(value))
  for (let value = 0.5; value <= 30; value += 0.5) {
    const matches = fabric.FABRIC_WEIGHT_GROUPS.filter(item => {
      if (item.maxExclusive != null && value < item.maxExclusive) return true
      if (item.minInclusive != null && value >= item.minInclusive && value <= item.maxInclusive) return true
      if (item.minExclusive != null && value > item.minExclusive) return true
      return false
    })
    assert.equal(matches.length, 1, `momme ${value}`)
  }
  assert.deepEqual(fabric.FABRIC_WEIGHT_GROUPS.map(item => item.label), ['Lightweight', 'Medium', 'Heavier'])
  assert.deepEqual(fabric.FABRIC_WEIGHT_GROUPS.map(item => item.range), ['Under 12 momme', '12–20 momme', 'Over 20 momme'])
})

test('fabric filters use weight groups and do not classify invalid weights', () => {
  const second = {
    ...product,
    id: 'second',
    slug: '19-momme-silk-charmeuse',
    name: '19 Momme Silk Charmeuse',
    specifications: [
      { key: 'Fabric type', value: 'Charmeuse' },
      { key: 'Weight', value: '19 momme' },
      { key: 'Width', value: '114 cm' },
      { key: 'Use', value: 'Dresses, Home' },
      { key: 'Max continuous cut', value: '20 m' },
      { key: 'Weave', value: 'Satin weave' },
    ],
  }
  const light = {
    ...product,
    id: 'light',
    slug: '6-momme-silk-chiffon',
    name: '6 Momme Silk Chiffon',
    specifications: [
      { key: 'Fabric type', value: 'Chiffon' },
      { key: 'Weight', value: '6 momme' },
      { key: 'Width', value: '114 cm' },
      { key: 'Use', value: 'Dresses, Bridal & Décor' },
      { key: 'Max continuous cut', value: '15 m' },
      { key: 'Weave', value: 'Plain weave' },
    ],
  }
  const heavy = {
    ...product,
    id: 'heavy',
    slug: '22-momme-silk-charmeuse',
    name: '22 Momme Silk Charmeuse',
    specifications: [
      { key: 'Fabric type', value: 'Charmeuse' },
      { key: 'Weight', value: '22 momme' },
      { key: 'Width', value: '114 cm' },
      { key: 'Use', value: 'Bridal & Décor, Home' },
      { key: 'Max continuous cut', value: '8 m' },
      { key: 'Weave', value: 'Satin weave' },
    ],
  }
  const invalidWeight = {
    ...heavy,
    id: 'invalid-weight',
    slug: 'unknown-weight',
    name: 'Unknown Weight Charmeuse',
    specifications: heavy.specifications.map(spec => {
      if (spec.key === 'Weight') return { ...spec, value: 'about 22 momme' }
      if (spec.key === 'Use') return { ...spec, value: 'Home' }
      return spec
    }),
  }
  const products = [
    fabric.fabricView(product, skus),
    fabric.fabricView(second, [{ id: 'sku-lotus', colour: 'Lotus Pink', colour_hex: '#D9B6B3', price_gbp: '38.00', stock_qty: 10, is_active: true }]),
    fabric.fabricView(light, [{ id: 'sku-chiffon', colour: 'Pearl White', colour_hex: '#EFE7D9', price_gbp: '16.00', stock_qty: 20, is_active: true }]),
    fabric.fabricView(heavy, [{ id: 'sku-heavy', colour: 'Oyster', colour_hex: '#C9BCA8', price_gbp: '45.00', stock_qty: 3, is_active: true }]),
    fabric.fabricView(invalidWeight, [{ id: 'sku-invalid', colour: 'Oyster', colour_hex: '#C9BCA8', price_gbp: '20.00', stock_qty: 3, is_active: true }]),
  ]
  const options = fabric.buildFabricFilters(products)
  assert.deepEqual(options.types.map(item => item.label), ['Charmeuse', 'Chiffon', 'Crepe de Chine'])
  assert.deepEqual(options.uses.map(item => item.label), ['Bridal & Décor', 'Dresses', 'Home'])
  assert.deepEqual(options.weights.map(item => item.label), ['Lightweight', 'Medium', 'Heavier'])
  assert.deepEqual(options.weights.map(item => item.count), [1, 2, 1])
  assert.deepEqual(options.colours.map(item => item.label), ['Lotus Pink', 'Oyster', 'Pearl White'])
  assert.deepEqual(fabric.filterFabricProducts(products, { type: 'crepe-de-chine' }).map(item => item.id), ['fabric-product'])
  assert.deepEqual(fabric.filterFabricProducts(products, { use: 'bridal-decor' }).map(item => item.id), ['fabric-product', 'light', 'heavy'])
  assert.deepEqual(fabric.filterFabricProducts(products, { weight: 'lightweight' }).map(item => item.id), ['light'])
  assert.deepEqual(fabric.filterFabricProducts(products, { weight: 'medium' }).map(item => item.id), ['fabric-product', 'second'])
  assert.deepEqual(fabric.filterFabricProducts(products, { weight: 'heavier' }).map(item => item.id), ['heavy'])
  assert.deepEqual(fabric.filterFabricProducts(products, { weight: 'medium', colour: 'lotus-pink' }).map(item => item.id), ['second'])
  assert.deepEqual(fabric.filterFabricProducts(products, { type: 'charmeuse', weight: 'heavier' }).map(item => item.id), ['heavy'])
})

test('fabric skus follow the configured colour order, not database row order', () => {
  const numericProduct = {
    ...product,
    attribute_config: [{ name: 'Colour', options: ['1#', '2#', '10#', '11#', '100#'] }],
  }
  const unordered = ['100#', '10#', '2#', '11#', '1#'].map((colour, index) => ({
    id: `sku-${index}`, colour, colour_hex: '#D4C5B0', price_gbp: '14.99', stock_qty: 999, is_active: true,
  }))
  assert.deepEqual(
    fabric.orderFabricSkus(numericProduct, unordered).map(sku => sku.colour),
    ['1#', '2#', '10#', '11#', '100#'],
  )
  const view = fabric.fabricView(numericProduct, fabric.orderFabricSkus(numericProduct, unordered))
  assert.deepEqual(view.fabric.colours.map(colour => colour.name), ['1#', '2#', '10#', '11#', '100#'])
})

test('fabric colour filters sort numeric labels naturally', () => {
  const numericProduct = {
    ...product,
    id: 'numeric-product',
    slug: 'numeric-product',
    attribute_config: [{ name: 'Colour', options: ['1#', '2#', '10#', '11#', '100#'] }],
  }
  const numericSkus = ['100#', '10#', '2#', '11#', '1#'].map((colour, index) => ({
    id: `numeric-sku-${index}`, colour, colour_hex: '#D4C5B0', price_gbp: '14.99', stock_qty: 999, is_active: true,
  }))
  const options = fabric.buildFabricFilters([fabric.fabricView(numericProduct, numericSkus)])
  assert.deepEqual(options.colours.map(colour => colour.label), ['1#', '2#', '10#', '11#', '100#'])
})

test('fabric publish validation reports every missing field and sellable SKU failure', () => {
  assert.deepEqual(fabric.fabricPublishErrors(product, skus, TYPES), [])
  assert.deepEqual(fabric.fabricPublishErrors({ ...product, specifications: [] }, skus, TYPES), [
    '面料品类 Fabric type（请选择目录中的标准类型）',
    '姆米 Weight（例如 19 momme）',
    '门幅 Width',
    '最大连续裁剪 Max continuous cut（正整数米，例如 5 或 5 m）',
  ])
  const withoutType = {
    ...product,
    specifications: product.specifications.filter(spec => spec.key !== 'Fabric type'),
  }
  assert.equal(fabric.fabricType(withoutType), 'Silk fabric', 'display fallback stays for rendering')
  assert.match(fabric.fabricPublishErrors(withoutType, skus, TYPES)[0], /Fabric type/)
  assert.match(fabric.fabricPublishErrors(withSpec('Fabric type', ' '), skus, TYPES)[0], /Fabric type/)
  assert.match(fabric.fabricPublishErrors(withSpec('Max continuous cut', '-5 m'), skus, TYPES)[0], /最大连续裁剪/)
  assert.match(fabric.fabricPublishErrors(withSpec('Weight', '19 mm'), skus, TYPES)[0], /姆米/)
  assert.match(fabric.fabricPublishErrors(product, [], TYPES).at(-1), /至少一个启用的颜色 SKU/)
  assert.match(fabric.fabricPublishErrors(product, [{ ...skus[0], is_active: false }], TYPES).at(-1), /至少一个启用的颜色 SKU/)
  assert.match(fabric.fabricPublishErrors(product, [{ ...skus[0], colour: '默认' }], TYPES).at(-1), /至少一个启用的颜色 SKU/)
  assert.match(fabric.fabricPublishErrors(product, [{ ...skus[0], price_gbp: '0' }], TYPES).at(-1), /至少一个启用的颜色 SKU/)
  assert.deepEqual(fabric.fabricPublishErrors(product, [{ ...skus[0], stock_qty: 0 }], TYPES), [])
  assert.deepEqual(fabric.fabricPublishErrors(product, [{ ...skus[0], stock_qty: 0, price_gbp: '28.00' }], TYPES), [])
})

test('fabric draft normalization only fills blank price and stock with zero', () => {
  const normalized = fabric.normalizeFabricDraftSkus([
    { id: 'blank', price_gbp: '', stock_qty: ' ' },
    { id: 'null', price_gbp: null, stock_qty: null },
    { id: 'kept', price_gbp: '28.00', stock_qty: 4, colour: 'Oyster' },
  ])
  assert.equal(normalized[0].price_gbp, 0)
  assert.equal(normalized[0].stock_qty, 0)
  assert.equal(normalized[1].price_gbp, 0)
  assert.equal(normalized[1].stock_qty, 0)
  assert.equal(normalized[2].price_gbp, '28.00')
  assert.equal(normalized[2].stock_qty, 4)
  assert.equal(normalized[2].colour, 'Oyster')
})

test('the admin fabric draft starts inactive with the required specification keys', () => {
  const draft = fabric.fabricDraftTemplate()
  assert.equal(draft.collection, 'silk-fabric')
  assert.equal(draft.active, false)
  assert.deepEqual(draft.attributeConfig[0].options, [{ value: '', image: '' }])
  assert.deepEqual(draft.specifications.map(spec => spec.key), [
    'Fabric type', 'Weight', 'Width', 'Use', 'Max continuous cut', 'Weave',
  ])
  assert.ok(fabric.fabricSpecRows(product).some(([label, value]) => label === 'Max continuous cut' && value === '12 m'))
})

test('fabric only enters navigation and footer when an active fabric collection is available', () => {
  const navSource = fs.readFileSync(path.join(__dirname, '..', 'lib', 'storefront-nav.js'), 'utf8')
    .replace(/^import .*$/gm, '')
    .replace(/^export /gm, '')
  const { COLLECTIONS } = require('../lib/collections.js')
  const nav = new Function('COLLECTIONS', `${navSource};return {shopGroupsFor,footerShopLinksFor}`)(COLLECTIONS)
  assert.equal(nav.shopGroupsFor(false).length, 3)
  assert.equal(nav.shopGroupsFor(true).length, 4)
  assert.equal(nav.shopGroupsFor(true)[1].href, '/collections/silk-fabric')
  assert.ok(nav.footerShopLinksFor(false).every(link => !link.href.includes('silk-fabric')))
  assert.ok(nav.footerShopLinksFor(true).some(link => link.href === '/collections/silk-fabric'))
})

test('fabric collection cards keep filter behaviour without serializing SKU or gallery details', () => {
  const fullProduct = { ...product, description: 'detail-only', images: ['/cover.jpg', '/gallery.jpg'] }
  const variants = skus.map(sku => ({ ...sku, images: ['/variant.jpg'] }))
  const full = fabric.fabricView(fullProduct, variants)
  const card = fabric.fabricCollectionCard(fullProduct, variants)
  const options = fabric.buildFabricFilters([card])
  assert.deepEqual(options, fabric.buildFabricFilters([full]))
  assert.equal(card.fabric.priceFrom, full.fabric.priceFrom)
  assert.equal(card.fabric.image, '/cover.jpg')
  assert.doesNotMatch(JSON.stringify(card), /detail-only|gallery\.jpg|variant\.jpg|skuId|stockTotal/)

  const compact = fabric.compactFabricCard(card)
  assert.equal(compact.fabric.colourCount, card.fabric.colours.length)
  assert.equal(compact.fabric.colours, undefined)
  assert.doesNotMatch(JSON.stringify(compact), /rawName/)
  const firstColourId = options.colours[0]?.id
  if (firstColourId) {
    assert.equal(fabric.filterFabricProducts([compact], { colour: firstColourId }).length, 1)
    assert.equal(fabric.filterFabricProducts([compact], { colour: 'nonexistent-colour' }).length, 0)
  }
})

test('fabric collection filters render as buttons instead of crawlable query links while preserving static type links', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'components', 'fabric', 'FabricCollectionClient.jsx'), 'utf8')
  assert.doesNotMatch(source, /filterHref/)
  assert.doesNotMatch(source, /<Link[^>]*\?(?:type|use|weight)=/)
  assert.match(source, /<button[^>]*onClick=\{\(\) => choose\('type', type\.id\)\}/)
  assert.match(source, /<button[^>]*onClick=\{\(\) => choose\('use', use\.id\)\}/)
  assert.match(source, /<button[^>]*onClick=\{\(\) => choose\('weight', weight\.id\)\}/)
  assert.match(source, /typePages\.map\(page => <Link[^>]*href=\{typeHref\(page\.path\)\}/)
})
