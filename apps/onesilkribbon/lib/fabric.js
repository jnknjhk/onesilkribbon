import { storefrontCopy } from './storefront-copy.js'

// Silk fabric by the metre.
//
// A fabric product is one cloth (type, width and weight). Its SKUs are the colours.
// `price_gbp` is the price per metre, `stock_qty` is metres in stock, and the
// product specification `Max continuous cut` is the longest single cut. This
// keeps the existing product/SKU tables and cart format unchanged.
export const FABRIC_COLLECTION = 'silk-fabric'
export const FABRIC_CATALOGUE_SPEC = { key: 'Catalogue only', value: 'Yes' }
const FABRIC_CATALOGUE_PRICE_KEY = 'Catalogue price per metre (GBP)'
export const FABRIC_METRE_STEP = 0.1
export const isFabricLength = value => typeof value === 'number' && Number.isSafeInteger(value * 10)
export const addFabricLengths = (a, b) => (Math.round(a * 10) + Math.round(b * 10)) / 10

export const FABRIC_SPEC_KEYS = {
  type: 'Fabric type',
  weight: 'Weight',
  width: 'Width',
  use: 'Use',
  maxCut: 'Max continuous cut',
  weave: 'Weave',
  sheer: 'Sheer',
  drape: 'Drape',
  lustre: 'Lustre',
}

// Shared weight grouping for the browse filters. The medium range is inclusive
// at both ends, so every positive momme value has exactly one group:
//   Lightweight: < 12 momme
//   Medium:      12–20 momme
//   Heavier:     > 20 momme
// Missing or invalid weight values get no group and are never auto-classified.
export const FABRIC_WEIGHT_GROUPS = [
  {
    id: 'lightweight',
    label: 'Lightweight',
    range: 'Under 12 momme',
    maxExclusive: 12,
    note: 'Sheer, airy and best layered.',
  },
  {
    id: 'medium',
    label: 'Medium',
    range: '12–20 momme',
    minInclusive: 12,
    maxInclusive: 20,
    note: 'The everyday range: opaque enough for a blouse, fluid enough for a dress.',
  },
  {
    id: 'heavier',
    label: 'Heavier',
    range: 'Over 20 momme',
    minExclusive: 20,
    note: 'A fuller, more sculptural satin for bridal, tailoring and home.',
  },
]

const SPEC_ALIASES = {
  composition: ['fibre composition', 'fiber composition', 'fibre content', 'fiber content', 'composition', 'material'],
  type: ['fabric type', 'type', 'cloth', '面料类型', '品类'],
  weight: ['weight', 'momme', '重量'],
  width: ['width', '幅宽', '宽度'],
  use: ['use', 'uses', 'project', 'projects', '用途'],
  maxCut: ['max continuous cut', 'maximum continuous cut', 'continuous cut', 'max cut', '连续裁剪', '最大连续裁剪'],
  weave: ['weave', '织法'],
  sheer: ['sheer', '透光度'],
  drape: ['drape', '垂坠'],
  lustre: ['lustre', 'luster', '光泽'],
}

const normalizeKey = value => String(value || '')
  .normalize('NFKD')
  .replace(/[̀-ͯ]/g, '')
  .toLowerCase()
  .replace(/[：:]/g, ' ')
  .replace(/\s+/g, ' ')
  .replace(/[.,;]+$/, '')
  .trim()

const cleanText = value => typeof value === 'string' || typeof value === 'number'
  ? String(value).trim()
  : ''

// Fabric types live in the admin-managed public.fabric_types table. These
// immutable legacy spellings map old stored specifications (including every
// pre-2026-12 dropdown Chinese label) to the seeded stable values. Renaming a
// type's name_en/name_zh display labels must never change this lookup.
const LEGACY_FABRIC_TYPE_ALIASES = {
  'Crêpe Satin': ['Crêpe Satin', 'Crepe Satin', 'Silk Crêpe Satin', 'Silk Crepe Satin', '真丝素绉缎', '素绉缎'],
  'Crêpe de Chine': ['Crêpe de Chine', 'Crepe de Chine', 'Silk Crêpe de Chine', 'Silk Crepe de Chine', '真丝双绉', '双绉'],
  Chiffon: ['Chiffon', 'Silk Chiffon', '真丝雪纺', '雪纺'],
  Georgette: ['Georgette', 'Silk Georgette', '真丝乔其', '真丝乔其纱', '乔其', '乔其纱'],
  'Stretch Satin': ['Stretch Satin', '弹力缎'],
  'Stretch Double Georgette': ['Stretch Double Georgette', '弹力双乔'],
  Organza: ['Organza', '欧根纱'],
  Habotai: ['Habotai', '电力纺'],
  'Silk-Wool Twill': ['Silk-Wool Twill', '丝毛斜纹'],
  'Silk-Wool Satin': ['Silk-Wool Satin', '丝毛缎'],
  'Ghost Crêpe': ['Ghost Crêpe', 'Ghost Crepe', '鬼绉'],
  'Silk Twill': ['Silk Twill', '斜纹绸'],
  'Pearl Satin': ['Pearl Satin', '珍珠缎'],
  'Medallion Floral': ['Medallion Floral', '团花'],
  'Snag-Resistant Crêpe Satin': ['Snag-Resistant Crêpe Satin', 'Snag-Resistant Crepe Satin', '防勾丝素绉缎'],
  'Fancy Silk Voile': ['Fancy Silk Voile', '花式真丝绡'],
  'Heavy Georgette': ['Heavy Georgette', '重乔'],
  'Double-Faced Satin': ['Double-Faced Satin', '双面缎'],
  'Double Georgette': ['Double Georgette', '双乔'],
  'Crinkled Georgette': ['Crinkled Georgette', '顺纡乔其'],
  'Silk-Wool Heavy Georgette': ['Silk-Wool Heavy Georgette', '丝毛重乔'],
  'Silk-Cotton Habotai': ['Silk-Cotton Habotai', '丝棉纺'],
  'Chazi Yanhong': ['Chazi Yanhong', '丝人丝姹紫嫣红', 'Vivid Blossoms'],
  'Phoenix & Peony Jacquard Organza': ['Phoenix & Peony Jacquard Organza', '欧根纱提花凤穿牡丹'],
}

export const FABRIC_TYPE_ALIASES = LEGACY_FABRIC_TYPE_ALIASES

const LEGACY_ALIAS_LOOKUP = new Map()
for (const [value, aliases] of Object.entries(LEGACY_FABRIC_TYPE_ALIASES)) {
  for (const alias of aliases) LEGACY_ALIAS_LOOKUP.set(normalizeKey(alias), value)
}

// Retired buyer-facing family ids. They are no longer offered as filters, but
// old ?type=satin / ?type=twill links still resolve to their member types.
const LEGACY_FABRIC_TYPE_FAMILIES = {
  satin: [
    'crepe-satin', 'snag-resistant-crepe-satin', 'double-faced-satin',
    'pearl-satin', 'stretch-satin', 'silk-wool-satin',
  ],
  twill: ['silk-twill', 'silk-wool-twill'],
}

