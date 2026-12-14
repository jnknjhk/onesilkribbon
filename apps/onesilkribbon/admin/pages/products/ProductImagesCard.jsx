'use client'
import { displayImageUrl } from '@/lib/display-image'
import { useRef, useState } from 'react'
import MediaPicker from '../../MediaPicker'
import { Card, Badge, Modal, Icon, styles as s, cx } from '../../ui'

export default function ProductImagesCard({ images, onMove, onReorder, onRemove, onAdd }) {
  const [galleryOpen, setGalleryOpen] = useState(false)
  const [preview, show] = useState('')
  const dragging = useRef(null)
  const gridRef = useRef(null)

  // 换位后把焦点跟到移动后的图片上：左移后落在该图的“后移”，右移后落在“前移”，都不会是禁用按钮
  function move(i, d) {
    onMove(i, d)
    requestAnimationFrame(() => {
      const tile = gridRef.current?.children[i + d]
      const btn = tile?.querySelector(d < 0 ? '[aria-label="后移"]' : '[aria-label="前移"]')
      if (btn && !btn.disabled) btn.focus()
    })
  }

  return (
    <Card title="商品图片" subtitle="第一张是主图，拖动排序或用箭头移动，点图片放大。建议 1200×1200">
      <div ref={gridRef} className={cx(s.imgGrid, s.imgGridTiles, s.productImages)}>
        {images.map((url, i) => (
          <div key={`${i}-${url}`} className={cx(s.imgTile, i === 0 && s.imgTileMain)}
            draggable onDragStart={e => { dragging.current = i; e.dataTransfer.setData('text/plain', String(i)) }}
            onDragEnd={() => { dragging.current = null }}
            onDragOver={e => { if (dragging.current != null) e.preventDefault() }}
            onDrop={e => {
              e.preventDefault()
              if (dragging.current != null && dragging.current !== i) onReorder(dragging.current,i)
              dragging.current = null
            }}>
            <button className={s.imageOpen} aria-label={'预览第 ' + (i + 1) + ' 张图片'} onClick={() => show(url)}>
              <img draggable={false} src={displayImageUrl(url, 480)} alt="" />
            </button>
            {i > 0 && <button className={s.mainImage} onClick={() => onReorder(i,0)}>设为主图</button>}
            {i === 0 && <span className={s.imgTileTag}><Badge tone="brand">主图</Badge></span>}
            <div className={s.imgTileTools}>
              <button type="button" className={s.imgTileBtn} disabled={i === 0} onClick={() => move(i, -1)} aria-label="前移"><Icon name="chevronLeft" size={15} /></button>
              <button type="button" className={s.imgTileBtn} disabled={i === images.length - 1} onClick={() => move(i, 1)} aria-label="后移"><Icon name="chevronRight" size={15} /></button>
              <button type="button" className={s.imgTileBtn} onClick={() => onRemove(i)} aria-label="移除"><Icon name="trash" size={15} /></button>
            </div>
          </div>
        ))}
        <button type="button" className={s.imgAdd} onClick={() => setGalleryOpen(true)}>
          <Icon name="plus" size={22} /><span>添加图片</span>
        </button>
      </div>
      <Modal open={!!preview} title="图片预览" width={800} onClose={() => show('')}>
        {preview && <img className={s.zoomImage} src={displayImageUrl(preview, 1200)} alt="商品大图" />}
      </Modal>
      <MediaPicker open={galleryOpen} multiple namespace="product" onClose={() => setGalleryOpen(false)} onSelect={onAdd} />
    </Card>
  )
}
