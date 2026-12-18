'use client'
// 统一的"选图/传图"弹窗。所有需要图片的地方（商品图、SKU 图、文章封面、网站图片……）
// 都从这里选：图片先进媒体库，之后哪里都能重复选用，不用每个地方各自上传一份。
//
// props: open, onClose, multiple, namespace（'product'|'journal'|'site'|'general'），onSelect(urls[])
import { displayImageUrl } from '@/lib/display-image-admin'
import { useEffect, useRef, useState } from 'react'
import { MEDIA_NAMESPACES, MEDIA_NAMESPACE_LABELS, uploadImages, useMedia } from './lib/use-media'
import { useDebouncedValue } from './lib/use-debounced-value'
import { Modal, Button, SearchInput, Tabs, TabPanel, Notice, EmptyState, Icon, styles as s, cx } from './ui'

const ACCEPT = 'image/jpeg,image/png,image/webp,image/avif,image/gif'

export default function MediaPicker({ open, onClose, multiple = false, namespace = 'general', onSelect }) {
  const [tab, setTab] = useState('library')
  const [search, setSearch] = useState('')
  const [filterNs, setFilterNs] = useState('')
  const debouncedSearch = useDebouncedValue(search, 300)
  const [page, setPage] = useState(1)
  const [picked, setPicked] = useState([]) // [{ id, url }]
  const [uploading, setUploading] = useState(false)
  const [progress, setProgress] = useState(null)
  const [uploadError, setUploadError] = useState('')
  const [dragOver, setDragOver] = useState(false)
  const fileRef = useRef(null)

  useEffect(() => { setPage(1) }, [debouncedSearch, filterNs])
  useEffect(() => {
    if (open) { setPicked([]); setUploadError(''); setDragOver(false) }
  }, [open])

  const { data, loading, error: loadError, reload } = useMedia(page, debouncedSearch, open, { namespace: filterNs })
  const items = data?.media || []
  const totalPages = data?.totalPages || 1

  if (!open) return null

  function toggle(item) {
    if (!multiple) { onSelect([item.url]); onClose(); return }
    setPicked(p => p.some(x => x.id === item.id) ? p.filter(x => x.id !== item.id) : [...p, { id: item.id, url: item.url }])
  }

  async function handleFiles(fileList) {
    const files = Array.from(fileList || []).filter(file => !file.type || file.type.startsWith('image/'))
    if (!files.length) return
    const batch = multiple ? files : files.slice(0, 1)
    setUploading(true); setUploadError('')
    const done = await uploadImages(batch, namespace, setUploadError, setProgress)
    setUploading(false)
    if (fileRef.current) fileRef.current.value = ''
    if (!done.length) return
    if (!multiple) { onSelect([done[0].url]); onClose(); return }
    // 多选：刚传的直接算选中，回到素材库继续挑
    setPicked(p => [...p, ...done.map(m => ({ id: m.id, url: m.url }))])
    setTab('library'); setSearch(''); setFilterNs(''); setPage(1); reload()
  }

  function onDrop(e) {
    e.preventDefault()
    setDragOver(false)
    if (uploading) return
    handleFiles(e.dataTransfer?.files)
  }

  return (
    <Modal open title="选择图片" onClose={onClose} width={860}
      footer={tab === 'library' && <>
        <div style={{ marginRight: 'auto', display: 'flex', gap: 6, alignItems: 'center', fontSize: 13 }} className={s.muted}>
          <Button size="sm" iconOnly icon="chevronLeft" disabled={page <= 1} onClick={() => setPage(p => p - 1)} aria-label="上一页" />
          第 {page} / {totalPages} 页
          <Button size="sm" iconOnly icon="chevronRight" disabled={page >= totalPages} onClick={() => setPage(p => p + 1)} aria-label="下一页" />
        </div>
        <Button onClick={onClose}>取消</Button>
        {multiple && <Button variant="primary" disabled={!picked.length} onClick={() => { onSelect(picked.map(p => p.url)); onClose() }}>使用选中的 {picked.length || ''} 张</Button>}
      </>}>
      <Tabs idPrefix="media-picker" value={tab} onChange={setTab} tabs={[{ key: 'library', label: '媒体库' }, { key: 'upload', label: '上传新图' }]} />
      {(uploadError || loadError) && (
        <Notice tone="danger" style={{ marginBottom: 12 }}>
          {uploadError || `加载失败：${loadError}`}
        </Notice>
      )}
      <TabPanel idPrefix="media-picker" tabKey={tab}>
      {tab === 'library' ? (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', marginBottom: 14 }}>
            <SearchInput value={search} onChange={setSearch} placeholder="按文件名搜索" style={{ flex: '1 1 200px' }} />
            <div className={s.filterPills} role="group" aria-label="按图片分类筛选">
              {MEDIA_NAMESPACES.map(opt => (
                <button
                  key={opt.value || 'all'}
                  type="button"
                  className={cx(s.filterPill, filterNs === opt.value && s.filterPillOn)}
                  onClick={() => setFilterNs(opt.value)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
          {loading ? <div className={s.muted} style={{ padding: 40, textAlign: 'center' }}>加载中…</div>
            : items.length === 0 ? (
              <EmptyState
                icon="image"
                title={filterNs || search ? '当前筛选下没有图片' : '媒体库还是空的'}
                action={filterNs || search
                  ? <Button onClick={() => { setFilterNs(''); setSearch('') }}>查看全部图片</Button>
                  : <Button variant="primary" icon="upload" onClick={() => setTab('upload')}>上传第一张图</Button>}
              />
            ) : (
              <div className={s.imgGrid}>
                {items.map(item => {
                  const on = picked.some(p => p.id === item.id)
                  const nsLabel = MEDIA_NAMESPACE_LABELS[item.namespace]
                  return (
                    <button key={item.id} type="button" className={cx(s.pickTile, on && s.pickTileOn)} onClick={() => toggle(item)} title={item.filename || ''}
                      aria-pressed={multiple ? on : undefined}>
                      <img src={displayImageUrl(item.url, 480)} alt={item.filename || ''} loading="lazy" />
                      {nsLabel && !filterNs && <span className={s.imgBadgeRow}><span className={s.imgPill}>{nsLabel}</span></span>}
                      {on && <span className={s.pickCheck}><Icon name="check" size={14} strokeWidth={3} /></span>}
                    </button>
                  )
                })}
              </div>
            )}
        </>
      ) : (
        <div style={{ padding: '24px 0', display: 'flex', justifyContent: 'center' }}>
          <button
            type="button"
            className={cx(s.imgAdd, dragOver && s.imgDropActive)}
            style={{ width: '100%', maxWidth: 420, aspectRatio: 'auto', padding: '48px 20px' }}
            onClick={() => fileRef.current?.click()}
            onDragOver={e => { e.preventDefault(); setDragOver(true) }}
            onDragLeave={() => setDragOver(false)}
            onDrop={onDrop}
            disabled={uploading}
          >
            <Icon name={uploading ? 'clock' : 'upload'} size={28} />
            <span style={{ color: 'var(--text-2)', fontSize: 14 }}>
              {uploading
                ? (progress ? `正在上传 ${progress.current} / ${progress.total}…` : '上传中…')
                : multiple ? '点击或拖拽图片到这里（可多选）' : '点击或拖拽图片到这里'}
            </span>
            <span>
              归类至「{MEDIA_NAMESPACE_LABELS[namespace] || '通用'}」· {namespace === 'product' ? '保留原图，单张最大 4 MiB' : '会自动压缩，手机原图也可以直接传'}
            </span>
          </button>
          <input ref={fileRef} type="file" accept={ACCEPT} multiple={multiple} onChange={e => handleFiles(e.target.files)} style={{ display: 'none' }} />
        </div>
      )}
      </TabPanel>
    </Modal>
  )
}
