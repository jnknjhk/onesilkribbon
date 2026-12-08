const { storefrontCopy } = require('../lib/storefront-copy.js')
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const source = fs.readFileSync(path.join(__dirname, '..', 'lib', 'fabric.js'), 'utf8')
  .replace(/^import .*$/gm, '')
  .replace(/^export /gm, '')
const fabric = new Function('storefrontCopy', `${source};return {
  FABRIC_COLLECTION,FABRIC_WEIGHT_GROUPS,FABRIC_TYPE_OPTIONS,FABRIC_TYPE_UNCERTAIN,FABRIC_COLOUR_NAMES,
  FABRIC_TYPE_GROUPS,fabricTypeGroup,
  fabricView,fabricCollectionCard,fabricQuantityError,fabricQuantityLimit,
  fabricSkuDescription,fabricFilterSlug,buildFabricFilters,filterFabricProducts,parseFabricFilters,fabricDraftTemplate,
  fabricSpecRows,fabricType,fabricWeight,fabricWidth,fabricUses,fabricMaxCutM,parseFabricMaxCut,
  fabricMomme,parseFabricMomme,fabricWeightGroup,fabricPublishErrors,normalizeFabricDraftSkus,
  orderFabricSkus,canonicalFabricType,fabricTypeDisplay,fabricTypeFilterIds,normalizeFabricSpecifications,
  fabricColourDisplayName,fabricColourNameDuplicates,fabricCartItemDescription,fabricGreigeContactRequired
}`)(storefrontCopy)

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
  assert.deepEqual(fabric.fabricColourNameDuplicates(), [])
  assert.equal(new Set(fabric.FABRIC_COLOUR_NAMES.map(entry => entry.english.toLowerCase())).size, 133)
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

test('legacy and standard fabric type values collapse to one filter type', () => {
  assert.equal(fabric.canonicalFabricType('真丝素绉缎'), 'Crêpe Satin')
  assert.equal(fabric.canonicalFabricType('Crêpe Satin'), 'Crêpe Satin')
  assert.equal(fabric.canonicalFabricType('Silk Crepe Satin'), 'Crêpe Satin')
  assert.equal(fabric.canonicalFabricType('真丝双绉'), 'Crêpe de Chine')
  assert.equal(fabric.canonicalFabricType('Silk Chiffon'), 'Chiffon')
  assert.equal(fabric.canonicalFabricType('乔其纱'), 'Georgette')
  assert.equal(fabric.canonicalFabricType('Charmeuse'), '')
  assert.deepEqual(fabric.FABRIC_TYPE_UNCERTAIN, ['Charmeuse', 'Silk Charmeuse', '真丝缎面', '缎面'])
  assert.deepEqual(fabric.FABRIC_TYPE_OPTIONS.slice(0, 4).map(option => option.value),
    ['Crêpe Satin', 'Crêpe de Chine', 'Chiffon', 'Georgette'])
  assert.equal(fabric.FABRIC_TYPE_OPTIONS.length, 24)
  assert.equal(fabric.canonicalFabricType('丝毛缎'), 'Silk-Wool Satin')
  assert.ok(fabric.FABRIC_TYPE_OPTIONS.every(option =>
    /[一-鿿]/.test(option.label) && option.label.includes(option.value)))

  const legacyProduct = {
    ...withSpec('Fabric type', '真丝素绉缎'),
    id: 'legacy-type',
    slug: 'legacy-type',
  }
  const legacy = fabric.fabricView(legacyProduct, skus)
  const modern = fabric.fabricView(withSpec('Fabric type', 'Silk Crepe Satin'), skus)
  const options = fabric.buildFabricFilters([legacy, modern])
  assert.equal(options.types.length, 1)
  assert.equal(options.types[0].id, 'satin')
  assert.equal(options.types[0].label, 'Satin')
  assert.equal(options.types[0].count, 2)
  assert.ok(options.types[0].legacyIds.includes('真丝素绉缎'))
  assert.ok(options.types[0].legacyIds.includes('crepe-satin'))
  assert.deepEqual(fabric.filterFabricProducts([legacy, modern], { type: '真丝素绉缎' }).map(item => item.id),
    ['legacy-type', 'fabric-product'])
  assert.deepEqual(fabric.filterFabricProducts([legacy, modern], { type: 'silk-crepe-satin' }).map(item => item.id),
    ['legacy-type', 'fabric-product'])
  assert.equal(fabric.fabricType(legacyProduct), 'Crepe Satin')
})

