'use client'
// 内容：文章、网站图片、媒体库。原来是三个分开的菜单。
import { displayImageUrl } from '@/lib/display-image-admin'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAdminConfig } from '../../config'
import { api } from '../../lib/api'
import { date } from '../../lib/format'
import { uploadMedia } from '../../lib/upload-media'
import { useDebouncedQuery, useUrlState } from '../../lib/url-state'
import { useListRequest } from '../../lib/use-list-request'
import {
  MEDIA_NAMESPACES, MEDIA_NAMESPACE_LABELS, formatFileSize, uploadImages, useMedia,
} from '../../lib/use-media'
import MediaPicker from '../../MediaPicker'
import JournalEditor from './JournalEditor'
import {
  PageHeader, Card, Tabs, TabPanel, SearchInput, DataTable, Pager, Badge, Button, ConfirmDialog, EmptyState,
  Modal, Notice, Select, SkeletonRows, Icon, useToast, styles as s, cx,
} from '../../ui'

const DEFAULTS = { tab: '', post: '', page: '1', q: '', ns: '', usage: '' }

export default function ContentPage() {
  const [get, set] = useUrlState(DEFAULTS)
  const tabs = [
    { key: 'journal', label: '文章' },
    { key: 'images', label: '网站图片' },
    { key: 'media', label: '媒体库' },
  ]
  const tab = tabs.some(t => t.key === get('tab')) ? get('tab') : tabs[0].key
  const post = get('post')

  if (tab === 'journal' && post) {
    return <JournalEditor id={post} onBack={() => set({ post: '' })} onCreated={id => set({ post: id })} />
  }

  return (
    <div>
      <PageHeader title="内容" />
      <Tabs idPrefix="content" value={tab} onChange={v => set({ tab: v, page: 1, q: '', ns: '', usage: '' })} tabs={tabs} />
      {tab === 'journal' && <TabPanel idPrefix="content" tabKey="journal"><JournalList get={get} set={set} onOpen={id => set({ post: id }, { replace: false })} /></TabPanel>}
      {tab === 'images' && <TabPanel idPrefix="content" tabKey="images"><SiteImages /></TabPanel>}
      {tab === 'media' && <TabPanel idPrefix="content" tabKey="media"><MediaLibrary get={get} set={set} /></TabPanel>}
    </div>
  )
}

// ── 文章列表 ──────────────────────────────────────────────────────────────────
function JournalList({ get, set, onOpen }) {
  const page = parseInt(get('page'), 10) || 1
  const q = get('q')
  const [search, setSearch] = useDebouncedQuery(q, set)
  const params = new URLSearchParams({ page: String(page) })
  if (q) params.set('q', q)
  const { data, loading, error, reload } = useListRequest(`/api/admin/journal?${params}`)
  const posts = data?.posts || []
  const total = data?.total || 0
  const published = data?.published || 0

  return (
    <>
      <div className={s.toolbar}>
        <SearchInput value={search} onChange={setSearch} placeholder="搜索标题或网址" style={{ flex: 1, minWidth: 220 }} />
        <span className={s.muted} style={{ fontSize: 14 }}>
          {data ? `${total} 篇 · 已发布 ${published} · 草稿 ${total - published}` : '加载中…'}
        </span>
        <Button variant="primary" icon="plus" onClick={() => onOpen('new')}>写新文章</Button>
      </div>
      {error && (
        <Notice tone="danger" style={{ marginBottom: 14 }}>
          文章加载失败：{error} <Button size="sm" onClick={reload}>重试</Button>
        </Notice>
      )}
      <Card padded={false}>
        <DataTable loading={loading && !data} rows={posts} onRowClick={p => onOpen(p.id)}
          empty={<EmptyState icon="file" title={q ? '没有匹配的文章' : '还没有文章'} action={q ? null : <Button variant="primary" icon="plus" onClick={() => onOpen('new')}>写第一篇</Button>} />}
          columns={[
            { key: 't', header: '标题', primary: true, render: p => (
              <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                {p.cover_image ? <img src={displayImageUrl(p.cover_image, 160)} alt="" className={s.thumb} /> : <span className={s.thumb} />}
                <div style={{ minWidth: 0 }}>
                  <div className={s.cellMain}>{p.title || '（无标题）'}</div>
                  <div className={s.cellSub}>{p.category}</div>
                </div>
              </div>
            ) },
            { key: 's', header: '状态', render: p => p.is_published ? <Badge tone="success">已发布</Badge> : <Badge>草稿</Badge> },
            { key: 'd', header: '日期', align: 'right', render: p => <span className={s.muted}>{date(p.published_at || p.created_at)}</span> },
          ]} />
        {data && <Pager page={page} totalPages={data.totalPages} total={data.total} unit="篇" onChange={p => set({ page: p })} />}
      </Card>
    </>
  )
}

