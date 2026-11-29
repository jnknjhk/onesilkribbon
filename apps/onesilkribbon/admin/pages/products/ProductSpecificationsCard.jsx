'use client'
import { Card, Input, Button, Select, styles as s } from '../../ui'
import { FABRIC_COLLECTION, FABRIC_TYPE_OPTIONS, canonicalFabricType, isFabricTypeKey } from '@/lib/fabric'

export default function ProductSpecificationsCard({ specifications, setSpecifications, collection }) {
  const fabric = collection === FABRIC_COLLECTION
  const hasTypeRow = specifications.some(spec => isFabricTypeKey(spec.key))
  const addTypeRow = value => setSpecifications(p => [
    ...p.filter(spec => String(spec.key ?? '').trim() || String(spec.value ?? '').trim()),
    { key: 'Fabric type', value },
  ])
  return (
    <Card title="规格参数" subtitle={fabric
      ? 'Fabric type 使用中英文对照下拉，保存时写入标准英文值；旧中文名和英文拼写变体会自动归并到同一类型。'
      : '显示在商品详情页的 Description 标签里，比如 Material / 100% Pure Mulberry Silk'}>
      <div className={s.stack} style={{ gap: 8 }}>
        {fabric && !hasTypeRow && (
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,2fr) auto', gap: 8 }}>
            <Input value="Fabric type" readOnly aria-label="规格名称" />
            <Select value="" aria-label="Fabric type" onChange={e => addTypeRow(e.target.value)}>
              <option value="">请选择标准类型…</option>
              {FABRIC_TYPE_OPTIONS.map(option => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </Select>
            <span />
          </div>
        )}
        {specifications.map((spec, i) => {
          const typeRow = fabric && isFabricTypeKey(spec.key)
          const rawValue = String(spec.value ?? '').trim()
          const canonical = typeRow ? canonicalFabricType(rawValue) : ''
          const legacy = typeRow && rawValue && !canonical ? rawValue : ''
          return (
            <div key={i} style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,2fr) auto', gap: 8 }}>
              <Input value={spec.key} placeholder="名称，如 Material"
                onChange={e => setSpecifications(p => p.map((x, j) => (j === i ? { ...x, key: e.target.value } : x)))} />
              {typeRow ? (
                <Select value={canonical || legacy} aria-label="Fabric type"
                  onChange={e => setSpecifications(p => p.map((x, j) => (
                    j === i ? { ...x, key: 'Fabric type', value: e.target.value } : x
                  )))}>
                  <option value="">请选择标准类型…</option>
                  {legacy && <option value={legacy}>{legacy}（旧值，待确认）</option>}
                  {FABRIC_TYPE_OPTIONS.map(option => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </Select>
              ) : (
                <Input value={spec.value} placeholder="内容，如 100% Pure Mulberry Silk"
                  onChange={e => setSpecifications(p => p.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} />
              )}
              <Button iconOnly variant="ghost" icon="x" aria-label="删除这一项" disabled={specifications.length <= 1}
                onClick={() => setSpecifications(p => p.filter((_, j) => j !== i))} />
            </div>
          )
        })}
        <div><Button size="sm" variant="ghost" icon="plus" onClick={() => setSpecifications(p => [...p, { key: '', value: '' }])}>添加一项</Button></div>
      </div>
    </Card>
  )
}
