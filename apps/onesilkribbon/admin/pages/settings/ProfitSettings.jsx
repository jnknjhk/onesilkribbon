'use client'

import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { money } from '../../lib/format'
import { estimateProfit, profitError, validCost, matchesProfitSearch } from '../../lib/profit'
import { useAdminConfig } from '../../config'
import {
  Badge, Button, ButtonLink, Card, DataTable, Field, Input, Notice, Pager, SaveBar, SearchInput,
  Select, Tabs, SkeletonRows, useToast, useUnsavedWarning, styles as s,
} from '../../ui'

const endpoint = '/api/admin/profit'
const fields = [
  ['rate', '1 英镑折合人民币（元）'], ['target', '目标订单利润率（%）'],
  ['packaging', '每单包装费（元）'], ['fee', '支付费率（%）'], ['fixed', '每单固定手续费（元）'],
  ['delivery', '普通地区物流（元）'], ['usLow', '美国物流下限（元）'], ['usHigh', '美国物流上限（元）'],
]
const pct = v => v.toFixed(1) + '%'
const yuan = v => '¥' + v.toFixed(2)
const range = (a, b, format) => a === b ? format(a) : format(a) + ' 至 ' + format(b)
const pageSize = 30

function describe(sku) {
  const attrs = Object.values(sku.attributes || {}).filter(Boolean)
  if (!attrs.length) attrs.push(sku.colour, sku.width_mm && sku.width_mm + 'mm', sku.length_m && sku.length_m + 'm')
  return [sku.sku_code, ...attrs].filter(Boolean).join(' · ')
}

