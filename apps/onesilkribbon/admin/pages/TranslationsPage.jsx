'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { targets, languages, validTranslation } from '@/lib/languages'
import { api } from '../lib/api'
import { useDebouncedQuery, useUrlState } from '../lib/url-state'
import { PageHeader, Card, Field, Select, Input, Textarea, Notice, Button, SaveBar, Badge, SkeletonRows, useToast, useUnsavedWarning, styles as s } from '../ui'

const endpoint = '/api/admin/translations'
const pageSize = 10
const DEFAULTS = { lang: 'zh', q: '', group: '', filter: '', page: '0', product: '' }
export default function TranslationsPage() {
  const [get, set] = useUrlState(DEFAULTS)
  const product = get('product')
  const rawLang = get('lang')
  const lang = targets.includes(rawLang) ? rawLang : 'zh'
  const [data,setData] = useState(null)
  const [changes,setChanges] = useState({})
  const [error,setError] = useState('')
  const [saving,setSaving] = useState(false)
  const importRef = useRef(null)
  const q = get('q')
  // useDebouncedQuery 默认把页码设成 1（1-based 列表页）；翻译页是 0-based，这里覆盖回 0。
  const setDebouncedSearch = useCallback(patch => set({ ...patch, page: 0 }), [set])
  const [search,setSearch] = useDebouncedQuery(q, setDebouncedSearch)
  const group = get('group')
  const filter = get('filter')
  const page = Math.max(0, parseInt(get('page'), 10) || 0)
  const toast = useToast()
  const dirty = Object.keys(changes).length
  useUnsavedWarning(!!dirty)
  useEffect(() => {
    const controller = new AbortController()
    api(endpoint + '?lang=' + lang,{ signal:controller.signal, cache:'no-store' })
      .then(result => { if (!controller.signal.aborted) setData(result) })
      .catch(err => { if (!controller.signal.aborted) setError(err.message) })
    return () => controller.abort()
  },[lang])
  function resetFilters() {
    setSearch('')
    set({ q: '', group: '', filter: '', page: 0 })
  }
  function switchLanguage(next) {
    if (dirty && !window.confirm('切换语言将放弃未发布的译文，确认继续？')) return
    setChanges({})
    setData(null)
    setError('')
    setSearch('')
    set({ lang: next, q: '', group: '', filter: '', page: 0 })
  }
  const allRows = data?.rows || []
  const rows = product ? allRows.filter(row => row.id === 'name:' + product || row.id === 'description:' + product) : allRows
  const saved = row => data.overrides[row.id] || ''
  const current = row => changes[row.id] ?? saved(row)
  const invalid = row => current(row) !== '' && !validTranslation(row.source,current(row),row.id.startsWith('description:'))
  const bad = allRows.find(row => Object.hasOwn(changes,row.id) && invalid(row))
  const missing = rows.filter(row => !saved(row) && !row.base).length
  const results = rows.filter(row => (!group || row.group === group) &&
    (!filter || (filter === 'missing' ? !saved(row) && !row.base : filter === 'edited' ? saved(row) : Object.hasOwn(changes,row.id))) &&
    [row.title,row.source,row.base,saved(row)].join(' ').toLowerCase().includes(q.trim().toLowerCase()))
  const last = Math.max(0,Math.ceil(results.length / pageSize)-1)
  const index = Math.min(last,page)
  function update(row,value) {
    const next = { ...changes, [row.id]:value }
    if (value === saved(row)) delete next[row.id]
    setChanges(next)
  }
  async function save() {
    if (!dirty || bad || !window.confirm('将发布 ' + dirty + ' 项' + languages[lang] + '译文。清空的词条会恢复默认或英文。确认发布？')) return
    setSaving(true)
    try {
      const result = await api(endpoint,{ method:'POST',body:{ lang, revision:data.revision, changes } })
      setData({ ...data,...result })
      setChanges({})
      toast.success('译文已发布，刷新前台即可查看')
    } catch (err) { toast.error(err.message) }
    finally { setSaving(false) }
  }
  function exportJson() {
    if (!data) return
    const payload = {
      lang,
      exportedAt: new Date().toISOString(),
      entries: Object.fromEntries(rows.map(row => [row.id, {
        group: row.group,
        title: row.title || '',
        source: row.source,
        base: row.base || '',
        override: current(row),
      }])),
    }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `translations-${lang}-${new Date().toISOString().slice(0, 10)}.json`
    document.body.appendChild(a); a.click(); a.remove()
    URL.revokeObjectURL(url)
    toast.success(`已导出 ${rows.length} 条 ${languages[lang]} 译文`)
  }
  async function importJson(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || !data) return
    try {
      const parsed = JSON.parse(await file.text())
      if (parsed && typeof parsed === 'object' && typeof parsed.lang === 'string' && parsed.lang !== lang) {
        const fileLangLabel = languages[parsed.lang] || parsed.lang
        if (!window.confirm(`导入文件标注的语言为「${fileLangLabel}」，与当前正在编辑的「${languages[lang]}」不一致。确定仍要载入吗？`)) return
      }
      const sourceMap = parsed?.entries && typeof parsed.entries === 'object' ? parsed.entries : parsed
      if (!sourceMap || typeof sourceMap !== 'object' || Array.isArray(sourceMap)) {
        toast.error('JSON 格式无效：需为词条对象或导出的翻译文件')
        return
      }
      const next = { ...changes }
      let applied = 0
      for (const row of allRows) {
        if (!Object.hasOwn(sourceMap, row.id)) continue
        const rawEntry = sourceMap[row.id]
        const nextVal = typeof rawEntry === 'string'
          ? rawEntry
          : (rawEntry && typeof rawEntry === 'object' && typeof rawEntry.override === 'string' ? rawEntry.override : null)
        if (nextVal === null) continue
        if (nextVal === saved(row)) delete next[row.id]
        else { next[row.id] = nextVal; applied += 1 }
      }
      setChanges(next)
      toast.success(applied > 0 ? `已载入 ${applied} 项待发布译文，请核对后点击「发布译文」` : '文件中没有与当前已发布译文不同的修改')
    } catch {
      toast.error('无法解析 JSON 文件，请检查格式')
    }
  }
  return <div className={s.stack}>
    <PageHeader title="翻译管理" subtitle="英文为原文。手动译文优先，清空后恢复默认译文或英文。发布不会修改商品、价格或历史订单。"
      actions={data && <>
        <input ref={importRef} type="file" accept="application/json,.json" style={{ display: 'none' }} onChange={importJson} />
        <Button size="sm" icon="download" onClick={exportJson}>导出 JSON</Button>
        <Button size="sm" disabled={saving} onClick={() => importRef.current?.click()}>导入 JSON</Button>
      </>} />
    {product && <Notice tone="info">{data && !rows.length ? '未找到此商品，请确认商品已上架' : '只显示当前商品的名称和介绍'}　<Link href="/admin/translations">查看全部翻译</Link></Notice>}
    <Card title="选择翻译内容" subtitle={data ? '共 ' + rows.length + ' 项 · 已有译文 ' + (rows.length-missing) + ' 项 · 待翻译 ' + missing + ' 项' : ''}>
      {!!rows.length && <div className={s.summaryLine}>
        <strong>翻译覆盖率 {Math.floor((rows.length - missing) * 100 / rows.length)}%</strong>
        <progress aria-label="翻译覆盖率" value={rows.length - missing} max={rows.length}/>
        <Button size="sm" onClick={() => {setSearch('');set({ q: '', group: '', filter: 'missing', page: 0 })}}>查看待翻译</Button>
      </div>}
      <div className={s.grid3}>
        <Field label="目标语言"><Select disabled={saving} value={lang} onChange={e => switchLanguage(e.target.value)}>
          {targets.map(code => <option key={code} value={code}>{languages[code]}</option>)}
        </Select></Field>
        <Field label="内容分类"><Select value={group} onChange={e => set({ group: e.target.value, page: 0 })}>
          <option value="">全部分类</option>{[...new Set(rows.map(row => row.group))].map(name => <option key={name}>{name}</option>)}
        </Select></Field>
        <Field label="翻译状态"><Select value={filter} onChange={e => set({ filter: e.target.value, page: 0 })}>
          <option value="">全部状态</option><option value="missing">待翻译</option><option value="edited">已手动发布</option><option value="dirty">未发布修改</option>
        </Select></Field>
      </div>
      <Field label="搜索"><Input placeholder="商品名、英文原文或已发布译文" value={search} onChange={e => setSearch(e.target.value)} /></Field>
    </Card>
    {error ? <Notice tone="danger">{error} <Button onClick={() => window.location.reload()}>重新加载</Button></Notice> : !data ? <SkeletonRows rows={5}/> :
      <Card title={'匹配 ' + results.length + ' 项'} subtitle="仅限纯文本。请原样保留花括号内的变量，例如 {amount}。商品介绍为纯文本，换行会保留。">
        {!results.length && <Button onClick={resetFilters}>清除筛选</Button>}
        {results.slice(index*pageSize,(index+1)*pageSize).map(row => <div key={row.id} style={{ paddingBlock:16, borderBottom:'1px solid #ddd',overflowWrap:'anywhere' }}>
          <div className={s.toolbar}><strong>{row.title || row.group}</strong>
            <Badge tone={Object.hasOwn(changes,row.id) ? 'warning' : 'neutral'}>{Object.hasOwn(changes,row.id) ? '未发布' : saved(row) ? '手动译文' : row.base ? '默认译文' : '待翻译'}</Badge>
          </div>
          <div className={s.grid2}><div className={s.source}><strong>英文原文</strong>
          <p lang="en" style={{ whiteSpace:'pre-wrap',maxHeight:170,overflow:'auto' }}>{row.source}</p>
          <div className={s.cellSub}>默认显示 · {row.base || '沿用英文原文'}</div>
          </div><div><Field label="手动译文"><Textarea disabled={saving} lang={lang} rows={row.title ? 5 : 2} value={current(row)}
            placeholder={row.base || '请输入译文'} onChange={e => update(row,e.target.value)} /></Field>
          {invalid(row) && <Notice tone="danger">请保留所有变量，不要输入 HTML、空白或过长的译文。</Notice>}
          <div className={s.toolbar}>
            {current(row) && <Button size="sm" disabled={saving} onClick={() => update(row,'')}>恢复默认</Button>}
            {Object.hasOwn(changes,row.id) && <Button size="sm" disabled={saving} onClick={() => update(row,saved(row))}>撤销修改</Button>}
          </div>
          </div></div>
        </div>)}
        <div className={s.toolbar}><Button disabled={!index} onClick={() => set({ page: index-1 })}>上一页</Button>
          {index+1} / {last+1}<Button disabled={index >= last} onClick={() => set({ page: index+1 })}>下一页</Button></div>
      </Card>}
    <SaveBar dirty={!!dirty} saving={saving} disabled={!dirty || !!bad} error={bad ? '请检查译文 · ' + bad.source.slice(0,45) : ''} onSave={save}>发布译文（{dirty}）</SaveBar>
  </div>
}