export function findFabricType(value, types = []) {
  const text = cleanText(value)
  if (!text || !Array.isArray(types) || !types.length) return null
  const key = normalizeKey(text)
  if (!key) return null
  const direct = types.find(type => type && (
    normalizeKey(type.value) === key ||
    normalizeKey(type.slug) === key ||
    normalizeKey(type.nameEn) === key ||
    normalizeKey(type.nameZh) === key
  ))
  if (direct) return direct
  const aliasValue = LEGACY_ALIAS_LOOKUP.get(key)
  if (!aliasValue) return null
  const aliasKey = normalizeKey(aliasValue)
  return types.find(type => type && normalizeKey(type.value) === aliasKey) || null
}

export function canonicalFabricType(value, types = []) {
  return findFabricType(value, types)?.value || ''
}

export function fabricTypeDisplay(value, types = []) {
  const text = cleanText(value)
  if (!text) return ''
  const type = findFabricType(text, types)
  if (type) return cleanText(type.nameEn) || storefrontCopy(type.value)
  return storefrontCopy(LEGACY_ALIAS_LOOKUP.get(normalizeKey(text)) || text)
}

const FABRIC_TYPE_KEYS = new Set(SPEC_ALIASES.type.map(normalizeKey))

export function isFabricTypeKey(key) {
  return FABRIC_TYPE_KEYS.has(normalizeKey(key))
}

export function normalizeFabricSpecifications(specifications, types = []) {
  if (!Array.isArray(specifications)) return specifications
  return specifications.map(spec => {
    if (!spec || typeof spec !== 'object' || Array.isArray(spec)) return spec
    if (!isFabricTypeKey(spec.key)) return spec
    const canonical = canonicalFabricType(spec.value, types)
    return canonical ? { ...spec, key: FABRIC_SPEC_KEYS.type, value: canonical } : spec
  })
}

function fabricTypeInfo(product, types = []) {
  const raw = fabricTypeSpecification(product)
  const entry = findFabricType(raw, types)
  const display = entry
    ? cleanText(entry.nameEn) || storefrontCopy(entry.value)
    : fabricTypeDisplay(raw, types) || 'Silk fabric'
  return {
    type: display,
    typeId: entry ? entry.slug : raw ? fabricTypeSlug(raw) : '',
    typeValue: entry ? entry.value : raw,
  }
}

function isFabricCollection(collection) {
  return collection === FABRIC_COLLECTION
}

function specificationEntries(product) {
  const raw = product?.specifications
  if (Array.isArray(raw)) {
    return raw.flatMap(item => {
      if (!item || typeof item !== 'object') return []
      const key = cleanText(item.key)
      const value = cleanText(item.value)
      return key ? [{ key, value }] : []
    })
  }
  if (raw && typeof raw === 'object') {
    return Object.entries(raw).flatMap(([key, value]) => {
      const text = cleanText(value)
      return key && text ? [{ key, value: text }] : []
    })
  }
  return []
}

function specificationValue(product, aliases) {
  const wanted = new Set((aliases || []).map(normalizeKey))
  const found = specificationEntries(product).find(entry => wanted.has(normalizeKey(entry.key)))
  return found?.value || ''
}

export function fabricTypeSpecification(product) {
  return specificationValue(product, SPEC_ALIASES.type)
}

export function fabricType(product, types = []) {
  return fabricTypeInfo(product, types).type
}

export function isFabricCatalogueListing(product) {
  return product?.collection === FABRIC_COLLECTION &&
    specificationValue(product, [FABRIC_CATALOGUE_SPEC.key]) === FABRIC_CATALOGUE_SPEC.value
}

export function fabricWeight(product) {
  return specificationValue(product, SPEC_ALIASES.weight) || ''
}

// Strict momme parser: a positive number with an optional "momme" / "姆米"
// unit. Ranges, approximations and unrelated units are invalid.
export function parseFabricMomme(value) {
  const text = cleanText(value)
  if (!text) return null
  const match = text.match(/^(\d+(?:\.\d+)?)\s*(?:momme|姆米)?$/i)
  if (!match) return null
  const momme = Number(match[1])
  return Number.isFinite(momme) && momme > 0 ? momme : null
}

export function fabricMomme(product) {
  return parseFabricMomme(fabricWeight(product))
}

export function fabricWeightGroup(momme) {
  const value = momme
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null
  return FABRIC_WEIGHT_GROUPS.find(group => {
    if (group.maxExclusive != null && value < group.maxExclusive) return true
    if (group.minInclusive != null && value >= group.minInclusive && value <= group.maxInclusive) return true
    if (group.minExclusive != null && value > group.minExclusive) return true
    return false
  }) || null
}

export function fabricWidth(product) {
  return specificationValue(product, SPEC_ALIASES.width) || ''
}

function fabricWeave(product) {
  return specificationValue(product, SPEC_ALIASES.weave) || ''
}

export function fabricUses(product) {
  const raw = specificationValue(product, SPEC_ALIASES.use)
  if (!raw) return []
  const seen = new Set()
  return raw
    .split(/[,;|·/]+/)
    .map(item => item.trim())
    .filter(item => {
      const key = item.toLowerCase()
      if (!item || seen.has(key)) return false
      seen.add(key)
      return true
    })
}

// Strict maximum continuous cut parser. The entire input must be a positive
// integer metres value: "5" or "5 m" / "5 metres" / "5 米". Negative numbers,
// zero, decimals, ranges, centimetres, yards, approximations and mixed text are
// rejected rather than extracting a number from the middle.
export function parseFabricMaxCut(value) {
  const text = cleanText(value)
  if (!text) return null
  const match = text.match(/^(\d+)\s*(?:m|meter|meters|metre|metres|米)?$/i)
  if (!match) return null
  const metres = Number(match[1])
  return Number.isSafeInteger(metres) && metres > 0 ? metres : null
}

export function fabricMaxCutM(product) {
  return parseFabricMaxCut(specificationValue(product, SPEC_ALIASES.maxCut))
}

