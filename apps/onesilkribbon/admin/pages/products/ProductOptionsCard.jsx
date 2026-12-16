'use client'
import { displayImageUrl } from '@/lib/display-image-admin'
import { useState } from 'react'
import MediaPicker from '../../MediaPicker'
import { Card, Field, Input, Button, Icon, styles as s } from '../../ui'
import { optObj } from './product-editor-helpers'

export default function ProductOptionsCard({
  attrConfig, setAttrConfig, onGenerate, catalogueOnly,
  onRenameAttribute, onRenameOption, onRemoveAttribute, onRemoveOption,
}) {
  const updateAttr = (i, fn) => setAttrConfig(p => p.map((a, j) => (j === i ? fn(a) : a)))
  const updateOpt = (ai, oi, patch) => updateAttr(ai, a => ({
    ...a,
    options: a.options.map((o, k) => (k === oi ? { ...optObj(o), ...patch } : o)),
  }))
  const nameCounts = new Map()
  attrConfig.forEach(attr => {
    const name = String(attr.name ?? '').trim()
    if (name) nameCounts.set(name, (nameCounts.get(name) || 0) + 1)
  })
  const duplicateNames = new Set([...nameCounts].filter(([, count]) => count > 1).map(([name]) => name))

  function updateAttrName(ai, next) {
    const attr = attrConfig[ai]
    const previous = attr._originalName ?? attr.name
    const name = next.trim()
    const collision = Boolean(name) && attrConfig.some((a, j) => j !== ai && a.name.trim() === name)
    if (!collision && name && previous && previous !== name) onRenameAttribute?.(previous, name)
    updateAttr(ai, a => ({
      ...a,
      name: next,
      _originalName: name && !collision ? name : previous,
    }))
  }

  function updateOptionValue(ai, oi, next) {
    const attr = attrConfig[ai]
    const option = optObj(attr.options[oi])
    const previous = option._originalValue ?? option.value
    const value = next.trim()
    const collision = Boolean(value) &&
      attr.options.some((o, k) => k !== oi && optObj(o).value.trim() === value)
    if (!collision && value && previous && previous !== value && attr.name.trim()) {
      onRenameOption?.(attr.name.trim(), previous, value)
    }
    updateOpt(ai, oi, {
      value: next,
      _originalValue: value && !collision ? value : previous,
    })
  }

  function deleteAttr(ai) {
    const attr = attrConfig[ai]
    const name = String(attr._originalName || attr.name || '').trim()
    if (name) onRemoveAttribute?.(name)
    setAttrConfig(p => p.filter((_, j) => j !== ai))
  }

  function deleteOption(ai, oi) {
    const attr = attrConfig[ai]
    const option = optObj(attr.options[oi])
    const value = option._originalValue ?? option.value
    if (attr.name.trim() && String(value ?? '').trim()) onRemoveOption?.(attr.name.trim(), value)
    updateAttr(ai, a => ({ ...a, options: a.options.filter((_, k) => k !== oi) }))
  }

  return (
    <Card title="选项" subtitle="顾客在商品页可以选的项目，比如颜色、宽度、长度"
      actions={!catalogueOnly && attrConfig.length > 0 && <Button size="sm" variant="primary" icon="layers" onClick={onGenerate}>按选项生成规格</Button>}>
      <div className={s.stack}>
        {attrConfig.length === 0 && <div className={s.muted} style={{ fontSize: 14 }}>还没有选项。只有一种规格的商品可以不加选项，直接添加一个规格。</div>}
        {attrConfig.map((attr, ai) => {
          const attrName = String(attr.name ?? '').trim()
          const optionCounts = new Map()
          ;(attr.options || []).map(optObj).forEach(option => {
            const value = String(option.value ?? '').trim()
            if (value) optionCounts.set(value, (optionCounts.get(value) || 0) + 1)
          })
          const duplicateOption = value => {
            const text = String(value ?? '').trim()
            return Boolean(text) && (optionCounts.get(text) || 0) > 1
          }
          return (
          <div key={ai} style={{ border: '1px solid var(--border)', borderRadius: 'var(--radius)', padding: 14 }}>
            <div style={{ display: 'flex', gap: 10, flexWrap:'wrap', alignItems: 'flex-end', marginBottom: 12 }}>
              <Field label="选项名称" style={{ flex: "1 1 140px", minWidth:0 }}
                error={attrName && duplicateNames.has(attrName) ? '选项名称重复' : undefined}>
                <Input value={attr.name} placeholder="例如：颜色、宽度、长度" aria-invalid={attrName && duplicateNames.has(attrName) || undefined}
                  onChange={e => updateAttrName(ai, e.target.value)} />
              </Field>
              <Button variant="dangerGhost" icon="trash" onClick={() => deleteAttr(ai)}>删除选项</Button>
            </div>
            <div className={s.fieldLabel} style={{ marginBottom: 6 }}>选项值</div>
            <div className={s.stack} style={{ gap: 8 }}>
              {attr.options.map((opt, oi) => (
                <div key={oi} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <Input value={optObj(opt).value} placeholder={`选项值 ${oi + 1}`} aria-invalid={duplicateOption(optObj(opt).value) || undefined}
                    onChange={e => updateOptionValue(ai, oi, e.target.value)} />
                  <OptionImage image={optObj(opt).image} onChange={url => updateOpt(ai, oi, { image: url })} />
                  <Button iconOnly variant="ghost" icon="x" aria-label="删除这个值" disabled={attr.options.length <= 1}
                    onClick={() => deleteOption(ai, oi)} />
                </div>
              ))}
            </div>
            {optionCounts.size > 0 && [...optionCounts].some(([, count]) => count > 1) &&
              <div className={s.fieldHint} style={{ color: 'var(--danger)', marginTop: 6 }}>有重复的选项值，请修改为不同名称</div>}
            <Button size="sm" variant="ghost" icon="plus" style={{ marginTop: 8 }}
              onClick={() => updateAttr(ai, a => ({ ...a, options: [...a.options, { value: '', image: '' }] }))}>添加值</Button>
          </div>
          )
        })}
        <div><Button icon="plus" onClick={() => setAttrConfig(p => [...p, { name: '', options: [{ value: '', image: '' }] }])}>添加选项</Button></div>
        <p className={s.muted} style={{ fontSize: 12, lineHeight: 1.7 }}>
          删除选项会同时从已有规格移除这个属性；删除选项值会移除使用该值的规格（有订单记录的保存时改为停用）。
          组合重复时保存会提示重新生成。
        </p>
      </div>
    </Card>
  )
}

// 选项值的配图（单张）
function OptionImage({ image, onChange }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      {image ? (
        <span style={{ position: 'relative', flexShrink: 0 }}>
          <button type="button" className={s.imgBtn} onClick={() => setOpen(true)} title="点击更换" aria-label="点击更换">
            <img src={displayImageUrl(image, 160)} alt="" className={s.thumb} style={{ width: 38, height: 38 }} />
          </button>
          <button type="button" className={s.imgRemove} onClick={() => onChange('')} aria-label="移除配图">
            <Icon name="x" size={10} strokeWidth={3} />
          </button>
        </span>
      ) : (
        <button type="button" className={s.imgAdd} style={{ width: 38, height: 38, flexShrink: 0 }} onClick={() => setOpen(true)} title="给这个值配一张图" aria-label="添加配图">
          <Icon name="image" size={16} />
        </button>
      )}
      <MediaPicker open={open} namespace="product" onClose={() => setOpen(false)} onSelect={urls => onChange(urls[0])} />
    </>
  )
}