test('collection fabric filters group related types into English families', () => {
  const georgetteTypes = [
    'Georgette',
    'Double Georgette',
    'Heavy Georgette',
    'Crinkled Georgette',
    'Stretch Double Georgette',
    'Silk-Wool Heavy Georgette',
  ]
  const satinTypes = [
    'Crêpe Satin',
    'Snag-Resistant Crêpe Satin',
    'Double-Faced Satin',
    'Pearl Satin',
    'Stretch Satin',
    'Silk-Wool Satin',
  ]
  const organzaTypes = ['Organza', 'Phoenix & Peony Jacquard Organza']
  const habotaiTypes = ['Habotai', 'Silk-Cotton Habotai']
  const twillTypes = ['Silk Twill', 'Silk-Wool Twill']
  const groups = { georgette: georgetteTypes, satin: satinTypes, organza: organzaTypes, habotai: habotaiTypes, twill: twillTypes }
  const products = [
    ...georgetteTypes.map(type => typedProduct(type)),
    ...satinTypes.map(type => typedProduct(type)),
    ...organzaTypes.map(type => typedProduct(type)),
    ...habotaiTypes.map(type => typedProduct(type)),
    ...twillTypes.map(type => typedProduct(type)),
    typedProduct('Chiffon'),
    typedProduct('Crêpe de Chine'),
  ]
  const options = fabric.buildFabricFilters(products)
  const byId = new Map(options.types.map(item => [item.id, item]))
  assert.deepEqual([...byId.keys()].sort(), ['chiffon', 'crepe-de-chine', 'georgette', 'habotai', 'organza', 'satin', 'twill'])
  assert.deepEqual(options.types.map(item => item.label),
    ['Chiffon', 'Crepe de Chine', 'Georgette', 'Habotai', 'Organza', 'Satin', 'Twill'])
  for (const [id, types] of Object.entries(groups)) {
    const group = fabric.FABRIC_TYPE_GROUPS.find(item => item.id === id)
    assert.equal(byId.get(id).label, group.label, id)
    assert.equal(byId.get(id).count, types.length, id)
    for (const type of types) {
      const slug = fabric.fabricFilterSlug(type)
      assert.ok([byId.get(id).id, ...byId.get(id).legacyIds].includes(slug), `${id}: ${type}`)
    }
  }
  assert.equal(byId.get('chiffon').count, 1)
  assert.equal(byId.get('crepe-de-chine').count, 1)
  assert.ok(fabric.FABRIC_TYPE_GROUPS.every(group => !/[一-鿿]/.test(group.label)))
  assert.equal(fabric.fabricTypeGroup('Double Georgette').id, 'georgette')
  assert.equal(fabric.fabricTypeGroup('Crêpe Satin').id, 'satin')
  assert.equal(fabric.fabricTypeGroup('Chiffon'), null)
  assert.equal(fabric.fabricTypeGroup('Crêpe de Chine'), null)
  assert.equal(fabric.fabricTypeGroup('Charmeuse'), null)

  // A family with no public cloth is not offered.
  const onlyChiffon = fabric.buildFabricFilters([typedProduct('Chiffon')])
  assert.deepEqual(onlyChiffon.types.map(item => item.id), ['chiffon'])

  // Cards and the product page keep the specific type, not the family label.
  const specific = products.find(item => item.fabric.type === 'Double Georgette')
  assert.equal(specific.fabric.type, 'Double Georgette')
  assert.deepEqual(
    fabric.fabricSpecRows(specific).find(([label]) => label === 'Fabric type'),
    ['Fabric type', 'Double Georgette'],
  )
  const cardSource = fs.readFileSync(path.join(__dirname, '..', 'components', 'fabric', 'FabricCollectionClient.jsx'), 'utf8')
  assert.match(cardSource, /\{product\.fabric\.type\}/)
})