export default function ProfitSettings({ catalog = false, onDirty, initialSearch = '', initialCollection = '' }) {
  const { collections } = useAdminConfig()
  const toast = useToast()
  const [data, setData] = useState(null)
  const [model, setModel] = useState(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [search, setSearch] = useState(initialSearch)
  const [collection, setCollection] = useState(initialCollection)
  const [selection, setSelection] = useState(null)
  const [market, setMarket] = useState('standard')
  const [quantity, setQuantity] = useState('1')
  const [page, setPage] = useState(1)
  const [bulk, setBulk] = useState('')
  const dirty = model !== data?.model && !!model
  useUnsavedWarning(dirty)
  useEffect(() => { onDirty?.(dirty) }, [onDirty, dirty])
  useEffect(() => {
    const controller = new AbortController()
    api(endpoint, { signal: controller.signal, cache: 'no-store' }).then(result => {
      if (controller.signal.aborted) return
      setData(result)
      setModel(result.model)
    }).catch(err => { if (!controller.signal.aborted) setError(err.message) })
    return () => controller.abort()
  }, [])

  if (error) return <Notice tone="danger">{error}</Notice>
  if (!model) return <SkeletonRows rows={5} />
  const validation = profitError(model)
  const { costs } = model
  const ready = model.rate && [model.packaging, model.fee, model.fixed].every(v => v !== '')
  const query = search.trim().toLowerCase()
  const fabric = collection === 'silk-fabric'
  const validQty = fabric ? /^\d{1,3}(?:\.\d)?$/.test(quantity) && Number(quantity) > 0 && Number(quantity) <= 999 : /^[1-9]\d{0,2}$/.test(quantity)
  const canEstimate = !validation && validQty && ready
  const candidates = data.skus.filter(row => (!collection || row.products.collection === collection)
    && (!query || matchesProfitSearch(row.products.name + ' ' + describe(row), query, row)))
    .map(row => ({
      ...row, result: !validation && validQty && estimateProfit(row, model, data.shipping, market === 'us', Number(quantity)),
    }))
  const groups = {
    all: candidates,
    missing: candidates.filter(row => costs[row.id] == null),
    loss: candidates.filter(row => row.result?.low < 0),
    below: model.target === '' ? [] : candidates.filter(row => row.result?.minMargin < Number(model.target)),
  }
  // 固定筛选时的行，避免输入第一个数字后光标所在行消失。
  const filtered = selection ? candidates.filter(row => selection.ids.has(row.id)) : candidates
  const missing = filtered.filter(row => costs[row.id] == null)
  const rows = filtered.slice((page - 1) * pageSize, page * pageSize)

  function filterBy(key) {
    setSelection(key === 'all' ? null : { key, ids: new Set(groups[key].map(row => row.id)) })
    setPage(1)
  }

  function applyBulk() {
    const units = new Set(missing.map(row => row.products.collection === 'silk-fabric' ? '米' : '件'))
    if (units.size > 1) { toast.error('筛选结果同时包含按米和按件计价的商品，请先按系列筛选'); return }
    if (!window.confirm('为当前筛选的 ' + missing.length + ' 个未填规格设置成本 ' + yuan(Number(bulk)) + '，包括其他页。已有成本保持不变。')) return
    const next = { ...costs }
    for (const row of missing) next[row.id] = bulk
    setModel({ ...model, costs: next })
    setBulk('')
  }

  async function save() {
    setSaving(true)
    try {
      const { revision } = await api(endpoint, { method: 'POST', body: { revision: data.revision, model } })
      setData({ ...data, revision, model })
      if (selection) filterBy(selection.key)
      toast.success('成本与试算参数已保存，店铺售价未变')
    } catch (err) { toast.error(err.message) }
    finally { setSaving(false) }
  }

  return <div className={s.stack}>
    {data.migrated === false && <Notice tone="warning">目前使用兼容模式，订单按当前成本试算。数据库升级后，新付款订单将保留成本快照。</Notice>}
    {catalog ? <Notice>同一规格共用一份成本。<ButtonLink href="/admin/profit" size="sm">设置汇率及物流参数</ButtonLink></Notice> :
    <Card title="成本与利润" subtitle="成本可稍后补填，不影响英镑售价与货币换算。售价和向顾客收取的运费沿用店铺设置，修改此处不会调价。">
      <div className={s.grid3}>
        {fields.map(([key, label]) => <Field key={key} label={label}>
          <Input inputMode="decimal" value={model[key]} placeholder={key === 'target' ? '可选' : '待填写'}
            disabled={saving} onChange={e => setModel({ ...model, [key]: e.target.value.trim() })} />
        </Field>)}
      </div>
    </Card>}
    <Card title="在售规格" subtitle={'当前筛选共 ' + filtered.length + ' 个规格，已填 ' + (filtered.length - missing.length) + ' 个。面料按米计，其他商品按销售单位计。'}>
      {!!filtered.length && <div className={s.summaryLine}>
        <strong>成本填写进度</strong>
        <progress aria-label="成本填写进度" max={filtered.length} value={filtered.length - missing.length}/>
        <span>尚未填写 {missing.length} 个规格</span>
      </div>}
      <div className={s.toolbar}>
        <Select aria-label="系列" value={collection} style={{ width: 220 }} onChange={e => { setCollection(e.target.value); filterBy('all') }}>
          <option value="">全部系列</option>
          {collections.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
        </Select>
        <SearchInput value={search} placeholder="搜索商品、规格或编码" onChange={value => { setSearch(value); filterBy('all') }} />
        <Input style={{ width: 135 }} aria-label="批量单位成本" inputMode="decimal" placeholder="单位成本（元）" value={bulk} onChange={e => setBulk(e.target.value.trim())} />
        <Button disabled={saving || !validCost(bulk) || !missing.length} onClick={applyBulk}>填入 {missing.length} 个空缺</Button>
      </div>
      {!catalog && <>
      <div className={s.toolbar}>
        <Field label="配送地区"><Select value={market} onChange={e => { setMarket(e.target.value); filterBy('all') }}>
          <option value="standard">英国及普通地区</option><option value="us">美国</option>
        </Select></Field>
        <Field label={fabric ? '每单米数（0.1 米起）' : '每单同规格数量'}><Input style={{ width: 120 }} inputMode={fabric ? 'decimal' : 'numeric'} value={quantity} onChange={e => { setQuantity(e.target.value); filterBy('all') }} /></Field>
      </div>
      <Notice style={{ marginBottom: 14 }}>商品毛利率只扣商品成本。订单利润率按含运费实收金额，扣除货品、物流、包装及支付费用后计算。未计折扣、税费、广告和退货。按美国物流上限判断是否达标。</Notice>
      {!ready && <Notice tone="warning">填入汇率和单位成本即可看商品毛利率。补齐包装、支付费率和固定手续费后显示订单利润，无费用请填 0。</Notice>}
      {!validQty && <Notice tone="danger">{fabric ? '米数请填 0.1 至 999，最多一位小数。' : '数量请填 1 至 999 的整数。'}</Notice>}
      </>}
      <Tabs value={selection?.key || 'all'} onChange={filterBy} tabs={[
        { key: 'all', label: '全部规格', count: candidates.length },
        { key: 'missing', label: '待补成本', count: groups.missing.length },
        ...catalog ? [] : [{ key: 'loss', label: '亏损风险', count: canEstimate ? groups.loss.length : '待试算' },
        { key: 'below', label: '低于目标', count: !model.target ? '未设目标' : canEstimate ? groups.below.length : '待试算' }],
      ]} />
      {selection && <Notice>编辑时保留当前列表。再次点选筛选项或保存后更新列表。风险统计仅含可试算的规格。</Notice>}
      {dirty && <Button size="sm" style={{ marginBlock: 10 }} disabled={saving} onClick={() => {
        if (!window.confirm('放弃本页所有未保存的成本和参数修改？')) return
        setModel(data.model)
        filterBy('all')
      }}>撤销未保存的修改</Button>}
      <DataTable rows={rows} columns={[
        { key: 'name', header: '商品 / 规格', primary: true, render: row => <><div className={s.cellMain}>{row.products.name}</div><div className={s.cellSub}>{describe(row)}</div></> },
        { key: 'price', header: '单价', render: row => money(row.price_gbp) },
        ...catalog ? [{ key: 'stock', header: '当前库存', render: row => (row.stock_qty ?? '—') + (row.products.collection === 'silk-fabric' ? ' 米' : '') }] : [],
        { key: 'cost', header: '单位成本（元）', render: row => <Input size="sm" inputMode="decimal" style={{ width: 102 }}
          aria-label={'成本 ' + row.products.name + ' ' + describe(row)} disabled={saving} placeholder="待填写"
          aria-invalid={costs[row.id] != null && !validCost(costs[row.id])} value={costs[row.id] ?? ''}
          onChange={e => {
            const next = { ...costs }
            const value = e.target.value.trim()
            if (!value) delete next[row.id]
            else next[row.id] = value
            setModel({ ...model, costs: next })
          }} /> },
        { key: 'gross', header: '商品毛利率', render: ({ result }) => result ? pct(result.gross) : '—' },
        ...catalog ? [{ key: 'open', header: '操作', render: row =>
          <ButtonLink size="sm" href={'/admin/products?view=stock&q=' + encodeURIComponent(row.sku_code)}>调整库存</ButtonLink> }] : [
        { key: 'profit', header: '预计订单利润', render: ({ result: r }) => r?.low == null ? '—' : <>
          <div className={s.cellMain}>{range(r.low, r.high, yuan)}</div>
          <div className={s.cellSub}>{r.shipping ? '收运费 ' + money(r.shipping) : '免邮'}</div></> },
        { key: 'margin', header: '预计订单利润率', render: ({ result: r }) => {
          if (r?.low == null) return '—'
          const below = model.target !== '' && r.minMargin < Number(model.target)
          return <><div>{range(r.minMargin, r.maxMargin, pct)}</div>
            {r.low < 0 ? <Badge tone="danger">{r.high < 0 ? '预计亏损' : '可能亏损'}</Badge>
              : model.target !== '' && <Badge tone={below ? 'warning' : 'success'}>{below ? '低于目标' : '达标'}</Badge>}</>
        } }],
      ]} />
      <Pager page={page} totalPages={Math.ceil(filtered.length / pageSize)} total={filtered.length} onChange={setPage} unit="个规格" />
    </Card>
    <SaveBar dirty={dirty} error={validation} disabled={!dirty || !!validation} saving={saving} onSave={save}>
      {catalog ? '保存规格成本' : '保存成本与参数'}
    </SaveBar>
  </div>
}