// English names for the silk-fabric colour range. Keys are the merchant's raw
// SKU colour values, which stay untouched in the database for stock, photos and
// supplier matching. `needsReview` marks names that still need the owner's or
// supplier's confirmation. Add a row here when a new colour is loaded.
export const FABRIC_COLOUR_NAMES = [
  { raw: '中国红', english: 'Classic Red', needsReview: false, note: '' },
  { raw: '孔雀蓝', english: 'Peacock Blue', needsReview: false, note: '' },
  { raw: '特黑色', english: 'Jet Black', needsReview: false, note: '' },
  { raw: '浅香槟', english: 'Pale Champagne', needsReview: false, note: '' },
  { raw: '橙黄色', english: 'Tangerine', needsReview: false, note: '' },
  { raw: '浅蓝色', english: 'Light Blue', needsReview: false, note: '' },
  { raw: '品红色', english: 'Magenta', needsReview: false, note: '' },
  { raw: '金盏黄', english: 'Marigold', needsReview: false, note: '' },
  { raw: '豆沙色', english: 'Rosewood', needsReview: false, note: '中文为传统色名，Rosewood 为意译，已确认' },
  { raw: '嫩黄色', english: 'Pale Lemon', needsReview: false, note: '' },
  { raw: '宝蓝色', english: 'Royal Blue', needsReview: false, note: '' },
  { raw: '天水碧', english: 'Sky Mint', needsReview: false, note: '传统色名，已确认' },
  { raw: '枣红色', english: 'Oxblood', needsReview: false, note: '' },
  { raw: '荷粉色', english: 'Lotus Pink', needsReview: false, note: '' },
  { raw: '驼色', english: 'Camel', needsReview: false, note: '' },
  { raw: '沉水紫', english: 'Deep Plum', needsReview: false, note: '' },
  { raw: '灰蓝色', english: 'Slate Blue', needsReview: false, note: '' },
  { raw: '釉红色', english: 'Brick Red', needsReview: false, note: '釉红为传统色名，Brick Red 为意译，已确认' },
  { raw: '豆绿色', english: 'Pea Green', needsReview: false, note: '' },
  { raw: '浅酡红', english: 'Pale Coral', needsReview: false, note: '酡红为传统色名，已确认' },
  { raw: '叠翠色', english: 'Jade Green', needsReview: false, note: '叠翠为传统色名，Jade Green 为意译，已确认' },
  { raw: '深豆沙', english: 'Deep Rosewood', needsReview: false, note: '与豆沙色相近，已确认两者色差' },
  { raw: '玫红色', english: 'Raspberry Pink', needsReview: false, note: '' },
  { raw: '金黄色', english: 'Golden Yellow', needsReview: false, note: '' },
  { raw: '浅咖色', english: 'Light Mocha', needsReview: false, note: '' },
  { raw: '本白色', english: 'Natural White', needsReview: false, note: '' },
  { raw: '银灰色', english: 'Silver Grey', needsReview: false, note: '' },
  { raw: '雪青色', english: 'Pale Violet', needsReview: false, note: '' },
  { raw: '浅驼色', english: 'Light Camel', needsReview: false, note: '' },
  { raw: '酒红色', english: 'Burgundy', needsReview: false, note: '' },
  { raw: '血牙色', english: 'Peach Ivory', needsReview: false, note: '传统色名，Peach Ivory 为意译，已确认' },
  { raw: '妃红色', english: 'Rose Pink', needsReview: false, note: '妃红为传统色名，英文名已确认' },
  { raw: '兰花绿', english: 'Orchid Green', needsReview: false, note: '供应商自定义色名，已确认' },
  { raw: '龙胆紫', english: 'Gentian Violet', needsReview: false, note: '' },
  { raw: '皇帝黄', english: 'Imperial Yellow', needsReview: false, note: '' },
  { raw: '浅苔绿', english: 'Pale Moss', needsReview: false, note: '' },
  { raw: '37#', english: 'Shade 37', needsReview: false, note: '' },
  { raw: '桃红色', english: 'Peach Blossom', needsReview: false, note: '' },
  { raw: '军绿色', english: 'Army Green', needsReview: false, note: '' },
  { raw: '漂白色', english: 'Bleached White', needsReview: false, note: '' },
  { raw: '深咖色', english: 'Dark Mocha', needsReview: false, note: '' },
  { raw: '棕红色', english: 'Auburn', needsReview: false, note: '' },
  { raw: '深藏青', english: 'Navy', needsReview: false, note: '' },
  { raw: '艾绿色', english: 'Sage Green', needsReview: false, note: '' },
  { raw: '45#', english: 'Shade 45', needsReview: false, note: '' },
  { raw: '秋香绿', english: 'Olive Green', needsReview: false, note: '秋香为传统色名，Olive Green 为意译，已确认' },
  { raw: '正粉红', english: 'Bright Pink', needsReview: false, note: '' },
  { raw: '雾青色', english: 'Misty Teal', needsReview: false, note: '传统色名，已确认' },
  { raw: '浅金色', english: 'Pale Gold', needsReview: false, note: '' },
  { raw: '深宝蓝', english: 'Deep Royal Blue', needsReview: false, note: '' },
  { raw: '深玫红', english: 'Deep Raspberry', needsReview: false, note: '' },
  { raw: '墨绿色', english: 'Forest Green', needsReview: false, note: '' },
  { raw: '青莲色', english: 'Blue Violet', needsReview: false, note: '' },
  { raw: '哈青色', english: 'Dark Teal', needsReview: false, note: '色名来源不明确，已确认' },
  { raw: '亮玫红', english: 'Hot Pink', needsReview: false, note: '' },
  { raw: '深海蓝', english: 'Deep Sea Blue', needsReview: false, note: '' },
  { raw: '新娘红', english: 'Bridal Red', needsReview: false, note: '婚庆用途色名，英文名已确认' },
  { raw: '深灰色', english: 'Charcoal Grey', needsReview: false, note: '' },
  { raw: '浅藕色', english: 'Powder Blush', needsReview: false, note: '藕色为传统色名，已确认' },
  { raw: '象牙白', english: 'Ivory', needsReview: false, note: '' },
  { raw: '圣诞绿', english: 'Christmas Green', needsReview: false, note: '' },
  { raw: '莉紫色', english: 'Heather Purple', needsReview: false, note: '色名来源不明确，已确认' },
  { raw: '浅白灰', english: 'Light Grey', needsReview: false, note: '' },
  { raw: '鹅黄色', english: 'Butter Yellow', needsReview: false, note: '' },
  { raw: '银红色', english: 'Silver Rose', needsReview: false, note: '银红为传统色名，已确认' },
  { raw: '正灰色', english: 'Grey', needsReview: false, note: '' },
  { raw: '绛红色', english: 'Crimson', needsReview: false, note: '' },
  { raw: '亮孔兰', english: 'Bright Teal', needsReview: false, note: '疑为“亮孔雀蓝”的简写，已确认' },
  { raw: '樱花粉', english: 'Cherry Blossom', needsReview: false, note: '' },
  { raw: '琥珀黄', english: 'Amber', needsReview: false, note: '' },
  { raw: '褪红色', english: 'Faded Red', needsReview: false, note: '' },
  { raw: '竹青色', english: 'Bamboo Green', needsReview: false, note: '' },
  { raw: '琉璃绀', english: 'Indigo Blue', needsReview: false, note: '琉璃绀为传统色名，Indigo Blue 为意译，已确认' },
  { raw: '焦糖红', english: 'Caramel Red', needsReview: false, note: '' },
  { raw: '群青色', english: 'Ultramarine', needsReview: false, note: '' },
  { raw: '柏枝青', english: 'Cypress Green', needsReview: false, note: '' },
  { raw: '绛紫色', english: 'Deep Purple', needsReview: false, note: '' },
  { raw: '佛头青', english: 'Storm Blue', needsReview: false, note: '佛头青为传统色名，Storm Blue 为意译，已确认' },
  { raw: '深殷红', english: 'Dark Crimson', needsReview: false, note: '' },
  { raw: '胭脂红', english: 'Carmine', needsReview: false, note: '' },
  { raw: '肉桂粉', english: 'Cinnamon Rose', needsReview: false, note: '' },
  { raw: '天青色', english: 'Sky Blue', needsReview: false, note: '' },
  { raw: '海棠红', english: 'Begonia Pink', needsReview: false, note: '海棠为传统色名，英文名已确认' },
  { raw: '燕尾青', english: 'Slate Teal', needsReview: false, note: '燕尾青为传统色名，Slate Teal 为意译，已确认' },
  { raw: '松花绿', english: 'Moss Green', needsReview: false, note: '松花为传统色名，Moss Green 为意译，已确认' },
  { raw: '火柿红', english: 'Persimmon', needsReview: false, note: '' },
  { raw: '浅檀红', english: 'Pale Sandalwood', needsReview: false, note: '檀红为传统色名，已确认' },
  { raw: '珊瑚粉', english: 'Coral Pink', needsReview: false, note: '' },
  { raw: '海军蓝', english: 'Midnight Navy', needsReview: false, note: '' },
  { raw: '石青色', english: 'Stone Blue', needsReview: false, note: '石青为传统色名，已确认' },
  { raw: '荧光绿', english: 'Neon Green', needsReview: false, note: '' },
  { raw: '祖母绿', english: 'Emerald Green', needsReview: false, note: '' },
  { raw: '纽普蓝', english: 'Newport Blue', needsReview: false, note: '音译色名，来源已确认' },
  { raw: '薰衣草', english: 'Lavender', needsReview: false, note: '' },
  { raw: '哑翠绿', english: 'Muted Jade', needsReview: false, note: '哑翠为自定义色名，已确认' },
  { raw: '灰玫红', english: 'Dusty Mauve', needsReview: false, note: '' },
  { raw: '绢丝色', english: 'Silk Beige', needsReview: false, note: '供应商描述色名，已确认' },
  { raw: '丁香紫', english: 'Lilac', needsReview: false, note: '' },
  { raw: '沉香褐', english: 'Agarwood Brown', needsReview: false, note: '沉香为传统色名，英文名已确认' },
  { raw: '檀香褐', english: 'Sandalwood Brown', needsReview: false, note: '檀香为传统色名，英文名已确认' },
  { raw: '青黛灰', english: 'Indigo Grey', needsReview: false, note: '青黛为传统色名，已确认' },
  { raw: '暗龙灰', english: 'Dragon Grey', needsReview: false, note: '色名来源不明确，已确认' },
  { raw: '杏花粉', english: 'Apricot Pink', needsReview: false, note: '' },
  { raw: '牡丹红', english: 'Peony Red', needsReview: false, note: '' },
  { raw: '木槿紫', english: 'Hibiscus Purple', needsReview: false, note: '' },
  { raw: '桔梗紫', english: 'Bellflower Purple', needsReview: false, note: '' },
  { raw: '月白青', english: 'Moonlight Blue', needsReview: false, note: '月白为传统色名，已确认' },
  { raw: '松石绿', english: 'Turquoise', needsReview: false, note: '' },
  { raw: '琉璃黄', english: 'Glazed Yellow', needsReview: false, note: '琉璃黄为传统色名，Glazed Yellow 为意译，已确认' },
  { raw: '槐叶黄', english: 'Chartreuse Yellow', needsReview: false, note: '槐叶为传统色名，已确认' },
  { raw: '珍珠白', english: 'Pearl White', needsReview: false, note: '' },
  { raw: '香槟金', english: 'Champagne Gold', needsReview: false, note: '' },
  { raw: '冷调白', english: 'Cool White', needsReview: false, note: '' },
  { raw: '浅茶棕', english: 'Light Taupe', needsReview: false, note: '' },
  { raw: '胭脂紫', english: 'Plum Rose', needsReview: false, note: '胭脂紫为传统色名，英文名已确认' },
  { raw: '藤萝紫', english: 'Wisteria Purple', needsReview: false, note: '' },
  { raw: '月白灰', english: 'Moon Grey', needsReview: false, note: '月白为传统色名，已确认' },
  { raw: '烟墨灰', english: 'Smoke Grey', needsReview: false, note: '烟墨为传统色名，已确认' },
  { raw: '清水蓝', english: 'Water Blue', needsReview: false, note: '建议曾考虑 Clear Blue，店主已确认使用 Water Blue' },
  { raw: '水绿色', english: 'Aqua Green', needsReview: false, note: '' },
  { raw: '葱青色', english: 'Spring Green', needsReview: false, note: '葱青为传统色名，Spring Green 为意译，已确认' },
  { raw: '栀子黄', english: 'Gardenia Yellow', needsReview: false, note: '' },
  { raw: '白胚', english: 'Natural Greige', needsReview: false, note: '坯布色名，已确认指未染色本色' },
  { raw: '124#', english: 'Shade 124', needsReview: false, note: '' },
  { raw: '125#', english: 'Shade 125', needsReview: false, note: '' },
  { raw: '126#', english: 'Shade 126', needsReview: false, note: '' },
  { raw: '127#', english: 'Shade 127', needsReview: false, note: '' },
  { raw: '128#', english: 'Shade 128', needsReview: false, note: '' },
  { raw: '129#', english: 'Shade 129', needsReview: false, note: '' },
  { raw: '130#', english: 'Shade 130', needsReview: false, note: '' },
  { raw: '37#杏黄色', english: 'Apricot Yellow', needsReview: false, note: '' },
  { raw: '45#深血牙', english: 'Deep Peach Ivory', needsReview: false, note: '' },
  { raw: '62#藕紫色', english: 'Lotus Mauve', needsReview: false, note: '' },
]