test('old fabric type links open the whole family and new links use the family id', () => {
  const products = [
    typedProduct('Georgette', { id: 'georgette' }),
    typedProduct('Double Georgette', { id: 'double-georgette' }),
    typedProduct('Heavy Georgette', { id: 'heavy-georgette' }),
    typedProduct('Crêpe Satin', { id: 'crepe-satin' }),
    typedProduct('Silk-Wool Satin', { id: 'silk-wool-satin' }),
    typedProduct('Chiffon', { id: 'chiffon' }),
  ]
  assert.equal(fabric.fabricTypeFilterIds('Double Georgette')[0], 'georgette')
  assert.ok(fabric.fabricTypeFilterIds('Double Georgette').includes('double-georgette'))
  assert.ok(fabric.fabricTypeFilterIds('Heavy Georgette').includes('heavy-georgette'))
  assert.equal(fabric.fabricTypeFilterIds('乔其纱')[0], 'georgette')
  assert.equal(fabric.fabricTypeFilterIds('Silk Crepe Satin')[0], 'satin')
  assert.equal(fabric.fabricTypeFilterIds('Silk Chiffon')[0], 'chiffon')
  assert.equal(fabric.fabricTypeFilterIds('Charmeuse')[0], 'charmeuse')

  const georgetteFamily = ['georgette', 'double-georgette', 'heavy-georgette']
  for (const link of ['georgette', 'double-georgette', 'heavy-georgette', '乔其', 'silk-georgette']) {
    assert.deepEqual(fabric.filterFabricProducts(products, { type: link }).map(item => item.id), georgetteFamily, link)
  }
  assert.deepEqual(
    fabric.filterFabricProducts(products, { type: 'crepe-satin' }).map(item => item.id),
    ['crepe-satin', 'silk-wool-satin'],
  )

  const options = fabric.buildFabricFilters(products)
  const parsed = { type: 'georgette', use: '', weight: '', width: '', colour: '' }
  assert.deepEqual(fabric.parseFabricFilters({ type: ['double-georgette', 'chiffon'], width: 'bogus' }, options), parsed)
  assert.deepEqual(fabric.parseFabricFilters(new URLSearchParams('type=double-georgette&type=chiffon&width=bogus'), options), parsed)
  const georgette = options.types.find(item => item.id === 'georgette')
  assert.equal(georgette.label, 'Georgette')
  assert.equal(georgette.count, 3)
  assert.ok(georgette.legacyIds.includes('double-georgette'))
  assert.ok(georgette.legacyIds.includes('heavy-georgette'))
  assert.ok(!options.types.some(item => item.id === 'double-georgette'))
})

test('family filters combine with weight, colour and use filters', () => {
  const products = [
    typedProduct('Georgette', { id: 'light-georgette', weight: '6 momme', colour: '中国红' }),
    typedProduct('Double Georgette', { id: 'medium-double-georgette', weight: '16 momme' }),
    typedProduct('Silk-Wool Heavy Georgette', { id: 'heavy-georgette', weight: '22 momme' }),
    typedProduct('Crêpe Satin', { id: 'satin', weight: '19 momme', colour: '荷粉色' }),
    typedProduct('Charmeuse', { id: 'charmeuse', weight: '19 momme' }),
    typedProduct('Chiffon', { id: 'chiffon', weight: '6 momme' }),
    typedProduct('Crêpe de Chine', { id: 'crepe-de-chine', weight: '16 momme' }),
  ]
  const options = fabric.buildFabricFilters(products)
  assert.deepEqual(options.types.map(item => `${item.id}:${item.count}`),
    ['charmeuse:1', 'chiffon:1', 'crepe-de-chine:1', 'georgette:3', 'satin:1'])
  assert.deepEqual(
    fabric.filterFabricProducts(products, { type: 'georgette', weight: 'lightweight' }).map(item => item.id),
    ['light-georgette'],
  )
  assert.deepEqual(
    fabric.filterFabricProducts(products, { type: 'georgette', weight: 'medium' }).map(item => item.id),
    ['medium-double-georgette'],
  )
  assert.deepEqual(
    fabric.filterFabricProducts(products, { type: 'georgette', weight: 'heavier' }).map(item => item.id),
    ['heavy-georgette'],
  )
  assert.deepEqual(
    fabric.filterFabricProducts(products, { type: 'satin', weight: 'medium', colour: 'lotus-pink' }).map(item => item.id),
    ['satin'],
  )
  assert.deepEqual(
    fabric.filterFabricProducts(products, { type: 'satin', use: 'bridal-decor' }).map(item => item.id),
    ['satin'],
  )
  assert.deepEqual(fabric.filterFabricProducts(products, { type: 'satin', colour: 'china-red' }), [])
  // Charmeuse keeps its own entry and is not merged into Satin.
  assert.deepEqual(fabric.filterFabricProducts(products, { type: 'charmeuse' }).map(item => item.id), ['charmeuse'])
  assert.deepEqual(fabric.filterFabricProducts(products, { type: 'satin' }).map(item => item.id), ['satin'])
  assert.deepEqual(fabric.filterFabricProducts(products, { type: 'chiffon' }).map(item => item.id), ['chiffon'])
  assert.deepEqual(fabric.filterFabricProducts(products, { type: 'crepe-de-chine' }).map(item => item.id), ['crepe-de-chine'])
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
  assert.deepEqual(fabric.fabricPublishErrors(listing, [preparedSku]), [])
  assert.ok(fabric.fabricPublishErrors(listing, [{ ...preparedSku, is_active: true, price_gbp: 20 }]).some(field => field.includes('最大连续裁剪')))
  assert.equal(fabric.fabricView(product, [preparedSku]).fabric.colours.length, 0)
  const orderable = fabric.fabricView(listing, [{ ...preparedSku, is_active: true, price_gbp: 28 }])
  assert.equal(orderable.fabric.cataloguePrice, 0)
  assert.equal(orderable.fabric.priceFrom, 28)
})

