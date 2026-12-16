'use client'
import { Card, Input, Button, Notice, Select, styles as s } from '../../ui'
import { FABRIC_COLLECTION, canonicalFabricType, isFabricTypeKey } from '@/lib/fabric'

const rowStyle = { display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,2fr) auto', gap: 8 }
const typeLabel = type => `${type.nameZh} — ${type.nameEn}`

function FabricTypeSelect({ value, legacy, onChange, fabricTypes, currentInactive }) {
  return (
    <Select value={value} aria-label="面料类型" onChange={onChange}>
      <option value="">{fabricTypes.length ? '请选择布种…' : '布种列表尚未加载'}</option>
      {legacy && <option value={legacy}>{legacy}（旧值，待确认）</option>}
      {currentInactive && (
        <option value={currentInactive.value}>{typeLabel(currentInactive)}（已停用）</option>
      )}
      {fabricTypes.filter(type => type.isActive !== false).map(type => (
        <option key={type.value} value={type.value}>{typeLabel(type)}</option>
      ))}
    </Select>
  )
}

export default function ProductSpecificationsCard({
  specifications, setSpecifications, collection, fabricTypes = [], fabricTypesError = '',
}) {
  const fabric = collection === FABRIC_COLLECTION
  const hasTypeRow = specifications.some(spec => isFabricTypeKey(spec.key))
  const addTypeRow = value => setSpecifications(p => [
    ...p.filter(spec => String(spec.key ?? '').trim() || String(spec.value ?? '').trim()),
    { key: 'Fabric type', value },
  ])
  return (
    <Card title="规格参数" subtitle={fabric
      ? '选择布种，填写姆米、门幅和最大连续裁剪长度。布种名称在布种管理中维护。'
      : '显示在商品详情页的 Description 标签里，比如 Material / 100% Pure Mulberry Silk'}>
      <div className={s.stack} style={{ gap: 8 }}>
        {fabric && fabricTypesError && <Notice tone="danger">布种列表加载失败：{fabricTypesError}</Notice>}
        {fabric && !hasTypeRow && (
          <div style={rowStyle}>
            <Input value="Fabric type" readOnly aria-label="规格名称" />
            <FabricTypeSelect value="" fabricTypes={fabricTypes} onChange={e => addTypeRow(e.target.value)} />
            <span />
          </div>
        )}
        {specifications.map((spec, i) => {
          const typeRow = fabric && isFabricTypeKey(spec.key)
          const rawValue = String(spec.value ?? '').trim()
          const canonical = typeRow ? canonicalFabricType(rawValue, fabricTypes) : ''
          const legacy = typeRow && rawValue && !canonical ? rawValue : ''
          const currentType = typeRow && canonical ? fabricTypes.find(type => type.value === canonical) : null
          const currentInactive = currentType && currentType.isActive === false ? currentType : null
          return (
            <div key={i} style={rowStyle}>
              <Input value={spec.key} placeholder="名称，如 Material" aria-label={`参数名称 ${i + 1}`}
                onChange={e => setSpecifications(p => p.map((x, j) => (j === i ? { ...x, key: e.target.value } : x)))} />
              {typeRow ? (
                <FabricTypeSelect value={canonical || legacy} legacy={legacy} fabricTypes={fabricTypes}
                  currentInactive={currentInactive}
                  onChange={e => setSpecifications(p => p.map((x, j) => (
                    j === i ? { ...x, key: 'Fabric type', value: e.target.value } : x
                  )))} />
              ) : (
                <Input value={spec.value} placeholder="内容，如 100% Pure Mulberry Silk" aria-label={`参数内容 ${i + 1}`}
                  onChange={e => setSpecifications(p => p.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} />
              )}
              <Button iconOnly variant="ghost" icon="x" aria-label={`删除参数 ${i + 1}`} disabled={specifications.length <= 1}
                onClick={() => setSpecifications(p => p.filter((_, j) => j !== i))} />
            </div>
          )
        })}
        <div><Button size="sm" variant="ghost" icon="plus" onClick={() => setSpecifications(p => [...p, { key: '', value: '' }])}>添加一项</Button></div>
      </div>
    </Card>
  )
}
