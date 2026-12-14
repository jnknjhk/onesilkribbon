'use client'
import { useState } from 'react'
import { FABRIC_COLLECTION } from '@/lib/fabric'
import { adminFabricTypeLabel, UNCLASSIFIED_CATEGORY } from '../../lib/fabric-categories'
import { Card, Button, Notice, SkeletonRows, styles as s } from '../../ui'
import FabricCategoryManager from './FabricCategoryManager'

export default function Categories({data, loading, reload, set}) {
  const [editing, edit] = useState(false)
  const catalog = data?.fabricCatalog
  if (!data) return loading ? <SkeletonRows rows={4}/> : null
  if (!catalog) return <Notice>面料类目尚未启用。</Notice>
  function open(id) {
    set({view:'list',productId:'',filter:'',collection:FABRIC_COLLECTION,fabricCategory:id,fabricType:'',q:'',status:'',page:1},{replace:false})
  }
  return <Card title="真丝面料" subtitle="选择分类查看商品，勾选商品可批量调整归属。"
    actions={<Button icon="edit" onClick={() => edit(true)}>管理类目</Button>}>
    <div className={s.tiles}>
      {[...catalog.categories,{id:UNCLASSIFIED_CATEGORY,name:'待分类',count:catalog.unclassified,types:[]}].map(c =>
        <button key={c.id} className={s.market} onClick={() => open(c.id)}>
          <strong>{c.name} · {c.count} 款</strong>
          <span>{c.types.map(adminFabricTypeLabel).join('、') || '查看商品'}</span>
        </button>)}
    </div>
    {editing && <FabricCategoryManager categories={catalog.categories} onClose={() => edit(false)} onSaved={reload}/>}
  </Card>
}