// ── 网站图片 ──────────────────────────────────────────────────────────────────
function SiteImages() {
  const cfg = useAdminConfig()
  const toast = useToast()
  const [images, setImages] = useState(null)
  const [fallbacks, setFallbacks] = useState({})
  const [busy, setBusy] = useState({})
  const [failed, setFailed] = useState({})
  const [dragKey, setDragKey] = useState(null)
  const [picker, setPicker] = useState(null)   // 正在给哪个位置选图
  const [confirm, setConfirm] = useState(null) // { key, label }

  const applySiteImages = useCallback(res => {
    const rows = Array.isArray(res) ? res : (Array.isArray(res?.images) ? res.images : [])
    setImages(Object.fromEntries(rows.map(r => [r.key, r.url || null])))
    setFallbacks(res && !Array.isArray(res) && res.fallbacks ? res.fallbacks : {})
  }, [])

  const loadSiteImages = useCallback(async () => {
    try {
      applySiteImages(await api('/api/admin/site-images?withFallbacks=1'))
    } catch (e) {
      toast.error('加载失败：' + e.message)
      setImages(prev => prev ?? {})
    }
  }, [applySiteImages, toast])

  useEffect(() => {
    let active = true
    api('/api/admin/site-images?withFallbacks=1')
      .then(res => { if (active) applySiteImages(res) })
      .catch(e => {
        if (!active) return
        toast.error('加载失败：' + e.message)
        setImages(prev => prev ?? {})
      })
    return () => { active = false }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const knownKeys = useMemo(
    () => new Set((cfg.imageSlots || []).flatMap(group => group.keys.map(item => item.key))),
    [cfg.imageSlots],
  )
  const legacyEntries = useMemo(() => {
    if (!images) return []
    return Object.entries(images).filter(([key, url]) => Boolean(url) && !knownKeys.has(key))
  }, [images, knownKeys])

  async function assign(key, url) {
    if (!key || !url) return
    setBusy(b => ({ ...b, [key]: true }))
    try {
      const d = await api('/api/admin/site-images', { method: 'POST', body: { key, url } })
      setImages(m => ({ ...m, [key]: d.url }))
      setFailed(f => ({ ...f, [key]: false }))
      toast.success('图片已更换，前台已同步刷新')
      loadSiteImages()
    } catch (e) { toast.error('设置失败：' + e.message) }
    setBusy(b => ({ ...b, [key]: false }))
  }

  async function dropFile(key, fileList) {
    const file = Array.from(fileList || []).find(f => !f.type || f.type.startsWith('image/'))
    if (!file || busy[key]) return
    setBusy(b => ({ ...b, [key]: true }))
    try {
      const media = await uploadMedia(file, 'site')
      if (!media?.url) throw new Error('上传未返回图片地址')
      const d = await api('/api/admin/site-images', { method: 'POST', body: { key, url: media.url } })
      setImages(m => ({ ...m, [key]: d.url }))
      setFailed(f => ({ ...f, [key]: false }))
      toast.success('图片已上传并应用到前台')
      loadSiteImages()
    } catch (e) {
      toast.error('上传或设置失败：' + e.message)
    }
    setBusy(b => ({ ...b, [key]: false }))
  }

  async function clear() {
    const { key } = confirm
    setBusy(b => ({ ...b, [key]: true }))
    try {
      await api('/api/admin/site-images', { method: 'DELETE', body: { key } })
      setImages(m => ({ ...m, [key]: null }))
      setFailed(f => ({ ...f, [key]: false }))
      toast.success('已清空，这个位置会显示默认效果')
      loadSiteImages()
    } catch (e) { toast.error('操作失败：' + e.message) }
    setBusy(b => ({ ...b, [key]: false }))
    setConfirm(null)
  }

  if (!images) return <Card><SkeletonRows rows={6} /></Card>

  const totalSlots = cfg.imageSlots.reduce((sum, g) => sum + g.keys.length, 0)
  const customCount = cfg.imageSlots.reduce((sum, g) => sum + g.keys.filter(({ key }) => Boolean(images[key])).length, 0)

  return (
    <div className={s.stack}>
      <Notice tone="info">
        共 {totalSlots} 个前台展示位，已自定义 {customCount} 个；未自定义的位置会显示下方标注的默认图或商品首图。支持点击选图，或直接把图片拖到对应位置替换。
      </Notice>

      {legacyEntries.length > 0 && (
        <Card
          title={`历史遗留位置（${legacyEntries.length} 个）`}
          subtitle="这些旧图片位置前台已不再使用，清空后可在媒体库中删除对应旧图（仅清空引用，不删除原文件）"
        >
          <div className={s.siteSlotGrid}>
            {legacyEntries.map(([key, url]) => (
              <div key={key} className={s.siteSlotCard}>
                <div className={s.siteSlotMedia} style={{ aspectRatio: '16 / 9' }}>
                  <img src={displayImageUrl(url, 480)} alt={key} loading="lazy" />
                  <div className={s.imgBadgeRow}>
                    <span className={cx(s.imgPill, s.imgPillMuted)}>旧位置 · 未使用</span>
                  </div>
                  <div className={s.imgTileTools}>
                    <a className={s.imgTileBtn} href={url} target="_blank" rel="noreferrer" title="查看原图" aria-label="查看原图"><Icon name="external" size={14} /></a>
                    <button type="button" className={s.imgTileBtn} onClick={() => setConfirm({ key, label: `旧位置 ${key}` })} disabled={busy[key]} title="清空引用" aria-label="清空引用"><Icon name="trash" size={14} /></button>
                  </div>
                </div>
                <div className={s.siteSlotMeta}>
                  <div className={s.siteSlotTitle}>{key}</div>
                  <div className={s.siteSlotHint}>清空引用后，原图可从媒体库删除</div>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {cfg.imageSlots.map(group => {
        const groupCustom = group.keys.filter(({ key }) => Boolean(images[key])).length
        return (
          <Card
            key={group.label}
            title={`${group.label}（${groupCustom}/${group.keys.length}）`}
            subtitle={group.desc}
            actions={group.previewHref && (
              <a className={`${s.btn} ${s.btn_secondary} ${s.btnSm}`} href={`${cfg.siteUrl}${group.previewHref}`} target="_blank" rel="noreferrer">
                <Icon name="external" size={14} /><span>查看前台</span>
              </a>
            )}
          >
            <div className={s.siteSlotGrid}>
              {group.keys.map(({ key, label, aspect, previewHref }) => {
                const url = images[key]
                const fallback = fallbacks[key]
                const previewUrl = url || fallback?.url || null
                const isCustom = Boolean(url)
                const isBusy = Boolean(busy[key])
                const isBroken = Boolean(failed[key])
                const ratio = aspect || '4 / 3'

                return (
                  <div
                    key={key}
                    className={s.siteSlotCard}
                    onDragOver={e => { e.preventDefault(); if (dragKey !== key) setDragKey(key) }}
                    onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget)) setDragKey(k => (k === key ? null : k)) }}
                    onDrop={e => { e.preventDefault(); setDragKey(null); dropFile(key, e.dataTransfer?.files) }}
                  >
                    {previewUrl ? (
                      <div className={cx(s.siteSlotMedia, dragKey === key && s.imgDropActive)} style={{ aspectRatio: ratio }}>
                        <img
                          src={displayImageUrl(previewUrl, 480)}
                          alt={label}
                          loading="lazy"
                          className={!isCustom ? s.imgFallback : undefined}
                          onError={() => setFailed(f => ({ ...f, [key]: true }))}
                          onLoad={() => setFailed(f => (f[key] ? { ...f, [key]: false } : f))}
                        />
                        <div className={s.imgBadgeRow}>
                          {isBroken
                            ? <span className={cx(s.imgPill, s.imgPillDanger)}>加载失败</span>
                            : isCustom
                              ? <span className={cx(s.imgPill, s.imgPillBrand)}>已自定义</span>
                              : <span className={cx(s.imgPill, s.imgPillMuted)}>默认预览</span>}
                        </div>
                        <div className={s.imgTileTools}>
                          <button
                            type="button"
                            className={s.imgTileBtn}
                            onClick={() => setPicker(key)}
                            disabled={isBusy}
                            title={isCustom ? '更换图片' : '自定义图片'}
                            aria-label={isCustom ? '更换图片' : '自定义图片'}
                          >
                            <Icon name={isCustom ? 'refresh' : 'plus'} size={15} />
                          </button>
                          <a className={s.imgTileBtn} href={previewUrl} target="_blank" rel="noreferrer" title="查看原图" aria-label="查看原图">
                            <Icon name="external" size={14} />
                          </a>
                          {isCustom && (
                            <button
                              type="button"
                              className={s.imgTileBtn}
                              onClick={() => setConfirm({ key, label })}
                              disabled={isBusy}
                              title="清空并恢复默认"
                              aria-label="清空并恢复默认"
                            >
                              <Icon name="trash" size={15} />
                            </button>
                          )}
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className={cx(s.imgAdd, dragKey === key && s.imgDropActive)}
                        style={{ width: '100%', aspectRatio: ratio, maxHeight: 220 }}
                        onClick={() => setPicker(key)}
                        disabled={isBusy}
                      >
                        <Icon name={isBusy ? 'clock' : 'plus'} size={20} />
                        <span>{isBusy ? '处理中…' : '选择或拖入图片'}</span>
                      </button>
                    )}
                    <div className={s.siteSlotMeta}>
                      <div className={s.siteSlotTitle}>
                        {label}
                        {previewHref && (
                          <a href={`${cfg.siteUrl}${previewHref}`} target="_blank" rel="noreferrer" style={{ marginLeft: 6, color: 'var(--text-3)' }} title="打开对应前台页面" aria-label={`打开 ${label} 对应前台页面`}>
                            <Icon name="external" size={12} />
                          </a>
                        )}
                      </div>
                      <div className={s.siteSlotHint}>
                        {isBusy
                          ? '正在保存并同步前台…'
                          : isCustom
                            ? '当前前台已展示此自定义图片'
                            : `当前：${fallback?.source || '未设置'}`}
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          </Card>
        )
      })}
      <MediaPicker open={!!picker} namespace="site" onClose={() => setPicker(null)} onSelect={urls => assign(picker, urls[0])} />
      <ConfirmDialog open={!!confirm} title="清空这个位置" danger confirmLabel="清空" loading={confirm && busy[confirm.key]}
        message={`清空「${confirm?.label}」后网站上这里会恢复默认效果。图片本身还留在媒体库里，随时可以重新选。`}
        onCancel={() => setConfirm(null)} onConfirm={clear} />
    </div>
  )
}

// ── 媒体库 ────────────────────────────────────────────────────────────────────
const USAGE_FILTERS = [
  { value: '', label: '全部状态' },
  { value: 'used', label: '使用中' },
  { value: 'unused', label: '未使用' },
]

function MediaLibrary({ get, set }) {
  const toast = useToast()
  const page = parseInt(get('page'), 10) || 1
  const q = get('q')
  const ns = get('ns')
  const usage = get('usage')
  const [search, setSearch] = useDebouncedQuery(q, set)
  const { data, error, reload: load } = useMedia(page, q, true, { namespace: ns, usage, includeUsage: true })
  const [uploadNs, setUploadNs] = useState('site')
  const [uploading, setUploading] = useState(false)
  const [progress, setProgress] = useState(null)
  const [dragOver, setDragOver] = useState(false)
  const [confirm, setConfirm] = useState(null)
  const [deleting, setDeleting] = useState(false)
  const [blocked, setBlocked] = useState('')
  const [usageModal, setUsageModal] = useState(null) // media item
  const [failedIds, setFailedIds] = useState({})
  const [batchMode, setBatchMode] = useState(false)
  const scopeKey = `${page}|${q}|${ns}|${usage}|${batchMode}`
  const [selection, setSelection] = useState({ scope: scopeKey, ids: [] })
  const selectedIds = selection.scope === scopeKey ? selection.ids : []
  const setSelectedIds = next => setSelection(prev => {
    const current = prev.scope === scopeKey ? prev.ids : []
    return { scope: scopeKey, ids: typeof next === 'function' ? next(current) : next }
  })
  const [confirmBatch, setConfirmBatch] = useState(false)
  const [batchDeleting, setBatchDeleting] = useState(false)
  const fileRef = useRef(null)

  async function handleUploadFiles(fileList) {
    const files = Array.from(fileList || []).filter(f => !f.type || f.type.startsWith('image/'))
    if (!files.length || uploading) return
    setUploading(true)
    const { length: ok } = await uploadImages(files, uploadNs, msg => toast.error(msg), setProgress)
    setUploading(false)
    if (fileRef.current) fileRef.current.value = ''
    if (ok) {
      toast.success(`已上传 ${ok} 张到「${MEDIA_NAMESPACE_LABELS[uploadNs] || '通用'}」`)
      if (page !== 1) set({ page: 1 })
      else load()
    }
  }

  async function remove() {
    setDeleting(true); setBlocked('')
    try {
      await api('/api/admin/media', { method: 'DELETE', body: { id: confirm.id } })
      toast.success('已从媒体库删除')
      setConfirm(null)
      load()
    } catch (e) {
      if (e.status === 409) setBlocked(e.message)
      else { toast.error('删除失败：' + e.message); setConfirm(null) }
    }
    setDeleting(false)
  }

  async function removeBatch() {
    setBatchDeleting(true)
    let okCount = 0
    let blockedCount = 0
    let failedCount = 0
    for (const id of selectedIds) {
      try {
        await api('/api/admin/media', { method: 'DELETE', body: { id } })
        okCount++
      } catch (e) {
        if (e.status === 409) blockedCount++
        else failedCount++
      }
    }
    setBatchDeleting(false)
    setConfirmBatch(false)
    setSelectedIds([])
    setBatchMode(false)
    if (okCount > 0) toast.success(`已删除 ${okCount} 张未使用图片`)
    if (blockedCount > 0) toast.error(`${blockedCount} 张图片刚被引用，已跳过`)
    if (failedCount > 0) toast.error(`${failedCount} 张图片删除失败，请重试`)
    load()
  }

  async function copy(url) {
    try { await navigator.clipboard.writeText(url); toast.success('图片链接已复制') } catch { toast.error('复制失败') }
  }

  if (error) return <Notice tone="danger">{error} <Button onClick={load}>重试</Button></Notice>
  const items = data?.media || []
  const unusedOnPage = items.filter(m => Array.isArray(m.usedBy) && m.usedBy.length === 0)

  function toggleSelect(id) {
    setSelectedIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]))
  }

  return (
    <>
      <div className={s.toolbar}>
        <SearchInput value={search} onChange={setSearch} placeholder="按文件名搜索" style={{ flex: '1 1 200px', minWidth: 180 }} />
        <Select aria-label="上传归类" value={uploadNs} onChange={e => setUploadNs(e.target.value)} style={{ width: 'auto', minWidth: 112 }}>
          <option value="site">传到：网站</option>
          <option value="product">传到：商品</option>
          <option value="journal">传到：文章</option>
          <option value="general">传到：通用</option>
        </Select>
        <Button variant="primary" icon="upload" loading={uploading} onClick={() => fileRef.current?.click()}>
          {uploading && progress ? `上传中 ${progress.current}/${progress.total}` : '上传图片'}
        </Button>
        <Button
          variant={batchMode ? 'dangerGhost' : 'secondary'}
          onClick={() => setBatchMode(v => !v)}
        >
          {batchMode ? '退出批量清理' : '批量清理未使用'}
        </Button>
        <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp,image/avif,image/gif" multiple onChange={e => handleUploadFiles(e.target.files)} style={{ display: 'none' }} />
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
        <div className={s.filterPills} role="group" aria-label="按图片分类筛选">
          {MEDIA_NAMESPACES.map(opt => (
            <button
              key={opt.value || 'all'}
              type="button"
              className={cx(s.filterPill, ns === opt.value && s.filterPillOn)}
              onClick={() => set({ ns: opt.value, page: 1 })}
            >
              {opt.label}
            </button>
          ))}
        </div>
        <div className={s.filterPills} role="group" aria-label="按引用状态筛选">
          {USAGE_FILTERS.map(opt => (
            <button
              key={opt.value || 'all-usage'}
              type="button"
              className={cx(s.filterPill, usage === opt.value && s.filterPillOn)}
              onClick={() => set({ usage: opt.value, page: 1 })}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {batchMode ? (
        <Notice tone="warning" style={{ marginBottom: 14 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
            <span>批量清理模式：仅可勾选「未使用」的图片，已选 {selectedIds.length} 张。</span>
            <div style={{ display: 'flex', gap: 8 }}>
              <Button size="sm" disabled={!unusedOnPage.length} onClick={() => setSelectedIds(unusedOnPage.map(m => m.id))}>
                全选本页未使用（{unusedOnPage.length}）
              </Button>
              <Button size="sm" variant="danger" disabled={!selectedIds.length} onClick={() => setConfirmBatch(true)}>
                删除选中的 {selectedIds.length || ''} 张
              </Button>
            </div>
          </div>
        </Notice>
      ) : (
        <Notice tone="info" style={{ marginBottom: 14 }}>
          商品、文章、网站图片都在这里统一管理。点击「使用中」徽标可查看具体引用位置；支持直接将图片拖拽到下方区域上传。
        </Notice>
      )}

      <Card
        padded={!data || items.length > 0}
        className={dragOver ? s.imgDropActive : undefined}
      >
        <div
          onDragOver={e => { e.preventDefault(); setDragOver(true) }}
          onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget)) setDragOver(false) }}
          onDrop={e => { e.preventDefault(); setDragOver(false); handleUploadFiles(e.dataTransfer?.files) }}
        >
          {!data ? <SkeletonRows rows={4} />
            : items.length === 0 ? (
              <EmptyState
                icon="image"
                title={q || ns || usage ? '当前筛选下没有图片' : '媒体库还是空的'}
                action={(q || ns || usage)
                  ? <Button onClick={() => set({ q: '', ns: '', usage: '', page: 1 })}>清除筛选</Button>
                  : undefined}
              />
            ) : (
              <div className={s.imgGrid}>
                {items.map(m => {
                  const usedBy = Array.isArray(m.usedBy) ? m.usedBy : []
                  const isUsed = usedBy.length > 0
                  const checked = selectedIds.includes(m.id)
                  const nsLabel = MEDIA_NAMESPACE_LABELS[m.namespace] || '通用'
                  const sizeText = formatFileSize(m.size_bytes)
                  return (
                    <div key={m.id}>
                      <div className={cx(s.imgTile, checked && s.imgTileMain)}>
                        <img
                          src={displayImageUrl(m.url, 480)}
                          alt={m.filename || ''}
                          loading="lazy"
                          onError={() => setFailedIds(f => ({ ...f, [m.id]: true }))}
                        />
                        <div className={s.imgBadgeRow}>
                          {failedIds[m.id] ? (
                            <span className={cx(s.imgPill, s.imgPillDanger)}>加载失败</span>
                          ) : isUsed ? (
                            <button
                              type="button"
                              className={cx(s.imgPill, s.imgPillBrand, s.imgPillBtn)}
                              onClick={() => setUsageModal(m)}
                              title={usedBy.join('、')}
                            >
                              使用中 · {usedBy.length}
                            </button>
                          ) : (
                            <span className={cx(s.imgPill, s.imgPillMuted)}>未使用</span>
                          )}
                        </div>
                        {batchMode && !isUsed && (
                          <button
                            type="button"
                            className={cx(s.imgSelectCheck, checked && s.imgSelectCheckOn)}
                            onClick={() => toggleSelect(m.id)}
                            aria-label={checked ? '取消选择' : '选择删除'}
                            aria-pressed={checked}
                          >
                            {checked && <Icon name="check" size={14} strokeWidth={3} />}
                          </button>
                        )}
                        {!batchMode && (
                          <div className={s.imgTileTools}>
                            <button type="button" className={s.imgTileBtn} onClick={() => copy(m.url)} title="复制链接" aria-label="复制链接"><Icon name="copy" size={14} /></button>
                            <a className={s.imgTileBtn} href={m.url} target="_blank" rel="noreferrer" title="查看原图" aria-label="查看原图"><Icon name="external" size={14} /></a>
                            <button type="button" className={s.imgTileBtn} onClick={() => { setBlocked(''); setConfirm(m) }} title="删除" aria-label="删除"><Icon name="trash" size={14} /></button>
                          </div>
                        )}
                      </div>
                      <div className={cx(s.cellSub)} style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', marginTop: 4 }} title={m.filename}>{m.filename || '—'}</div>
                      <div className={s.mediaCardMeta}>
                        <span>{nsLabel}</span>
                        <span>{sizeText}</span>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          {data && <div style={{ margin: items.length ? '14px -18px -18px' : 0 }}><Pager page={page} totalPages={data.totalPages} total={data.total} unit="张" onChange={p => set({ page: p })} /></div>}
        </div>
      </Card>

      <Modal open={!!usageModal} onClose={() => setUsageModal(null)} title="图片使用位置" width={480}>
        {usageModal && (
          <div className={s.stack}>
            <img src={displayImageUrl(usageModal.url, 480)} alt="" style={{ maxWidth: '100%', maxHeight: 200, borderRadius: 8, objectFit: 'contain', background: '#EFEDEA' }} />
            <div style={{ fontSize: 13 }} className={s.muted}>{usageModal.filename || '—'}</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {(usageModal.usedBy || []).map(label => (
                <div key={label} style={{ padding: '8px 10px', borderRadius: 6, background: 'var(--surface-2)', fontSize: 13 }}>{label}</div>
              ))}
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog open={!!confirm} title="从媒体库删除" danger confirmLabel="删除" loading={deleting}
        message="文件会被彻底删除，无法恢复。" onCancel={() => setConfirm(null)} onConfirm={remove}>
        {confirm && <img src={displayImageUrl(confirm.url, 480)} alt="" style={{ marginTop: 12, maxWidth: '100%', maxHeight: 200, borderRadius: 8, display: 'block' }} />}
        {confirm?.usedBy?.length > 0 && !blocked && (
          <Notice tone="warning" style={{ marginTop: 12 }}>
            正在被使用：{confirm.usedBy.slice(0, 5).join('、')}{confirm.usedBy.length > 5 ? ` 等 ${confirm.usedBy.length} 处` : ''}。请先在对应位置换掉或清空后再删除。
          </Notice>
        )}
        {blocked && <Notice tone="warning" style={{ marginTop: 12 }}>{blocked}</Notice>}
      </ConfirmDialog>

      <ConfirmDialog
        open={confirmBatch}
        title={`删除选中的 ${selectedIds.length} 张图片`}
        danger
        confirmLabel="确认删除"
        loading={batchDeleting}
        message="所选的未使用图片文件会被彻底删除且无法恢复（若期间被新引用会自动跳过）。"
        onCancel={() => setConfirmBatch(false)}
        onConfirm={removeBatch}
      />
    </>
  )
}
