'use client'
import { useListRequest } from '../../lib/use-list-request'
import { Button, Modal, Notice, SkeletonRows } from '../../ui'
import ProductEditor from './ProductEditor'

export default function QuickProduct({id, close, reload, onCostSaved}) {
  const {data,error,loading,reload:retry} = useListRequest('/api/admin/products?id=' + encodeURIComponent(id))
  if (data?.product?.id !== id || !Array.isArray(data?.skus)) {
    return <Modal drawer open title="编辑商品" onClose={close} width={790}>
      {loading ? <SkeletonRows rows={6}/> : <Notice tone="danger">{error || '商品数据不完整'} <Button onClick={retry}>重试</Button></Notice>}
    </Modal>
  }
  return <ProductEditor product={data.product} initialSkus={data.skus} onAliasSaved={reload} onCostSaved={onCostSaved}
    onClose={close} onSaved={() => {close();reload()}}/>
}
