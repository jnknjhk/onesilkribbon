'use client'
import { useState } from 'react'
import { displayImageUrl } from '@/lib/display-image'
import { fabricColourDisplayName, fabricSkuColour } from '@/lib/fabric'
import { variantImage, skuAttributes } from '@/lib/product-variants'
import MediaPicker from '../../MediaPicker'
import { Card, Input, Checkbox, Button, Modal, styles as s } from '../../ui'
import { colourField, promote } from './product-presentation'
import p from './products.module.css'

export default function ProductSkuTable({ product, skus, attrNames, fabricMode, deletedSkuIds, onUpdate, onUpdateAttr, onCommitAttr, onRemove, onAdd, onBatch }) {
  const [selected,select] = useState(null)
  const [picking,pick] = useState(false)
  const [query,search] = useState('')
  const ribbon = product.collection.includes('ribbon')
  const names = attrNames.length ? attrNames : ribbon ? ['Colour','Width','Length'] : []
  const current = skus[selected]
  const images = current?.images || []
  const title = fabricMode ? '颜色与库存' : product.collection.includes('ribbon') ? '丝带规格与库存' : '价格与库存'
  function editImages(next) { onUpdate(selected,{images:next}) }
  function thumbnail(k) {
    if (!fabricMode) return variantImage(product,k)
    const value = fabricSkuColour(k)
    const option = product.attribute_config.find(a=>colourField(a.name))?.options.find(o=>
      o.value?.trim().normalize('NFKC').toLowerCase()===value.trim().normalize('NFKC').toLowerCase() && o.image?.trim())
    return k.images?.find(src=>src?.trim()) || option?.image
  }
  const term = query.trim().toLowerCase()
  const rows = skus.map((k,i)=>({k,i})).filter(({k})=>!term ||
    [k.colour,k.sku_code,...Object.values(k.attributes),fabricColourDisplayName(fabricSkuColour(k))].join(' ').toLowerCase().includes(term))
  return <Card title={title + ' · ' + skus.length} subtitle={fabricMode?'按米计价，库存可填至 0.1 米。':'每行对应一种可单独销售的规格。'}
    actions={<>{skus.length>0 && <Button size="sm" disabled={!!query} title={query?'清除规格搜索后可批量操作':undefined} onClick={onBatch}>批量调整</Button>}
      <Button size="sm" icon="plus" onClick={()=>{search('');onAdd()}}>{fabricMode?'添加颜色':'添加规格'}</Button></>}>
    {(skus.length>8 || query) && <Input value={query} type="search" aria-label="搜索规格" placeholder="搜索色号、名称或规格" onChange={e=>search(e.target.value)}/>}
    {!rows.length && <div className={s.fieldHint}>{skus.length?'没有匹配的规格':'添加单个规格，或展开规格选项批量生成。'}</div>}
    <div className={p.variants}>
      {rows.map(({k,i})=>{
        const src = thumbnail(k)
        const shade = fabricSkuColour(k)
        const attrs = ribbon ? skuAttributes(product,k) : k.attributes
        const changed = k.id && (Number(k.stock_qty)||0)!==(Number(k._loaded_stock_qty)||0)
        return <div key={k.id || k._temp_id || i} data-variant="" className={p.variant}>
          <button className={p.skuPhoto} aria-label={'管理规格图片 ' + (shade || i+1)} onClick={()=>select(i)}>
            {src ? <img loading="lazy" alt="" src={displayImageUrl(src,160)}/> : '＋图'}
          </button>
          <div className={p.attrs}>
            {names.map((n,j)=><label key={j}>{colourField(n)?'颜色 / 色号':({Width:'宽度',Length:'长度'})[n] || n}
              <Input size="sm" aria-label={n} value={k.attributes[n] ?? attrs[n] ?? (colourField(n)?shade:'')}
                onFocus={e=>{e.currentTarget.dataset.original=e.currentTarget.value}}
                onChange={e=>onUpdateAttr(i,n,e.target.value)}
                onBlur={e=>onCommitAttr?.(i,n,e.target.value,e.currentTarget.dataset.original)}/>
            </label>)}
            {!names.length && <strong>{k.sku_code || shade || '规格 ' + (i+1)}</strong>}
            {fabricMode && <div className={p.swatch}>
              <input type="color" aria-label="选择色值" value={/^#[a-f\d]{6}$/i.test(k.colour_hex)?k.colour_hex:'#D4C5B0'}
                onChange={e=>onUpdate(i,{colour_hex:e.target.value})}/>
              <span>{fabricColourDisplayName(shade) || '未命名'}</span>
              <input aria-label="色值" placeholder="#D4C5B0" maxLength={7} value={k.colour_hex || ''} onChange={e=>onUpdate(i,{colour_hex:e.target.value})}/>
            </div>}
          </div>
          <label>{fabricMode?'价格 (£/米)':'价格 (£)'}
            <Input size="sm" type="number" min="0" step="0.01" value={k.price_gbp ?? ''} placeholder="未定价"
              onChange={e=>onUpdate(i,{price_gbp:e.target.value})}/>
          </label>
          <label>{fabricMode?'库存（米）':'库存'}
            <Input size="sm" type="number" min="0" step={fabricMode?0.1:1} value={k.stock_qty ?? ''}
              onChange={e=>onUpdate(i,{stock_qty:e.target.value})}/>
            {changed && <small>原来 {k._loaded_stock_qty ?? 0}</small>}
          </label>
          <div className={p.skuState}>
            <Checkbox checked={k.is_active!==false} onChange={v=>onUpdate(i,{is_active:v})}>{k.is_active===false?'停用':'启用'}</Checkbox>
            <Button iconOnly size="sm" variant="ghost" icon="trash" aria-label="删除 SKU" onClick={()=>onRemove(i)}/>
          </div>
        </div>
      })}
    </div>
    {!!deletedSkuIds.length && <span className={s.muted}>保存后删除 {new Set(deletedSkuIds).size} 个规格，有订单记录的改为停用。</span>}
    <Modal open={!!current} title="规格图片" onClose={()=>select(null)} width={470}>
      {current && <div className={s.stack}>
        <strong>{Object.values(current.attributes).join(' / ') || current.colour}</strong>
        <div className={s.fieldHint}>优先显示第一张规格图。上传只影响当前规格，移除后会重新使用匹配的选项图。</div>
        {!images.length && thumbnail(current) && <div className={p.binding}>
          <img width="70" src={displayImageUrl(thumbnail(current),160)} alt="继承图片"/>沿用选项或商品图
        </div>}
        {images.map((url,i)=><div key={i} className={p.binding}>
          <img width="70" src={displayImageUrl(url,160)} alt={'规格图 '+(i+1)}/>
          {i===0?'首图':<Button size="sm" onClick={()=>editImages(promote(images,url))}>设为首图</Button>}
          <Button size="sm" onClick={()=>editImages(images.filter((_,j)=>i!==j))}>移除</Button>
        </div>)}
        <Button onClick={()=>pick(true)}>上传或从媒体库选择</Button>
      </div>}
    </Modal>
    <MediaPicker open={picking} multiple namespace="product" onClose={()=>pick(false)}
      onSelect={urls=>editImages([...new Set([...images,...urls])])}/>
  </Card>
}
