'use client'
import { storefrontCopy } from '@/lib/storefront-copy'
import { useState } from 'react'
import { api } from '../../lib/api'
import { slugify } from '../../lib/format'
import { Button, ButtonLink, Card, Field, Input, Notice, Textarea, useToast, styles as s } from '../../ui'
import { nextNameSlug } from './product-editor-helpers'

function InternalNameField({ productId, initialName, onDirty, onSaved }) {
  const toast = useToast()
  const [value, setValue] = useState(initialName)
  const [saved, setSaved] = useState(initialName)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  async function save() {
    setSaving(true)
    setError('')
    try {
      const result = await api('/api/admin/products', { method: 'PATCH', body: { id: productId, internal_name: value.trim() } })
      setValue(result.internal_name)
      setSaved(result.internal_name)
      onDirty(false)
      onSaved?.()
      toast.success('内部中文名已保存')
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  const isDirty = value.trim() !== saved

  return (
    <Field label="内部中文名" hint={isDirty ? '有未保存的内部中文名：按回车或点右侧「保存中文名」，或点「恢复原值」。' : '仅你的后台账号可见，用于搜索和打包核对。'}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <Input value={value} aria-label="内部中文名" maxLength={100} disabled={saving}
          onKeyDown={event => {
            if (event.key === 'Enter' && isDirty && !saving) {
              event.preventDefault()
              save()
            }
          }}
          onChange={event => {
            setValue(event.target.value)
            onDirty(event.target.value.trim() !== saved)
          }} style={{ flex: '1 1 180px' }} />
        <Button size="sm" variant={isDirty ? 'primary' : 'secondary'} loading={saving} disabled={!isDirty} onClick={save}>保存中文名</Button>
        {isDirty && (
          <Button size="sm" variant="ghost" disabled={saving} onClick={() => { setValue(saved); setError(''); onDirty(false) }}>恢复原值</Button>
        )}
      </div>
      {error && <Notice tone="danger">{error}</Notice>}
    </Field>
  )
}

export default function ProductBasicCard({ form, isNew, setForm, product, slugTouched = false, onAliasDirty, onAliasSaved }) {
  const setF = patch => setForm(p => ({ ...p, ...patch }))
  const manualSlug = isNew && !slugTouched && form.name.trim() !== '' && !slugify(form.name)
  const nameHint = manualSlug
    ? '名称不是英文或数字，请在下方「高级设置 · 商品网址」手动填写网址'
    : storefrontCopy(form.name) !== form.name ? '网站显示为 ' + storefrontCopy(form.name) : undefined

  return (
    <Card title="基本信息" actions={!isNew && product.is_active !== false &&
      <ButtonLink href={'/admin/translations?product=' + encodeURIComponent(product.id)} size="sm" icon="languages">查看商品翻译</ButtonLink>}>
      <div className={s.stack}>
        <Field label="商品名称" required hint={nameHint}>
          <Input value={form.name} placeholder="Mulberry Silk Ribbon"
            onChange={e => {
              const name = e.target.value
              setForm(p => ({
                ...p,
                name,
                slug: nextNameSlug(p.slug, name, { isNew, slugTouched }),
              }))
            }} />
        </Field>
        {typeof product?.internal_name === 'string' && <InternalNameField onDirty={onAliasDirty} onSaved={onAliasSaved} productId={product.id} initialName={product.internal_name} />}
        <Field label="商品描述" hint="显示在商品详情页，写材质、特点、用途">
          <Textarea rows={6} value={form.description} onChange={e => setF({ description: e.target.value })} />
        </Field>

      </div>
    </Card>
  )
}