export const normalizeColourName = value => cleanText(value).normalize('NFKC').toLowerCase().replace(/\s+/g, ' ')

const FABRIC_COLOUR_LOOKUP = new Map(
  FABRIC_COLOUR_NAMES.map(entry => [normalizeColourName(entry.raw), entry]),
)

function fabricColourNameEntry(raw) {
  return FABRIC_COLOUR_LOOKUP.get(normalizeColourName(raw)) || null
}

const CJK_TEXT = /[\u3400-\u9fff\uf900-\ufaff]/
const containsCjk = value => CJK_TEXT.test(cleanText(value))

export function fabricColourDisplayName(raw) {
  const text = cleanText(raw)
  if (!text || /^(默认|default)$/i.test(text)) return ''
  const codedName = text.match(/^\d+#\s*(.+)$/)?.[1]
  const mapped = (fabricColourNameEntry(text) || fabricColourNameEntry(codedName))?.english
  if (mapped) return mapped
  // Never expose an unmapped supplier Chinese colour name to customers.
  if (containsCjk(text)) return 'Unnamed colour'
  return storefrontCopy(text)
}

export function fabricColourNameMissing(raw) {
  const text = cleanText(raw)
  if (!text || /^(默认|default)$/i.test(text)) return true
  const codedName = text.match(/^\d+#\s*(.+)$/)?.[1]
  if (fabricColourNameEntry(text) || fabricColourNameEntry(codedName)) return false
  return containsCjk(text)
}

// Supplier/customer spelling pairs shared with lib/storefront-copy.js. Kept
// local so tests and bundles that evaluate this module with only
// storefrontCopy do not need another import binding.
const SEARCH_ALIASES = [
  ['China Red', 'Classic Red'],
  ['Chazi Yanhong', 'Vivid Blossoms'],
  ['Crêpe', 'Crepe'],
  ['Boutonnière', 'Buttonhole'],
]

function searchAliasVariants(value) {
  const variants = new Set()
  const add = item => {
    const text = cleanText(item)
    if (text) variants.add(text)
  }
  add(value)
  for (const item of [...variants]) add(storefrontCopy(item))
  for (const [supplier, customer] of SEARCH_ALIASES) {
    for (const item of [...variants]) {
      for (const [from, to] of [[supplier, customer], [customer, supplier]]) {
        const pattern = new RegExp(from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi')
        if (pattern.test(item)) add(item.replace(pattern, to))
      }
    }
  }
  return [...variants]
}

// English search spelling -> stored supplier spelling for silk-fabric colours.
// Legacy rows may still store the old supplier wording ("China Red") in SKU
// attributes, so both sides of the storefront alias are returned.
export function fabricColourSearchTerms(term) {
  const needle = normalizeColourName(term)
  if (!needle) return []
  const needles = [...new Set(searchAliasVariants(needle).map(normalizeColourName).filter(Boolean))]
  const matches = []
  const add = value => { if (value && !matches.includes(value)) matches.push(value) }
  for (const entry of FABRIC_COLOUR_NAMES) {
    const english = normalizeColourName(entry.english)
    const raw = normalizeColourName(entry.raw)
    if (needles.some(value => english.includes(value) || raw.includes(value) || value.includes(english) || value.includes(raw))) {
      for (const spelling of [entry.raw, entry.english, ...searchAliasVariants(entry.english), ...searchAliasVariants(entry.raw)]) {
        add(spelling)
      }
      if (matches.length >= 16) break
    }
  }
  return matches
}

// Shared admin/storefront colour search expansion. Accepts the English display
// name shown in the admin, its raw supplier spelling, or "Shade N" / "N#".
export function colourSearchTerms(search) {
  const query = cleanText(search).normalize('NFKC').toLowerCase()
  if (!query) return []
  const terms = new Set(fabricColourSearchTerms(query))
  const shade = query.match(/^shade\s*(\d+)#?$/)
  if (shade) terms.add(`${shade[1]}#`)
  if (/^\d+#?$/.test(query)) terms.add(query.endsWith('#') ? query : `${query}#`)
  return [...terms]
}

export function fabricGreigeContactRequired(product, colour) {
  return colour?.name === 'Natural Greige' && !colour.image &&
    /^(?:crepe-satin-\d|\d+-momme-silk-crepe-satin$)/.test(product?.slug || '')
}

const explicitColour = sku => {
  const direct = cleanText(sku?.colour)
  if (direct && !/^(默认|default)$/i.test(direct)) return direct
  const attributes = sku?.attributes && typeof sku.attributes === 'object' ? sku.attributes : {}
  for (const key of ['Colour', 'Color', '颜色']) {
    const value = cleanText(attributes[key])
    if (value && !/^(默认|default)$/i.test(value)) return value
  }
  for (const [key, raw] of Object.entries(attributes)) {
    if (!/^(colou?r|颜色)$/i.test(key.trim())) continue
    const value = cleanText(raw)
    if (value && !/^(默认|default)$/i.test(value)) return value
  }
  return ''
}

const colourName = sku => explicitColour(sku) || 'Natural'

export const fabricSkuColour = sku => explicitColour(sku)

const fabricColourOptions = product => {
  const attribute = (Array.isArray(product?.attribute_config) ? product.attribute_config : [])
    .find(item => /^(colou?r|颜色)$/i.test(cleanText(item?.name)))
  return Array.isArray(attribute?.options) ? attribute.options : []
}

// One shared storefront/feed/admin predicate for whether an active product is
// part of the public catalogue:
//   - an active product, AND
//   - at least one active SKU priced above zero, OR
//   - a documented fabric catalogue-only listing with at least one colour option.
// Catalogue-only listings are display-only product pages, so a positive price is
// not required for them; a stale active zero-price SKU does not turn a
// catalogue-only listing back into a sale product when no SKU is purchasable.
export function productIsPubliclySellable(product, skus = []) {
  if (!product || product.is_active === false) return false
  const hasSellableSku = (Array.isArray(skus) ? skus : []).some(sku => {
    if (!sku || sku.is_active === false) return false
    const price = Number(sku.price_gbp)
    return Number.isFinite(price) && price > 0
  })
  if (hasSellableSku) return true
  if (!isFabricCatalogueListing(product)) return false
  return fabricColourOptions(product).some(option =>
    Boolean(normalizeColourName(cleanText(option && typeof option === 'object' ? option.value : option))))
}

// Convenience filter for lists of products with their SKU rows, accepting a
// Map/Object keyed by product id or a resolver function.
export function sellablePublicProducts(products = [], skusFor = []) {
  const list = Array.isArray(products) ? products : []
  const resolve = typeof skusFor === 'function'
    ? skusFor
    : skusFor instanceof Map
      ? product => skusFor.get(product?.id) || []
      : product => (skusFor && Object.hasOwn(skusFor, product?.id) ? skusFor[product.id] : []) || []
  return list.filter(product => productIsPubliclySellable(product, resolve(product)))
}

// Same-price SKUs come back from the database in physical row order, which for
// a large colour range can start in the middle. Show the merchant's configured
// colour order instead, falling back to a natural sort for unlisted colours.
export function orderFabricSkus(product, skus = []) {
  const optionOrder = new Map()
  fabricColourOptions(product).forEach((option, index) => {
    const value = cleanText(option && typeof option === 'object' ? option.value : option)
    if (value && !optionOrder.has(value)) optionOrder.set(value, index)
  })
  return (Array.isArray(skus) ? skus : [])
    .map((sku, index) => ({ sku, index, name: colourName(sku) }))
    .sort((a, b) => {
      const aOrder = optionOrder.has(a.name) ? optionOrder.get(a.name) : Number.POSITIVE_INFINITY
      const bOrder = optionOrder.has(b.name) ? optionOrder.get(b.name) : Number.POSITIVE_INFINITY
      if (aOrder !== bOrder) return aOrder - bOrder
      return a.name.localeCompare(b.name, undefined, { numeric: true }) || a.index - b.index
    })
    .map(entry => entry.sku)
}

const isBlank = value => value === null || value === undefined ||
  (typeof value === 'string' && value.trim() === '')

// A fabric draft may omit a price or stock value. The database columns are
// required, so a missing draft value is stored as zero; publishing still
// requires at least one active colour with a positive per-metre price.
export function normalizeFabricDraftSkus(skus = []) {
  return (skus || []).map(sku => {
    if (!sku || typeof sku !== 'object' || Array.isArray(sku)) return sku
    return {
      ...sku,
      ...(isBlank(sku.price_gbp) ? { price_gbp: 0 } : {}),
      ...(isBlank(sku.stock_qty) ? { stock_qty: 0 } : {}),
    }
  })
}

export function fabricPublishErrors(product, skus = [], types = []) {
  const errors = []
  // Use the stored specification, not fabricType()'s display fallback.
  const storedType = specificationValue(product, SPEC_ALIASES.type)
  if (!storedType) {
    errors.push('面料品类 Fabric type（请选择目录中的标准类型）')
  } else if (!canonicalFabricType(storedType, types)) {
    errors.push(`面料品类 Fabric type“${storedType}”无法识别，请选择目录中的标准类型`)
  }
  // Match fabricView and the public sellability predicate: a catalogue-only
  // listing is display-only when no active SKU is priced above zero, so stale
  // zero-price draft rows do not force the sale-SKU requirements.
  const catalogueOnly = isFabricCatalogueListing(product) && !(skus || []).some(sku => {
    if (!sku || sku.is_active === false) return false
    const price = Number(sku.price_gbp)
    return Number.isFinite(price) && price > 0
  })
  if (fabricMomme(product) === null) errors.push('姆米 Weight（例如 19 momme）')
  if (!fabricWidth(product)) errors.push('门幅 Width')
  if (catalogueOnly) {
    if (!fabricColourOptions(product).some(option => cleanText(option?.value ?? option))) errors.push('至少一个目录色号')
    return errors
  }
  if (fabricMaxCutM(product) === null) {
    errors.push('最大连续裁剪 Max continuous cut（正整数米，例如 5 或 5 m）')
  }
  const hasSellableSku = (skus || []).some(sku => {
    if (!sku || sku.is_active === false) return false
    const price = Number(sku.price_gbp)
    return Boolean(explicitColour(sku)) && Number.isFinite(price) && price > 0
  })
  const activeSkus = (skus || []).filter(sku => sku && sku.is_active !== false)
  const seenColours = new Set()
  let missingColour = false
  let duplicateColour = ''
  let missingEnglishName = false
  for (const sku of activeSkus) {
    const rawColour = explicitColour(sku)
    if (!rawColour) { missingColour = true; continue }
    const key = normalizeColourName(rawColour)
    if (seenColours.has(key)) duplicateColour ||= rawColour
    else seenColours.add(key)
    if (!fabricColourNameMissing(rawColour)) continue
    missingEnglishName = true
  }
  if (missingColour) errors.push('每个启用的颜色 SKU 都必须填写色号或名称（不能留空或使用默认）')
  if (duplicateColour) errors.push(`颜色重复：启用 SKU 中“${duplicateColour}”只能保留一个`)
  if (missingEnglishName) errors.push('颜色英文名缺失：请为新增的颜色补充英文名（未映射的中文颜色不能上架）')
  // Keep this last: callers surface the "at least one sellable SKU" error after
  // per-colour diagnostics when there are no sellable rows at all.
  if (!hasSellableSku) errors.push('至少一个启用的颜色 SKU，并填写有效每米价')
  return errors
}

const colourHex = value => /^#[0-9a-f]{6}$/i.test(cleanText(value)) ? cleanText(value) : '#D4C5B0'

function assignFabricColourLabels(colours) {
  // A display-name collision must never hide a shade. The mapping is checked
  // for uniqueness, and this is the last line of defence if a new colour is
  // loaded before its English name is reviewed.
  const labelCounts = new Map()
  for (const colour of colours) {
    const key = normalizeColourName(colour.name)
    labelCounts.set(key, (labelCounts.get(key) || 0) + 1)
  }
  for (const [index, colour] of colours.entries()) {
    if (labelCounts.get(normalizeColourName(colour.name)) > 1) {
      const code = colour.rawName.match(/^(\d+)\s*#/)?.[1]
      colour.name += code ? ` (Shade ${code})` : ` (Option ${index + 1})`
    }
  }
  return colours
}

// Customer-facing colour labels for the active sellable SKUs, using the same
// de-duplication and shade suffixes as the fabric product page.
export function fabricColourLabels(skus = []) {
  const seen = new Set()
  const colours = []
  for (const sku of skus || []) {
    if (!sku || sku.is_active === false || !(Number.isFinite(Number(sku.price_gbp)) && Number(sku.price_gbp) > 0)) continue
    const rawName = colourName(sku)
    const key = normalizeColourName(rawName)
    if (seen.has(key)) continue
    seen.add(key)
    colours.push({ skuId: sku.id, rawName, name: fabricColourDisplayName(rawName) || rawName })
  }
  return assignFabricColourLabels(colours)
}

export function fabricView(product, skus = [], types = []) {
  const activeSkus = (skus || []).filter(sku =>
    sku && sku.is_active !== false && Number.isFinite(Number(sku.price_gbp)) && Number(sku.price_gbp) > 0
  )
  const colours = []
  const catalogueOnly = isFabricCatalogueListing(product) && activeSkus.length === 0
  const seen = new Set()
  const optionImages = new Map()
  const options = fabricColourOptions(product)
  for (const option of options) {
    const key = normalizeColourName(option?.value)
    const image = typeof option?.image === 'string' ? option.image.trim() : ''
    if (key && image && !optionImages.has(key)) optionImages.set(key, image)
  }
  for (const sku of activeSkus) {
    const rawName = colourName(sku)
    const key = normalizeColourName(rawName)
    if (seen.has(key)) continue
    seen.add(key)
    const skuImage = Array.isArray(sku.images)
      ? sku.images.find(image => typeof image === 'string' && image.trim())?.trim()
      : null
    colours.push({
      skuId: sku.id,
      name: fabricColourDisplayName(rawName) || rawName,
      rawName,
      hex: colourHex(sku.colour_hex),
      price: Number(sku.price_gbp),
      stock: isFabricLength(Number(sku.stock_qty)) ? Number(sku.stock_qty) : 0,
      image: skuImage || optionImages.get(key) || null,
    })
  }
  if (catalogueOnly) {
    for (const option of options) {
      const rawName = cleanText(option?.value ?? option)
      const key = normalizeColourName(rawName)
      if (!key || seen.has(key)) continue
      seen.add(key)
      colours.push({ name: fabricColourDisplayName(rawName), rawName, hex: null, image: optionImages.get(key) || null })
    }
  }
  assignFabricColourLabels(colours)

  const prices = colours.map(colour => colour.price).filter(price => price > 0)
  const listedPrice = catalogueOnly ? specificationValue(product, [FABRIC_CATALOGUE_PRICE_KEY]) : ''
  const cataloguePrice = /^\d{1,8}(?:\.\d{1,2})?$/.test(listedPrice) ? Number(listedPrice) : 0
  const stockTotal = colours.reduce((total, colour) => total + (colour.stock || 0), 0)
  const images = Array.isArray(product?.images) ? product.images.filter(Boolean) : []
  const momme = fabricMomme(product)
  const typeInfo = fabricTypeInfo(product, types)

  return {
    ...product,
    fabric: {
      type: typeInfo.type,
      typeId: typeInfo.typeId,
      typeValue: typeInfo.typeValue,
      weight: fabricWeight(product),
      momme,
      weightGroup: fabricWeightGroup(momme),
      width: fabricWidth(product),
      weave: storefrontCopy(fabricWeave(product)),
      uses: fabricUses(product),
      maxCutM: fabricMaxCutM(product),
      catalogueOnly,
      cataloguePrice,
      priceFrom: prices.length ? Math.min(...prices) : 0,
      stockTotal,
      colours,
      image: images[0] || null,
      images,
    },
  }
}

export function fabricCollectionCard(product, skus, types = []) {
  const { fabric } = fabricView(product, skus, types)
  const { image, type, typeId, typeValue, weight, weightGroup, width, uses, catalogueOnly, cataloguePrice, priceFrom, colours } = fabric
  return {
    id: product.id,
    name: product.name,
    slug: product.slug,
    fabric: {
      image, type, typeId, typeValue, weight, width, uses, catalogueOnly, cataloguePrice, priceFrom,
      weightGroup: weightGroup ? { id: weightGroup.id } : null,
      colours: colours.map(({ name, rawName, hex }) => ({ name, rawName, hex })),
    },
  }
}

// Pick the first-screen colour for a fabric page. Without an explicit visible
// ?sku= selection, start on the cheapest sellable colour so the page price
// matches the collection card's priceFrom.
// Compact a fabric collection card for the client RSC boundary after server-side
// filter options have already been built: drops full per-colour objects and
// internal Chinese rawName labels, keeping only normalized colourIds for
// client-side filtering and colourCount for catalogue-only display.
export function compactFabricCard(product) {
  if (!product?.fabric || !Array.isArray(product.fabric.colours)) return product
  const { colours, ...rest } = product.fabric
  const colourIds = [...new Set(colours.map(colour => fabricFilterSlug(colour.name)))]
  return {
    ...product,
    fabric: {
      ...rest,
      colourIds,
      colourCount: colours.length,
    },
  }
}

export function initialFabricSku(fabricProduct, orderedSkus = [], requestedSkuId = '') {
  const skus = Array.isArray(orderedSkus) ? orderedSkus : []
  const requestedMatch = requestedSkuId ? skus.find(sku => sku?.id === requestedSkuId) || null : null
  const visible = (fabricProduct?.fabric?.colours || []).filter(colour => colour?.skuId)
  const skuForColour = colour => colour ? skus.find(sku => sku?.id === colour.skuId) || null : null
  let chosen = null
  if (requestedMatch && visible.some(colour => colour.skuId === requestedMatch.id)) chosen = requestedMatch
  if (!chosen && requestedMatch) {
    const raw = explicitColour(requestedMatch) || 'Natural'
    chosen = skuForColour(visible.find(colour => colour.rawName === raw))
  }
  if (!chosen) {
    const cheapest = visible.reduce((best, colour) => !best || colour.price < best.price ? colour : best, null)
    chosen = skuForColour(cheapest)
  }
  return chosen || requestedMatch || skus[0] || null
}

export function fabricQuantityLimit(stock, maxCutM) {
  const available = Number(stock)
  if (!isFabricLength(available) || available < 1) return 0
  if (!Number.isSafeInteger(maxCutM) || maxCutM < 1) return 0
  return Math.min(available, maxCutM)
}

export function fabricQuantityError(product, sku, qty) {
  if (!isFabricCollection(product?.collection)) return null
  const metres = Number(qty)
  if (!isFabricLength(metres) || metres < 1) return 'Choose at least 1 metre in 0.1 m increments'
  const maxCut = fabricMaxCutM(product)
  if (!maxCut) return 'The maximum continuous cut is not configured for this fabric'
  if (metres > maxCut) return `The longest continuous cut is ${maxCut} m`
  const stock = Number(sku?.stock_qty)
  if (!isFabricLength(stock) || stock < metres) {
    return `Only ${isFabricLength(stock) ? stock : 0} m left in stock`
  }
  return null
}

export function fabricSkuDescription(product, sku) {
  const width = fabricWidth(product)
  const raw = colourName(sku)
  return [
    fabricColourDisplayName(raw) || raw,
    width ? `${width} wide` : '',
    'sold by the metre',
  ].filter(Boolean).join(' · ')
}

// Basket items saved before the English names existed still carry the raw
// Chinese label in their stored description. Normalise the colour segment on
// display so the basket, checkout and the order it creates read the same.
export function fabricCartItemDescription(item) {
  if (!item || item.unit !== 'm' || typeof item.skuDesc !== 'string') return item?.skuDesc || ''
  const [colour, ...rest] = item.skuDesc.split(' · ')
  const label = fabricColourDisplayName(colour) || colour
  return [label, ...rest].join(' · ')
}

export function fabricFilterSlug(value) {
  const slug = String(value || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
  return slug || 'other'
}

// Filter ids for one stored type: the managed type's slug first, followed by
// its legacy slugs so old ?type= links still open the same concrete cloth.
export function fabricTypeFilterIds(value, types = []) {
  const text = cleanText(value)
  if (!text) return []
  const type = findFabricType(text, types)
  if (!type) return [fabricTypeSlug(text)]
  const ids = [type.slug]
  for (const alias of FABRIC_TYPE_ALIASES[type.value] || [type.value]) {
    const id = fabricFilterSlug(alias)
    if (!ids.includes(id)) ids.push(id)
  }
  return ids
}

// Resolve a stored type without a catalog: used by SEO helpers and sitemap.
export function fabricTypeSlug(value) {
  const text = cleanText(value)
  if (!text) return ''
  const alias = LEGACY_ALIAS_LOOKUP.get(normalizeKey(text))
  return fabricFilterSlug(alias || text)
}

function fabricColourFilterIds(colour) {
  const id = fabricFilterSlug(colour.name)
  const ids = new Set([id])
  if (colour.rawName) ids.add(fabricFilterSlug(colour.rawName))
  if (/^classic-red(?:-|$)/.test(id)) ids.add(id.replace(/^classic-red/, 'china-red'))
  return [...ids]
}

export function buildFabricFilters(products = [], fabricTypes = []) {
  const typeOptions = new Map()
  const uses = new Map()
  const widths = new Map()
  const weights = new Map(FABRIC_WEIGHT_GROUPS.map(group => [group.id, {
    id: group.id,
    label: group.label,
    range: group.range,
    note: group.note,
    count: 0,
    image: null,
  }]))
  const colours = new Map()
  const positionBySlug = new Map(
    (fabricTypes || []).map((type, index) => [type.slug, Number.isFinite(Number(type.position)) ? Number(type.position) : index])
  )

  for (const product of products) {
    const fabric = product.fabric
    if (!fabric) continue

    const entry = fabricTypes.length
      ? findFabricType(fabric.typeValue || fabric.type, fabricTypes)
      : null
    const typeId = fabric.typeId || entry?.slug || fabricTypeFilterIds(fabric.typeValue || fabric.type, fabricTypes)[0] || fabricFilterSlug(fabric.type)
    if (!entry || entry.isActive !== false) {
      const typeIds = fabricTypeFilterIds(entry?.value || fabric.typeValue || fabric.type, fabricTypes)
      const legacyIds = typeIds.filter(id => id !== typeId)
      const option = typeOptions.get(typeId) || {
        id: typeId,
        label: entry ? cleanText(entry.nameEn) || storefrontCopy(entry.value) : fabricTypeDisplay(fabric.type, fabricTypes),
        legacyIds,
        count: 0,
        image: fabric.image,
      }
      option.count += 1
      if (!option.image && fabric.image) option.image = fabric.image
      typeOptions.set(typeId, option)
    }

    if (fabric.width) {
      const id = fabricFilterSlug(fabric.width)
      const width = widths.get(id) || { id, label: fabric.width, count: 0 }
      width.count += 1
      widths.set(id, width)
    }

    for (const use of fabric.uses) {
      const useId = fabricFilterSlug(use)
      const entry = uses.get(useId) || { id: useId, label: use, count: 0 }
      entry.count += 1
      uses.set(useId, entry)
    }

    if (fabric.weightGroup) {
      const entry = weights.get(fabric.weightGroup.id)
      if (entry) {
        entry.count += 1
        if (!entry.image && fabric.image) entry.image = fabric.image
      }
    }

    for (const colour of fabric.colours) {
      const [colourId, ...legacyIds] = fabricColourFilterIds(colour)
      const entry = colours.get(colourId) || {
        id: colourId,
        label: colour.name,
        hex: colour.hex,
        count: 0,
        legacyIds,
      }
      entry.count += 1
      colours.set(colourId, entry)
    }
  }

  return {
    types: [...typeOptions.values()].sort((a, b) => {
      if (fabricTypes.length) {
        const pa = positionBySlug.has(a.id) ? positionBySlug.get(a.id) : Number.POSITIVE_INFINITY
        const pb = positionBySlug.has(b.id) ? positionBySlug.get(b.id) : Number.POSITIVE_INFINITY
        if (pa !== pb) return pa - pb
      }
      return a.label.localeCompare(b.label)
    }),
    uses: [...uses.values()].sort((a, b) => a.label.localeCompare(b.label)),
    // Only offer a weight tier when at least one public cloth falls in it.
    weights: [...weights.values()].filter(group => group.count > 0),
    widths: [...widths.values()].sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true })),
    colours: [...colours.values()].sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true })),
  }
}

export const EMPTY_FABRIC_FILTERS = { type: '', use: '', weight: '', width: '', colour: '' }

export function parseFabricFilters(params, options) {
  const filters = { ...EMPTY_FABRIC_FILTERS }
  for (const [key, choices] of Object.entries({
    type: options.types, use: options.uses, weight: options.weights, width: options.widths, colour: options.colours,
  })) {
    const raw = params instanceof URLSearchParams ? params.get(key) : params?.[key]
    const value = Array.isArray(raw) ? raw[0] : raw
    if (!value) continue
    const alias = choices.findLast(choice => choice.legacyIds?.includes(value))
    if (alias) filters[key] = alias.id
    else if (choices.some(choice => choice.id === value)) filters[key] = value
    else if (key === 'type' && Object.hasOwn(LEGACY_FABRIC_TYPE_FAMILIES, value)) filters[key] = value
  }
  return filters
}

export function filterFabricProducts(products = [], filters = {}, fabricTypes = []) {
  const rawFilter = filters.type || ''
  const legacyFamily = Object.hasOwn(LEGACY_FABRIC_TYPE_FAMILIES, rawFilter)
  const typeFilter = rawFilter && !legacyFamily
    ? fabricTypeFilterIds(rawFilter, fabricTypes)[0] || rawFilter
    : rawFilter
  return products.filter(product => {
    const fabric = product.fabric
    if (!fabric) return false
    if (typeFilter) {
      const productTypeId = fabric.typeId ||
        fabricTypeFilterIds(fabric.typeValue || fabric.type, fabricTypes)[0] ||
        fabricFilterSlug(fabric.type)
      if (legacyFamily) {
        if (!LEGACY_FABRIC_TYPE_FAMILIES[typeFilter].includes(productTypeId)) return false
      } else if (productTypeId !== typeFilter) {
        return false
      }
    }
    if (filters.use && !fabric.uses.some(use => fabricFilterSlug(use) === filters.use)) return false
    if (filters.weight && fabric.weightGroup?.id !== filters.weight) return false
    if (filters.width && (!fabric.width || fabricFilterSlug(fabric.width) !== filters.width)) return false
    if (filters.colour) {
      const matched = Array.isArray(fabric.colourIds)
        ? fabric.colourIds.includes(filters.colour)
        : (fabric.colours || []).some(colour => fabricColourFilterIds(colour).includes(filters.colour))
      if (!matched) return false
    }
    return true
  })
}

export function fabricDraftTemplate() {
  return {
    collection: FABRIC_COLLECTION,
    active: false,
    attributeConfig: [{ name: 'Colour', options: [{ value: '', image: '' }] }],
    specifications: [
      { key: FABRIC_SPEC_KEYS.type, value: '' },
      { key: FABRIC_SPEC_KEYS.weight, value: '' },
      { key: FABRIC_SPEC_KEYS.width, value: '' },
      { key: FABRIC_SPEC_KEYS.use, value: '' },
      { key: FABRIC_SPEC_KEYS.maxCut, value: '' },
      { key: FABRIC_SPEC_KEYS.weave, value: '' },
    ],
  }
}

export function fabricSpecRows(product, view) {
  const type = view?.type || fabricType(product)
  const weight = view?.weight || fabricWeight(product)
  const width = view?.width || fabricWidth(product)
  const weave = view?.weave || fabricWeave(product)
  const uses = Array.isArray(view?.uses) && view.uses.length ? view.uses : fabricUses(product)
  const maxCutM = view?.maxCutM ?? fabricMaxCutM(product)
  const rows = [
    ['Fabric type', type],
    ['Fibre composition', specificationValue(product, SPEC_ALIASES.composition)],
    ['Weight', weight],
    ['Width', width],
    ['Weave', weave],
    ['Use', uses.join(' · ')],
    ['Max continuous cut', maxCutM ? `${maxCutM} m` : ''],
    ['Care', cleanText(product?.care_instructions || product?.careInstructions)],
  ]
  return rows.filter(([, value]) => value)
}
