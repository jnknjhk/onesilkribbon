'use client'
import { useState } from 'react'
import { api } from '../../lib/api'
import { FABRIC_CATEGORY_ENDPOINT, UNCLASSIFIED_CATEGORY } from '../../lib/fabric-categories'
import { Button, Field, Modal, Select, useToast } from '../../ui'

export default function FabricCategoryMove({ categories, productIds, onClose, onSaved }) {
  const toast = useToast()
  const [destination, setDestination] = useState('')
  const [busy, setBusy] = useState(false)

  async function save() {
    setBusy(true)
    try {
      await api(FABRIC_CATEGORY_ENDPOINT, { method: 'POST', body: { action: 'assign', productIds, destination } })
      toast.success(`已更新 ${productIds.length} 款商品的归类`)
      onSaved()
    } catch (error) {
      toast.error(error.message)
      setBusy(false)
    }
  }

  return (
    <Modal open title={`调整 ${productIds.length} 款商品的类目`} onClose={busy ? undefined : onClose}
      footer={<>
        <Button disabled={busy} onClick={onClose}>取消</Button>
        <Button variant="primary" disabled={!destination} loading={busy} onClick={save}>保存归类</Button>
      </>}>
      <Field label="归类方式">
        <Select value={destination} onChange={e => setDestination(e.target.value)}>
          <option value="">请选择</option>
          <option value="automatic">按布种自动归类</option>
          <option value={UNCLASSIFIED_CATEGORY}>待分类</option>
          {categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
        </Select>
      </Field>
    </Modal>
  )
}
