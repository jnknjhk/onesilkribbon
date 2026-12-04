'use client'
import { useState } from 'react'
import { FABRIC_TYPE_OPTIONS } from '@/lib/fabric'
import { api } from '../../lib/api'
import { FABRIC_CATEGORY_ENDPOINT, UNCLASSIFIED_CATEGORY, adminFabricTypeLabel } from '../../lib/fabric-categories'
import { Button, Checkbox, Field, Input, Modal, Select, useToast, styles as s } from '../../ui'
import styles from './fabric-categories.module.css'

export default function FabricCategoryManager({ categories, onClose, onSaved }) {
  const [editing, setEditing] = useState(null)
  const [removing, setRemoving] = useState(null)
  const [destination, setDestination] = useState('')
  const [busy, setBusy] = useState(false)
  const toast = useToast()
  const owners = new Map(categories.flatMap(category => category.types.map(type => [type, category])))

  async function submit(body, message) {
    setBusy(true)
    try {
      await api(FABRIC_CATEGORY_ENDPOINT, { method: 'POST', body })
      setEditing(null)
      setRemoving(null)
      toast.success(message)
      onSaved(body.action === 'remove' ? body.id : null)
    } catch (error) {
      toast.error(error.message)
    } finally {
      setBusy(false)
    }
  }

  function save(e) {
    e.preventDefault()
    const { id, name, position, types } = editing
    if (!name.trim()) { toast.error('请输入类目名称'); return }
    return submit({
      action: 'save', id, name, position: position === '' ? null : Number(position), types,
    }, id ? '类目已更新' : '类目已创建')
  }

  return (
    <>
      <Modal open title="面料类目管理" onClose={onClose} width={620}
        footer={<Button variant="primary" icon="plus"
          onClick={() => setEditing({ id: null, name: '', position: '', types: [] })}>新建类目</Button>}>
        <div className={s.stack}>
          {categories.length === 0 && <p className={s.muted}>还没有面料类目</p>}
          {categories.map(category => (
            <div key={category.id} className={styles.categoryRow}>
              <div>
                <strong>{category.name}</strong>
                <div className={s.cellSub}>{category.types.length
                  ? category.types.map(adminFabricTypeLabel).join('、')
                  : '仅手动归类'}</div>
              </div>
              <div className={styles.actions}>
                <Button size="sm" onClick={() => setEditing(category)} aria-label={`编辑${category.name}`}>编辑</Button>
                <Button size="sm" variant="dangerGhost" onClick={() => {
                  setDestination('')
                  setRemoving(category)
                }} aria-label={`移除${category.name}`}>移除</Button>
              </div>
            </div>
          ))}
        </div>
      </Modal>

      {editing && <Modal open title={editing.id ? `编辑「${editing.name || '类目'}」` : '新建面料类目'}
        onClose={busy ? undefined : () => setEditing(null)} width={620}
        footer={<>
          <Button disabled={busy} onClick={() => setEditing(null)}>取消</Button>
          <Button variant="primary" type="submit" form="fabric-category-form" loading={busy}>保存</Button>
        </>}>
        <form id="fabric-category-form" className={s.stack} onSubmit={save}>
          <div className={s.grid2}>
            <Field label="类目名称" required>
              <Input value={editing.name} onChange={e => setEditing({ ...editing, name: e.target.value })}
                maxLength={40} required />
            </Field>
            <Field label="排序" hint="数字越小越靠前，新类目留空时排在最后。">
              <Input type="number" min={0} max={999999} step={1} value={editing.position}
                onChange={e => setEditing({ ...editing, position: e.target.value })} />
            </Field>
          </div>
          <fieldset className={styles.typesField}>
            <legend>自动归入的布种</legend>
            <div className={s.cellSub}>勾选已有归属的布种会移动它的自动归类规则。</div>
            <div className={styles.typeOptions}>
              {FABRIC_TYPE_OPTIONS.map(({ value }) => {
                const owner = owners.get(value)
                const checked = editing.types.includes(value)
                return <Checkbox key={value} checked={checked} disabled={busy}
                  onChange={selected => setEditing(current => ({
                    ...current,
                    types: selected ? [...current.types, value] : current.types.filter(type => type !== value),
                  }))}>
                  <span>{adminFabricTypeLabel(value)}
                    {owner && owner.id !== editing.id && <span className={s.cellSub}> · {owner.name}</span>}
                  </span>
                </Checkbox>
              })}
            </div>
          </fieldset>
        </form>
      </Modal>}

      {removing && <Modal open title={`移除「${removing.name}」`} onClose={busy ? undefined : () => setRemoving(null)}
        footer={<>
          <Button disabled={busy} onClick={() => setRemoving(null)}>取消</Button>
          <Button variant="danger" loading={busy} disabled={!destination}
            onClick={() => submit({ action: 'remove', id: removing.id, destination }, '类目已移除')}>确认移除</Button>
        </>}>
        <Field label="该类目的商品去向" hint="选择其他类目会同时转移自动归类规则。">
          <Select value={destination} onChange={e => setDestination(e.target.value)}>
            <option value="">请选择去向</option>
            <option value={UNCLASSIFIED_CATEGORY}>待分类</option>
            {categories.filter(category => category.id !== removing.id).map(category => (
              <option key={category.id} value={category.id}>{category.name}</option>
            ))}
          </Select>
        </Field>
      </Modal>}
    </>
  )
}
