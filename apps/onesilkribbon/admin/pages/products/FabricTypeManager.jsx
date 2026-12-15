'use client'
import { useState } from 'react'
import {
  ADMIN_FABRIC_TYPES_ENDPOINT,
  UNKNOWN_FABRIC_TYPE_LABEL,
} from '@/lib/fabric-types'
import { api } from '../../lib/api'
import { useListRequest } from '../../lib/use-list-request'
import {
  Badge, Button, Checkbox, Field, Input, Modal, Notice, Select, SkeletonRows, useToast, styles as s,
} from '../../ui'
import styles from './fabric-types.module.css'

export default function FabricTypeManager({ onClose, onSaved }) {
  const toast = useToast()
  const { data, loading, error, reload } = useListRequest(ADMIN_FABRIC_TYPES_ENDPOINT)
  const [editing, setEditing] = useState(null)
  const [removing, setRemoving] = useState(null)
  const [replacementId, setReplacementId] = useState('')
  const [busy, setBusy] = useState(false)
  const types = data?.types || []

  async function submit(body, message) {
    setBusy(true)
    try {
      const result = await api(ADMIN_FABRIC_TYPES_ENDPOINT, { method: 'POST', body })
      setEditing(null)
      setRemoving(null)
      toast.success(message(result))
      reload()
      onSaved?.()
    } catch (error) {
      toast.error(error.message)
    } finally {
      setBusy(false)
    }
  }

  function save(e) {
    e.preventDefault()
    if (busy) return
    const { id, nameZh, nameEn, isActive } = editing
    if (!nameZh.trim()) { toast.error('请输入中文名称'); return }
    if (!nameEn.trim()) { toast.error('请输入英文名称'); return }
    submit(
      { action: id ? 'update' : 'create', id: id || undefined, nameZh, nameEn, isActive },
      () => id ? '布种已更新' : '布种已新增',
    )
  }

  function toggle(type) {
    if (busy) return
    submit(
      { action: 'update', id: type.id, nameZh: type.nameZh, nameEn: type.nameEn, isActive: !(type.isActive !== false) },
      () => type.isActive !== false ? `「${type.nameZh}」已停用` : `「${type.nameZh}」已启用`,
    )
  }

  function move(index, direction) {
    if (busy) return
    const target = index + direction
    if (target < 0 || target >= types.length) return
    const ids = types.map(type => type.id)
    ;[ids[index], ids[target]] = [ids[target], ids[index]]
    submit({ action: 'reorder', ids }, () => '布种顺序已更新')
  }

  function remove() {
    if (busy || !replacementId) return
    const target = types.find(type => type.id === replacementId)
    submit(
      { action: 'delete', id: removing.id, replacementId },
      result => `已删除「${removing.nameZh}」，${result?.result?.migratedProducts ?? 0} 款商品已迁移到「${target?.nameZh || '所选布种'}」`,
    )
  }

  return (
    <>
      <Modal open title="布种管理" onClose={busy ? undefined : onClose} width={680}
        footer={<Button variant="primary" icon="plus" disabled={busy || !data}
          onClick={() => setEditing({ id: null, nameZh: '', nameEn: '', isActive: true })}>新建布种</Button>}>
        {error && <Notice tone="danger">布种列表加载失败：{error} <Button size="sm" onClick={reload}>重试</Button></Notice>}
        {!data && !error ? <SkeletonRows rows={5} /> : data && (
          <div className={s.stack}>
            <p className={s.muted}>
              中文名称仅后台可见；英文名称用于前台显示。修改名称不会改动商品已选的布种，删除布种前必须选择替换布种。
            </p>
            {types.length === 0 && <p className={s.muted}>还没有布种</p>}
            {types.map((type, index) => (
              <div key={type.id} className={styles.typeRow}>
                <div>
                  <strong>{type.nameZh}</strong>
                  <span className={styles.enName}>{type.nameEn}</span>
                  {type.isActive === false && <Badge tone="neutral">已停用</Badge>}
                  <div className={s.cellSub}>{type.count || 0} 款商品</div>
                </div>
                <div className={styles.actions}>
                  <Button size="sm" iconOnly icon="arrowUp" aria-label={`上移${type.nameZh}`}
                    disabled={busy || index === 0} onClick={() => move(index, -1)} />
                  <Button size="sm" iconOnly icon="arrowDown" aria-label={`下移${type.nameZh}`}
                    disabled={busy || index === types.length - 1} onClick={() => move(index, 1)} />
                  <Button size="sm" onClick={() => setEditing({
                    id: type.id, nameZh: type.nameZh, nameEn: type.nameEn, isActive: type.isActive !== false,
                  })}>编辑</Button>
                  <Button size="sm" disabled={busy} onClick={() => toggle(type)}>
                    {type.isActive === false ? '启用' : '停用'}
                  </Button>
                  <Button size="sm" variant="dangerGhost" disabled={busy} onClick={() => {
                    setReplacementId('')
                    setRemoving(type)
                  }}>删除</Button>
                </div>
              </div>
            ))}
            {!!data.unknown && (
              <p className={s.muted}>另有 {data.unknown} 款商品的布种待确认（{UNKNOWN_FABRIC_TYPE_LABEL}），可在商品编辑中重新选择布种。</p>
            )}
          </div>
        )}
      </Modal>

      {editing && <Modal open title={editing.id ? `编辑布种「${editing.nameZh}」` : '新建布种'}
        onClose={busy ? undefined : () => setEditing(null)} width={520}
        footer={<>
          <Button disabled={busy} onClick={() => setEditing(null)}>取消</Button>
          <Button variant="primary" type="submit" form="fabric-type-form" loading={busy}>保存</Button>
        </>}>
        <form id="fabric-type-form" className={s.stack} onSubmit={save}>
          <Field label="中文名称" hint="仅后台显示，最多 60 个字符。" required>
            <Input value={editing.nameZh} maxLength={60} required disabled={busy}
              onChange={e => setEditing({ ...editing, nameZh: e.target.value })} />
          </Field>
          <Field label="英文名称" hint={editing.id ? '前台显示名称；网址标识保持不变，不影响已有链接。' : '前台显示名称，同时生成不可更改的布种网址标识。'} required>
            <Input value={editing.nameEn} maxLength={120} required disabled={busy}
              onChange={e => setEditing({ ...editing, nameEn: e.target.value })} />
          </Field>
          {editing.id && (
            <Checkbox checked={editing.isActive} disabled={busy}
              onChange={value => setEditing({ ...editing, isActive: value })}>
              启用（停用后新建商品和前台筛选不再显示该布种，已使用它的商品不受影响）
            </Checkbox>
          )}
        </form>
      </Modal>}

      {removing && <Modal open title={`删除布种「${removing.nameZh}」`}
        onClose={busy ? undefined : () => setRemoving(null)} width={520}
        footer={<>
          <Button disabled={busy} onClick={() => setRemoving(null)}>取消</Button>
          <Button variant="danger" loading={busy} disabled={!replacementId || busy} onClick={remove}>确认删除并迁移</Button>
        </>}>
        <div className={s.stack}>
          <Notice tone="warning">
            删除后无法恢复。当前 {removing.count || 0} 款使用「{removing.nameZh}」的商品会全部改为所选替换布种。
          </Notice>
          <Field label="替换布种" hint="请选择接收这些商品的布种。" required>
            <Select value={replacementId} disabled={busy} onChange={e => setReplacementId(e.target.value)}>
              <option value="">请选择替换布种…</option>
              {types.filter(type => type.id !== removing.id).map(type => (
                <option key={type.id} value={type.id}>
                  {type.nameZh} — {type.nameEn}{type.isActive === false ? '（已停用）' : ''} · {type.count || 0} 款
                </option>
              ))}
            </Select>
          </Field>
        </div>
      </Modal>}
    </>
  )
}
