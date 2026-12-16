'use client'
import { useRef, useState } from 'react'
import { displayImageUrl } from '@/lib/display-image-admin'
import MediaPicker from '../../MediaPicker'
import { Card, Modal, Button, Select, Notice, styles as s } from '../../ui'
import { promote, updatePhoto } from './product-presentation'
import p from './products.module.css'

const sources = { product:'商品图库',option:'选项',sku:'规格' }

export default function ProductImagesCard({ photos, images, setImages, setAttrConfig, setSkus, view, liveUrl }) {
  const [picker,setPicker] = useState(null)
  const [current,show] = useState('')
  const [failed,setFailed] = useState({})
  const [preview,setPreview] = useState(null)
  const dragging = useRef(null)
  const selected = photos.find(item=>item.url===current)
  const choice = view.previews[preview]
  const broken = photos.filter(photo=>failed[photo.url])
  const bindings = {setImages,setAttrConfig,setSkus}
  function reorder(from,to) {
    if (from==null || to==null || from===to || to<0 || to>=images.length) return
    const next = [...images]
    next.splice(to,0,...next.splice(from,1))
    setImages(next)
  }
  function pick(urls) {
    if (picker==='add') setImages(prev=>[...prev,...urls.filter(u=>!prev.includes(u))])
    else if (picker && urls[0]) updatePhoto(picker,urls[0],bindings)
    setPicker(null)
  }
  return <Card title={'商品图片 · ' + photos.length} subtitle="点图管理用途，拖动或使用箭头排序商品图。"
    actions={<><Button size="sm" onClick={()=>setPreview(view.fabric?.catalogueOnly ? -1 : 0)}>顾客预览</Button>
      <Button size="sm" icon="plus" onClick={()=>setPicker('add')}>上传图片</Button></>}>
    {broken.length>0 && <Notice tone="warning">{broken.length} 张图片加载失败，请检查链接或替换图片。</Notice>}
    <div className={p.photos}>
      {photos.map(({url,refs},i)=>{
        const index = refs.find(r=>r.kind==='product')?.index
        const labels = [...new Set(refs.filter(r=>r.kind!=='product').map(r=>r.label))]
        return <div key={url} className={p.photo} draggable={index!=null}
          onDragStart={e=>{dragging.current=index;e.dataTransfer.setData('text/plain',String(index))}}
          onDragEnd={()=>{dragging.current=null}}
          onDragOver={e=>{if(index!=null && dragging.current!=null)e.preventDefault()}}
          onDrop={e=>{e.preventDefault();reorder(dragging.current,index);dragging.current=null}}>
          <button type="button" className={p.photoOpen} onClick={()=>show(url)} aria-label={'查看图片 ' + (i+1)}>
            <img src={displayImageUrl(url,320)} alt="" draggable={false} onError={()=>setFailed(v=>({...v,[url]:true}))}
              onLoad={()=>setFailed(v=>v[url]?{...v,[url]:false}:v)}/>
            <span>{failed[url]?'加载失败':index===0?'主图':index!=null?'商品图':refs[0].kind==='sku'?'规格图':refs[0].colour?'颜色图':'选项图'}</span>
          </button>
          <small title={labels.join('、')}>{labels[0] || '通用'}{labels.length>1 && ' 等 '+labels.length+' 项'}</small>
          {index!=null && images.length>1 && <div className={p.row} style={{justifyContent:'center'}}>
            <Button iconOnly size="sm" variant="ghost" icon="chevronLeft" title="前移" aria-label={'前移商品图 ' + (i+1)} disabled={index===0} onClick={()=>reorder(index,index-1)}/>
            <Button iconOnly size="sm" variant="ghost" icon="chevronRight" title="后移" aria-label={'后移商品图 ' + (i+1)} disabled={index===images.length-1} onClick={()=>reorder(index,index+1)}/>
          </div>}
          {index!==0 && <Button size="sm" variant="ghost" onClick={()=>setImages(promote(images,url))}>设为主图</Button>}
        </div>
      })}
      {!photos.length && <button className={s.imgAdd} onClick={()=>setPicker('add')}>＋ 添加图片</button>}
    </div>
    <Modal open={!!selected} onClose={()=>show('')} title="图片与关联用途" width={540}>
      {selected && <div className={s.stack}>
        <img className={p.large} src={displayImageUrl(current,1200)} alt="商品大图"/>
        <div className={s.fieldHint}>每次只修改所选位置，不删除媒体库文件。移除规格图后，可能重新显示选项图。</div>
        {selected.refs.map((ref,i)=><div className={p.binding} key={i}>
          <strong>{sources[ref.kind]} · {ref.label}</strong>
          {ref.kind==='product' && images.length>1 && <>
            <Button size="sm" disabled={!ref.index} onClick={()=>reorder(ref.index,ref.index-1)}>前移</Button>
            <Button size="sm" disabled={ref.index===images.length-1} onClick={()=>reorder(ref.index,ref.index+1)}>后移</Button>
          </>}
          <Button size="sm" onClick={()=>{show('');setPicker(ref)}}>替换</Button>
          <Button size="sm" variant="dangerGhost" onClick={()=>{updatePhoto(ref,'',bindings);show('')}}>移除</Button>
        </div>)}
      </div>}
    </Modal>
    <Modal open={preview!==null} onClose={()=>setPreview(null)} title="顾客预览 · 当前草稿" width={500}>
      <div className={s.stack}>
        <strong>{view.title || '未命名商品'}</strong>
        {view.previews.length>0 && <Select aria-label="预览规格" value={preview} onChange={e=>setPreview(Number(e.target.value))}>
          {view.fabric?.catalogueOnly && <option value="-1">商品主图</option>}
          {view.previews.map((c,i)=><option key={i} value={i}>{c.label}{c.price ? ' · £'+Number(c.price).toFixed(2)+(view.fabric?' / m':''):''}</option>)}
        </Select>}
        {(choice ? choice.image : images[0]) ? <img className={p.large} src={displayImageUrl(choice ? choice.image : images[0],1200)} alt={choice?.label || '商品主图'}/> :
          <Notice tone="warning">此规格在商品页没有照片</Notice>}
        {view.fabric?.cataloguePrice > 0 && <span>目录价 £{view.fabric.cataloguePrice.toFixed(2)} / 米</span>}
        <div className={s.fieldHint}>预览默认英文名称与选中规格的首图。未启用或未定价的销售规格不展示。</div>
        {liveUrl && <a href={liveUrl} target="_blank" rel="noreferrer">查看网站已发布版本 ↗</a>}
      </div>
    </Modal>
    <MediaPicker open={!!picker} multiple={picker==='add'} namespace="product" onClose={()=>setPicker(null)} onSelect={pick}/>
  </Card>
}
