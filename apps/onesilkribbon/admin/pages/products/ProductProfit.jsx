'use client'

import { storefrontCopy } from '@/lib/storefront-copy'
import { useEffect, useState } from 'react'
import p from './products.module.css'
import { matrixValue } from './sku-matrix'
import { api } from '../../lib/api'
import { money } from '../../lib/format'
import { bulkCostTargets, estimateProfit, profitError, validCost, matchesProfitSearch } from '../../lib/profit'
import { useAdminConfig } from '../../config'
import {
  Modal, Badge, Button, ButtonLink, Card, DataTable, Field, Input, Notice, Pager, SaveBar, SearchInput,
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

export default function ProductProfit({ scope, onClose, onSaved, onDirty, onSaving, setFilters, initialSearch = '', initialCollection = '' }) {
  const { collections } = useAdminConfig()
  const toast = useToast()
  const [data, setData] = useState(null)
  const [model, setModel] = useState(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [search, setSearch] = useState(initialSearch)
  const [collection, setCollection] = useState(scope?.product.collection || initialCollection)
  const [selection, setSelection] = useState(null)
  const [market, setMarket] = useState('standard')
  const [quantity, setQuantity] = useState('1')
  const [page, setPage] = useState(1)
  const [bulk, setBulk] = useState('')
  const dirty = !!model && model !== data.model && JSON.stringify(model) !== JSON.stringify(data.model)
  const modelOnly = !!scope
  useUnsavedWarning(dirty)
  useEffect(() => { onDirty?.(dirty) }, [onDirty, dirty])
  useEffect(() => { onSaving?.(saving) }, [onSaving, saving])
  useEffect(() => {
    const controller = new AbortController()
    api(modelOnly ? endpoint + '?view=model' : endpoint, { signal: controller.signal, cache: 'no-store' }).then(result => {
      if (controller.signal.aborted) return
      setData(result)
      setModel(result.model)
    }).catch(err => { if (!controller.signal.aborted) setError(err.message) })
    return () => controller.abort()
  }, [modelOnly])

  function close() {
    if (!saving && (!dirty || window.confirm('当前成本或试算参数还未保存，确认放弃吗？'))) onClose()
  }
  function display(content, footer) {
    return scope ? <Modal open drawer width={970} title={'成本与利润 · ' + storefrontCopy(scope.product.name)}
      onClose={saving ? undefined : close} footer={footer}>{content}</Modal> : content
  }
  if (error) return display(<Notice tone="danger">{error}</Notice>)
  if (!model) return display(<SkeletonRows rows={5} />)
  const validation = profitError(model)
  const { costs } = model
  const ready = model.rate && [model.packaging, model.fee, model.fixed].every(v => v !== '')
  const query = search.trim().toLowerCase()
  const fabric = collection === 'silk-fabric'
  const validQty = fabric ? /^\d{1,3}(?:\.\d)?$/.test(quantity) && Number(quantity) > 0 && Number(quantity) <= 999 : /^[1-9]\d{0,2}$/.test(quantity)
  const canEstimate = !validation && validQty && ready
  // Draft rows have no persistent SKU identifier until the product is saved.
  const source = scope ? scope.skus.filter(k=>k.id).map(k=>({...k,products:scope.product})) : data.skus
  const candidates = source.filter(row => (!collection || row.products.collection === collection)
    && (!query || matchesProfitSearch(row.products.name + ' ' + storefrontCopy(row.products.name) + ' ' + describe(row), query, row)))
    .map(row => ({
      ...row, result: !validation && validQty && matrixValue(row.price_gbp,'price_gbp') > 0 && estimateProfit(row, model, data.shipping, market === 'us', Number(quantity)),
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
  const single = !!scope && source.length === 1
  const { targets, mixedUnits } = bulkCostTargets(missing, costs)
  const pages = Math.max(1,Math.ceil(filtered.length/pageSize))
  const currentPage = Math.min(page,pages)
  const rows = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize)

  function filterBy(key) {
    setSelection(key === 'all' ? null : { key, ids: new Set(groups[key].map(row => row.id)) })
    setPage(1)
  }

  function applyBulk() {
    if (mixedUnits) { toast.error('筛选结果同时包含按米和按件计价的商品，请先按系列筛选'); return }
    if (!window.confirm('为当前筛选的 ' + targets.length + ' 个启用且未填成本的规格设置成本 ' + yuan(Number(bulk)) + '，包括其他页。已有成本保持不变。')) return
    const next = { ...costs }
    for (const row of targets) next[row.id] = bulk
    setModel({ ...model, costs: next })
    setBulk('')
  }

  async function save() {
    if (!dirty || saving || validation) return
    setSaving(true)
    try {
      const { revision } = await api(endpoint, { method: 'POST', body: { revision: data.revision, model } })
      setData({ ...data, revision, model })
      if (selection) filterBy(selection.key)
      toast.success('成本与试算参数已保存，店铺售价未变')
      onSaved?.()
    } catch (err) { toast.error(err.message) }
    finally { setSaving(false) }
  }

  const content = <div className={s.stack}>
    {data.migrated === false && <Notice tone="warning">目前使用兼容模式，订单按当前成本试算。数据库升级后，新付款订单将保留成本快照。</Notice>}
    {scope?.draft && <Notice>按当前草稿试算。保存成本不会提交商品、售价或库存修改。</Notice>}
    {scope?.skus.some(k=>!k.id) && <Notice>新增规格请先保存商品，再填写成本。</Notice>}
    <details className={p.options} open={!scope && !data.model.rate}>
      <summary>全店试算参数 · {model.rate ? '£1 ≈ ¥' + model.rate : '待填汇率'}{model.target && ' · 目标 ' + model.target + '%'}</summary>
      <div className={s.stack}>
      <div className={p.hint}>这些参数适用于所有商品，不会更改店铺售价或顾客支付的运费。</div>
      <div className={s.grid3}>
        {fields.map(([key, label]) => <Field key={key} label={label}>
          <Input inputMode="decimal" value={model[key]} placeholder={key === 'target' ? '可选' : '待填写'}
            disabled={saving} onChange={e => setModel({ ...model, [key]: e.target.value.trim() })} />
        </Field>)}
      </div>
      </div>
    </details>
    <Card title={scope ? '规格成本' : '在售规格'} subtitle={single ? (fabric ? '按米填写人民币成本' : '按销售单位填写人民币成本') : '当前筛选共 ' + filtered.length + ' 个规格，已填 ' + (filtered.length - missing.length) + ' 个。面料按米计，其他商品按销售单位计。'}>
      {!single && !!filtered.length && <div className={s.summaryLine}>
        <strong>成本填写进度</strong>
        <progress aria-label="成本填写进度" max={filtered.length} value={filtered.length - missing.length}/>
        <span>尚未填写 {missing.length} 个规格</span>
      </div>}
      {(!scope || source.length>1) && <div className={s.toolbar}>
        {!scope && <Select aria-label="系列" value={collection} style={{ width: 220 }} onChange={e => { setCollection(e.target.value); setFilters?.({collection:e.target.value,fabricType:'',fabricCategory:'',page:1}); filterBy('all') }}>
          <option value="">全部系列</option>
          {collections.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
        </Select>}
        <SearchInput value={search} placeholder="搜索商品、规格或编码" onChange={value => { setSearch(value); setFilters?.({q:value,page:1}); filterBy('all') }} />
        <Input style={{ width: 135 }} aria-label="批量单位成本" inputMode="decimal" placeholder="单位成本（元）" value={bulk} onChange={e => setBulk(e.target.value.trim())} />
        <Button disabled={saving || !validCost(bulk) || !targets.length} onClick={applyBulk}>补填 {targets.length} 个启用规格</Button>
      </div>}
      <div className={s.toolbar}>
        <Field label="配送地区"><Select value={market} onChange={e => { setMarket(e.target.value); filterBy('all') }}>
          <option value="standard">英国及普通地区</option><option value="us">美国</option>
        </Select></Field>
        <Field label={fabric ? '每单米数（0.1 米起）' : '每单同规格数量'}><Input style={{ width: 120 }} inputMode={fabric ? 'decimal' : 'numeric'} value={quantity} onChange={e => { setQuantity(e.target.value); filterBy('all') }} /></Field>
      </div>
      <details className={p.calculation}>
        <summary>利润怎么算？</summary>
        商品毛利率只扣商品成本。订单利润按含运费实收金额，扣除货品、物流、包装及支付费用后计算。未计折扣、税费、广告和退货。美国按物流上限判断是否达标。
      </details>
      {!ready && <Notice tone="warning">填入汇率和单位成本即可看商品毛利率。补齐包装、支付费率和固定手续费后显示订单利润，无费用请填 0。</Notice>}
      {!validQty && <Notice tone="danger">{fabric ? '米数请填 0.1 至 999，最多一位小数。' : '数量请填 1 至 999 的整数。'}</Notice>}
      {(!scope || source.length>1) && <Tabs value={selection?.key || 'all'} onChange={filterBy} tabs={[
        { key: 'all', label: '全部规格', count: candidates.length },
        { key: 'missing', label: '待补成本', count: groups.missing.length },
        { key: 'loss', label: '亏损风险', count: canEstimate ? groups.loss.length : '待试算' },
        { key: 'below', label: '低于目标', count: !model.target ? '未设目标' : canEstimate ? groups.below.length : '待试算' },
      ]} />}
      {selection && <Notice>编辑时保留当前列表。再次点选筛选项或保存后更新列表。风险统计仅含可试算的规格。</Notice>}
      {dirty && <Button size="sm" style={{ marginBlock: 10 }} disabled={saving} onClick={() => {
        if (!window.confirm('放弃本页所有未保存的成本和参数修改？')) return
        setModel(data.model)
        filterBy('all')
      }}>撤销未保存的修改</Button>}
      <DataTable rows={rows} columns={[
        { key: 'name', header: '商品 / 规格', primary: true, render: row => <>
          {scope ? <div className={s.cellMain}>{describe(row) || row.products.name}</div> : <>
            <ButtonLink size="sm" variant="ghost" className={p.costName} href={'/admin/products/' + row.product_id}>{storefrontCopy(row.products.name)}</ButtonLink>
            <div className={s.cellSub}>{describe(row)}</div>
          </>}
          {row.is_active===false && <Badge>规格已停用</Badge>}
        </> },
        { key: 'price', header: '单价 / 库存', render: row => <>
          <div>{matrixValue(row.price_gbp,'price_gbp') > 0 ? money(row.price_gbp) : '未定价'}{row.products.collection==='silk-fabric' && ' / 米'}</div>
          <div className={s.cellSub}>库存 {row.stock_qty ?? '—'}{row.products.collection==='silk-fabric' ? ' 米' : ' 件'}</div>
        </> },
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
        { key: 'profit', header: '预计订单利润', render: ({ result: r }) => r?.low == null ? '—' : <>
          <div className={s.cellMain}>{range(r.low, r.high, yuan)}</div>
          <div className={s.cellSub}>{r.shipping ? '收运费 ' + money(r.shipping) : '免邮'}</div></> },
        { key: 'margin', header: '预计订单利润率', render: ({ result: r }) => {
          if (r?.low == null) return '—'
          const below = model.target !== '' && r.minMargin < Number(model.target)
          return <><div>{range(r.minMargin, r.maxMargin, pct)}</div>
            {r.low < 0 ? <Badge tone="danger">{r.high < 0 ? '预计亏损' : '可能亏损'}</Badge>
              : model.target !== '' && <Badge tone={below ? 'warning' : 'success'}>{below ? '低于目标' : '达标'}</Badge>}</>
        } },
      ]} />
      {pages>1 && <Pager page={currentPage} totalPages={pages} total={filtered.length} onChange={setPage} unit="个规格" />}
    </Card>
    {!scope && <SaveBar dirty={dirty} error={validation} disabled={!dirty || !!validation} saving={saving} onSave={save}>
      保存成本与参数
    </SaveBar>}
  </div>
  return display(content, <>
    {validation && <span className={s.textDanger} role="alert">{validation}</span>}
    <Button disabled={saving} onClick={close}>关闭</Button>
    <Button variant="primary" disabled={!dirty || !!validation} loading={saving} onClick={save}>保存成本与参数</Button>
  </>)
}