test('publishing an unrecognised fabric type asks for a standard type', () => {
  assert.match(fabric.fabricPublishErrors(withSpec('Fabric type', 'Charmeuse'), skus)[0], /无法识别/)
  assert.deepEqual(fabric.fabricPublishErrors(withSpec('Fabric type', 'Silk Crepe Satin'), skus), [])
  assert.deepEqual(fabric.fabricPublishErrors(withSpec('Fabric type', '真丝素绉缎'), skus), [])
  assert.equal(fabric.fabricType(withSpec('Fabric type', '真丝素绉缎')), 'Crepe Satin')
  assert.deepEqual(
    fabric.normalizeFabricSpecifications([{ key: '面料类型', value: '真丝双绉' }]),
    [{ key: 'Fabric type', value: 'Crêpe de Chine' }],
  )
  assert.deepEqual(
    fabric.normalizeFabricSpecifications([{ key: 'Fabric type', value: 'Charmeuse' }]),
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

test('the admin fabric type field renders a bilingual standard dropdown', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'admin', 'pages', 'products', 'ProductSpecificationsCard.jsx'), 'utf8')
  assert.match(source, /FABRIC_TYPE_OPTIONS/)
  assert.match(source, /<Select/)
  assert.match(source, /canonicalFabricType/)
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
  assert.deepEqual(fabric.fabricPublishErrors(product, skus), [])
  assert.deepEqual(fabric.fabricPublishErrors({ ...product, specifications: [] }, skus), [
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
  assert.match(fabric.fabricPublishErrors(withoutType, skus)[0], /Fabric type/)
  assert.match(fabric.fabricPublishErrors(withSpec('Fabric type', ' '), skus)[0], /Fabric type/)
  assert.match(fabric.fabricPublishErrors(withSpec('Max continuous cut', '-5 m'), skus)[0], /最大连续裁剪/)
  assert.match(fabric.fabricPublishErrors(withSpec('Weight', '19 mm'), skus)[0], /姆米/)
  assert.match(fabric.fabricPublishErrors(product, []).at(-1), /至少一个启用的颜色 SKU/)
  assert.match(fabric.fabricPublishErrors(product, [{ ...skus[0], is_active: false }]).at(-1), /至少一个启用的颜色 SKU/)
  assert.match(fabric.fabricPublishErrors(product, [{ ...skus[0], colour: '默认' }]).at(-1), /至少一个启用的颜色 SKU/)
  assert.match(fabric.fabricPublishErrors(product, [{ ...skus[0], price_gbp: '0' }]).at(-1), /至少一个启用的颜色 SKU/)
  assert.deepEqual(fabric.fabricPublishErrors(product, [{ ...skus[0], stock_qty: 0 }]), [])
  assert.deepEqual(fabric.fabricPublishErrors(product, [{ ...skus[0], stock_qty: 0, price_gbp: '28.00' }]), [])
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
    .replace(/^export /gm, '')
  const nav = new Function(`${navSource};return {shopGroupsFor,footerShopLinksFor}`)()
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
  assert.deepEqual(fabric.buildFabricFilters([card]), fabric.buildFabricFilters([full]))
  assert.equal(card.fabric.priceFrom, full.fabric.priceFrom)
  assert.equal(card.fabric.image, '/cover.jpg')
  assert.doesNotMatch(JSON.stringify(card), /detail-only|gallery\.jpg|variant\.jpg|skuId|stockTotal/)
})
