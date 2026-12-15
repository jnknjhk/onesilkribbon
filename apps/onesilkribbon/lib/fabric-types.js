import {
  FABRIC_TYPE_ALIASES,
  canonicalFabricType,
  fabricFilterSlug,
  fabricMomme,
  fabricTypeSpecification,
  findFabricType,
} from './fabric.js'

export const ADMIN_FABRIC_TYPES_ENDPOINT = '/api/admin/fabric-types'
export const ADMIN_FABRIC_TYPE_COLUMNS = 'id, value, slug, name_zh, name_en, position, is_active'
export const PUBLIC_FABRIC_TYPE_COLUMNS = 'value, slug, name_en, position, is_active'
export const UNKNOWN_FABRIC_TYPE = 'unknown'
export const UNKNOWN_FABRIC_TYPE_LABEL = '布种待确认'

export function isMissingFabricTypesRelation(error) {
  return error?.code === 'PGRST205' || error?.code === '42P01'
}

// Old family ids and generic filter labels must not be reused as a new type's
// URL slug: /types/satin is redirected, and ?type=satin/twill are legacy links.
const RESERVED_SLUGS = new Set(['all', 'unknown', 'other', 'satin', 'twill'])
const RESERVED_ZH_NAMES = new Set(['全部布种', '布种管理', '布种待确认'])

const normalizeName = value => String(value ?? '')
  .normalize('NFKD')
  .replace(/[̀-ͯ]/g, '')
  .replace(/\s+/g, ' ')
  .trim()
  .toLowerCase()

function parseTypeRow(row, requireZh) {
  if (!row || typeof row !== 'object') return null
  const value = String(row.value ?? '').trim()
  const slug = String(row.slug ?? '').trim()
  const nameZh = String(row.name_zh ?? row.nameZh ?? '').trim()
  const nameEn = String(row.name_en ?? row.nameEn ?? '').trim()
  if (!value || !slug || !nameEn) return null
  if (requireZh && !nameZh) return null
  return {
    id: row.id ?? null,
    value,
    slug,
    nameZh,
    nameEn,
    position: Number.isFinite(Number(row.position)) ? Number(row.position) : 0,
    isActive: row.is_active ?? row.isActive ?? true,
  }
}

export function toAdminFabricType(row) {
  return parseTypeRow(row, true)
}

export function toPublicFabricType(row) {
  const type = parseTypeRow(row, false)
  if (!type) return null
  return {
    value: type.value,
    slug: type.slug,
    nameEn: type.nameEn,
    position: type.position,
    isActive: type.isActive,
  }
}

export function nextFabricTypePosition(types = []) {
  const highest = (types || []).reduce(
    (max, type) => Math.max(max, Number.isFinite(Number(type?.position)) ? Number(type.position) : 0),
    0
  )
  return Math.min(highest + 10, 999999)
}

export function fabricTypeIdentity(nameEn) {
  const slug = fabricFilterSlug(nameEn)
  return { slug, value: slug }
}

export function fabricTypeNameConflict(types = [], candidate = {}) {
  const others = (types || []).filter(type => type && type.id !== candidate.id)
  const zh = normalizeName(candidate.nameZh)
  const en = normalizeName(candidate.nameEn)
  if (!zh) return '请填写中文名称'
  if (!en) return '请填写英文名称'
  if (RESERVED_ZH_NAMES.has(String(candidate.nameZh ?? '').trim())) return '该中文名称是保留名称，请更换'
  if (others.some(type => normalizeName(type.nameZh) === zh)) return '已有相同中文名称的布种'
  if (others.some(type => normalizeName(type.nameEn) === en)) return '已有相同英文名称的布种'
  if (canonicalFabricType(candidate.nameZh, others) || canonicalFabricType(candidate.nameEn, others)) {
    return '名称与已有布种或旧称重复'
  }
  // Updates never change the stored slug; only a new type needs a free URL id.
  const current = candidate.id ? (types || []).find(type => type && type.id === candidate.id) : null
  if (current) return ''
  const slug = fabricTypeIdentity(candidate.nameEn).slug
  if (!slug || RESERVED_SLUGS.has(slug)) return '英文名称对应的网址标识不可用，请更换英文名称'
  const takenSlugs = new Set()
  for (const type of others) {
    if (type.slug) takenSlugs.add(type.slug)
    for (const alias of FABRIC_TYPE_ALIASES[type.value] || []) {
      takenSlugs.add(fabricFilterSlug(alias))
    }
  }
  if (takenSlugs.has(slug)) return '英文名称与已有布种的网址标识重复'
  return ''
}

export function fabricTypeUsage(products = [], types = []) {
  const counts = new Map((types || []).map(type => [type.slug, 0]))
  let unknown = 0
  for (const product of products || []) {
    const type = findFabricType(fabricTypeSpecification(product), types)
    if (type) counts.set(type.slug, (counts.get(type.slug) || 0) + 1)
    else unknown += 1
  }
  return { counts, unknown }
}

export function fabricTypeChangeError(effectiveProduct, previousProduct, types = []) {
  const nextType = findFabricType(fabricTypeSpecification(effectiveProduct), types)
  if (!nextType || nextType.isActive !== false) return ''
  if (previousProduct) {
    const previousType = findFabricType(fabricTypeSpecification(previousProduct), types)
    if (previousType && previousType.slug === nextType.slug) return ''
  }
  return `布种「${nextType.nameZh}」已停用，请选择其他启用的布种`
}

export function filterFabricCatalog(products = [], types = [], requestedType = '') {
  const normalizedTypes = (types || []).filter(Boolean)
  const requested = String(requestedType || '')
  const selectedType = requested === UNKNOWN_FABRIC_TYPE ? null : findFabricType(requested, normalizedTypes)
  const typeId = requested === UNKNOWN_FABRIC_TYPE ? UNKNOWN_FABRIC_TYPE : selectedType?.slug || ''
  const countsByType = new Map(normalizedTypes.map(type => [type.slug, 0]))
  let unknown = 0
  const matched = []
  for (const product of products || []) {
    const entry = findFabricType(fabricTypeSpecification(product), normalizedTypes)
    const productTypeId = entry ? entry.slug : UNKNOWN_FABRIC_TYPE
    if (entry) countsByType.set(entry.slug, (countsByType.get(entry.slug) || 0) + 1)
    else unknown += 1
    if (typeId && typeId !== productTypeId) continue
    matched.push({
      id: product.id,
      fabric: {
        typeId: productTypeId,
        type: entry ? entry.nameZh : UNKNOWN_FABRIC_TYPE_LABEL,
        typeEn: entry ? entry.nameEn : '',
        momme: fabricMomme(product),
      },
    })
  }
  const catalogTypes = normalizedTypes
    .map(type => ({
      id: type.slug,
      label: type.nameZh,
      nameEn: type.nameEn,
      count: countsByType.get(type.slug) || 0,
      isActive: type.isActive !== false,
    }))
    .filter(type => type.count > 0 || type.id === typeId)
  if (unknown > 0 || typeId === UNKNOWN_FABRIC_TYPE) {
    catalogTypes.push({
      id: UNKNOWN_FABRIC_TYPE,
      label: UNKNOWN_FABRIC_TYPE_LABEL,
      nameEn: '',
      count: unknown,
      isActive: true,
    })
  }
  return {
    matched,
    fabricCatalog: {
      type: typeId,
      total: (products || []).length,
      unknown,
      types: catalogTypes,
    },
  }
}
