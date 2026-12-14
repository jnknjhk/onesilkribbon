'use client'
import { useState } from 'react'
import { api } from '../../lib/api'
import { slugify } from '../../lib/format'
import { Button, ButtonLink, Card, Field, Input, Notice, Textarea, useToast, styles as s } from '../../ui'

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

  return (
    <Field label="内部中文名" hint="仅你的后台账号可见，用于搜索和打包核对。">
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <Input value={value} aria-label="内部中文名" maxLength={100} disabled={saving}
          onChange={event => {
            setValue(event.target.value)
            onDirty(event.target.value.trim() !== saved)
          }} style={{ flex: '1 1 180px' }} />
        <Button size="sm" loading={saving} disabled={value.trim() === saved} onClick={save}>保存中文名</Button>
      </div>
      {error && <Notice tone="danger">{error}</Notice>}
    </Field>
  )
}

export default function ProductBasicCard({ form, isNew, setForm, product, onAliasDirty, onAliasSaved }) {
  const setF = patch => setForm(p => ({ ...p, ...patch }))

  return (
    <Card title="基本信息" actions={!isNew && product.is_active !== false &&
      <ButtonLink href={'/admin/translations?product=' + encodeURIComponent(product.id)} size="sm" icon="languages">查看商品翻译</ButtonLink>}>
      <div className={s.stack}>
        <Field label="商品名称" required>
          <Input value={form.name} placeholder="Mulberry Silk Ribbon"
            onChange={e => {
              const name = e.target.value
              setForm(p => ({ ...p, name, slug: isNew ? slugify(name) : p.slug }))
            }} />
        </Field>
        {typeof product?.internal_name === 'string' && <InternalNameField onDirty={onAliasDirty} onSaved={onAliasSaved} productId={product.id} initialName={product.internal_name} />}
        <Field label="商品描述" hint="显示在商品详情页，写材质、特点、用途">
          <Textarea rows={6} value={form.description} onChange={e => setF({ description: e.target.value })} />
        </Field>
        <div className={s.summaryLine}>
          <strong>搜索展示资料</strong>
          <span>{form.name.trim() ? '已填名称' : '缺少名称'}</span>
          <span>{form.slug.trim() ? '已填网址' : '缺少网址'}</span>
          <span>{form.description.replace(/<[^>]+>/g, '').trim() ? '已填介绍' : '缺少介绍'}</span>
        </div>
      </div>
    </Card>
  )
}
