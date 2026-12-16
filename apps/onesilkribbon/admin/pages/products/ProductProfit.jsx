'use client'

import { storefrontCopy } from '@/lib/storefront-copy'
import { CHECKOUT_COUNTRIES } from '@/lib/checkout-countries'
import { useDeferredValue, useEffect, useMemo, useState } from 'react'
import p from './products.module.css'
import { matrixValue } from './sku-matrix'
import { api } from '../../lib/api'
import { money } from '../../lib/format'
import { bulkCostTargets, estimateProfit, profitError, validCost, matchesProfitSearch } from '../../lib/profit'
import { useAdminConfig } from '../../config'
import {
  Modal, Badge, Button, ButtonLink, Card, DataTable, Field, Input, Notice, Pager, SaveBar, SearchInput,
  Select, Tabs, TabPanel, SkeletonRows, useToast, useUnsavedWarning, styles as s,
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
const regionNames = (() => {
  try { return new Intl.DisplayNames(['zh-CN'], { type: 'region' }) } catch { return null }
})()
const countryLabel = code => {
  const name = regionNames?.of(code) || CHECKOUT_COUNTRIES.find(country => country.code === code)?.name || code
  return `${name} · ${code}`
}

function describe(sku) {
  const attrs = Object.values(sku.attributes || {}).filter(Boolean)
  if (!attrs.length) attrs.push(sku.colour, sku.width_mm && sku.width_mm + 'mm', sku.length_m && sku.length_m + 'm')
  return [sku.sku_code, ...attrs].filter(Boolean).join(' · ')
}

// “全部系列”里只要含有面料规格，就允许按 0.1 米试算；非面料行由 estimateProfit 按行判断是否支持小数数量。
export function profitQuantityRule(collection, rows) {
  const fabric = collection === 'silk-fabric'
  const hasFabricRows = rows.some(row => row.products?.collection === 'silk-fabric')
  const allowsFraction = fabric || (!collection && hasFabricRows)
  const mixedQty = !fabric && allowsFraction && rows.some(row => row.products?.collection !== 'silk-fabric')
  return { fabric, allowsFraction, mixedQty }
}

export function profitQuantityValid(allowsFraction, quantity) {
  return allowsFraction
    ? /^\d{1,3}(?:\.\d)?$/.test(quantity) && Number(quantity) > 0 && Number(quantity) <= 999
    : /^[1-9]\d{0,2}$/.test(quantity)
}

// Resolve the selected destination's shipping rule exactly like checkout:
// inherit/missing rule uses the shop-wide base settings, custom uses the market
// override, closed disables estimates. The market rules come from
// store_markets_v1 via GET /api/admin/profit (lib/markets.js deliveryFor shape).
export function marketShippingFor(country, baseShipping, rules = {}) {
  const code = String(country || 'GB').trim().toUpperCase()
  const rule = rules && Object.hasOwn(rules, code) ? rules[code] : null
  if (rule?.mode === 'closed') return { code, mode: 'closed', closed: true, blocked: true, shipping: null }
  const validAmount = value => /^\d{1,5}(?:\.\d{1,2})?$/.test(String(value ?? '').trim())
  if (rule?.mode === 'custom' && validAmount(rule.shipping) && validAmount(rule.threshold) && typeof rule.free === 'boolean') {
    return {
      code, mode: 'custom', closed: false,
      shipping: {
        shippingRate: Number(rule.shipping),
        freeShippingThreshold: Number(rule.threshold),
        freeShippingEnabled: rule.free,
      },
    }
  }
  return { code, mode: 'inherit', closed: false, shipping: baseShipping || null }
}

export default function ProductProfit({ scope, onClose, onSaved, setFilters, initialSearch = '', initialCollection = '' }) {
  const { collections } = useAdminConfig()
  const toast = useToast()
  const [data, setData] = useState(null)
  const [model, setModel] = useState(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [search, setSearch] = useState(initialSearch)
  const [collection, setCollection] = useState(scope?.product.collection || initialCollection)
  const [selection, setSelection] = useState(null)
  const [country, setCountry] = useState('GB')
  const [quantity, setQuantity] = useState('1')
  const [page, setPage] = useState(1)
  const [bulk, setBulk] = useState('')
  const modelOnly = !!scope
  // 保存后的成本快照只在 data 变化时序列化；当前草稿只在模型变化时序列化一次。
  const savedModelJson = useMemo(() => data?.model ? JSON.stringify(data.model) : '', [data])
  const modelJson = useMemo(() => model ? JSON.stringify(model) : '', [model])
  const dirty = !!model && !!data && model !== data.model && modelJson !== savedModelJson
  useUnsavedWarning(dirty)
  useEffect(() => {
    const controller = new AbortController()
    api(modelOnly ? endpoint + '?view=model' : endpoint, { signal: controller.signal, cache: 'no-store' }).then(result => {
      if (controller.signal.aborted) return
      setData(result)
      setModel(result.model)
    }).catch(err => { if (!controller.signal.aborted) setError(err.message) })
    return () => controller.abort()
  }, [modelOnly])

  const validation = model ? profitError(model) : ''
  const ready = !!model && !!model.rate && [model.packaging, model.fee, model.fixed].every(v => v !== '')
  // Draft rows have no persistent SKU identifier until the product is saved.
  const source = useMemo(() => scope
    ? scope.skus.filter(k => k.id).map(k => ({ ...k, products: scope.product }))
    : (data?.skus || []), [scope, data])
  const { fabric, allowsFraction, mixedQty } = profitQuantityRule(collection, source)
  const validQty = profitQuantityValid(allowsFraction, quantity)
  const deferredSearch = useDeferredValue(search)
  const deferredQuantity = useDeferredValue(quantity)
  const deferredModel = useDeferredValue(model)
  const effectiveModel = deferredModel ?? model
  // 搜索、数量或成本模型变化时，先让输入框即时响应，再在低优先级渲染里重算试算结果。
  const computed = useMemo(() => {
    if (!data || !effectiveModel) return null
    const em = effectiveModel
    const shippingInfo = marketShippingFor(country, data.baseShipping || data.shipping, data.markets?.rules || {})
    const marketClosed = !!shippingInfo.closed
    const deferredValidation = profitError(em)
    const deferredReady = !!em.rate && [em.packaging, em.fee, em.fixed].every(v => v !== '')
    const deferredQtyOk = profitQuantityValid(allowsFraction, deferredQuantity)
    const query = deferredSearch.trim().toLowerCase()
    const canEstimate = !deferredValidation && deferredQtyOk && deferredReady && !marketClosed
    const candidates = source.filter(row => (!collection || row.products.collection === collection)
      && (!query || matchesProfitSearch(row.products.name + ' ' + storefrontCopy(row.products.name) + ' ' + describe(row), query, row)))
      .map(row => ({
        ...row,
        result: !deferredValidation && deferredQtyOk && !marketClosed && matrixValue(row.price_gbp, 'price_gbp') > 0 &&
          estimateProfit(row, em, shippingInfo.shipping, country === 'US', Number(deferredQuantity)),
      }))
    const groups = {
      all: candidates,
      missing: candidates.filter(row => em.costs[row.id] == null),
      loss: candidates.filter(row => row.result?.low < 0),
      below: em.target === '' ? [] : candidates.filter(row => row.result?.minMargin < Number(em.target)),
    }
    return { candidates, groups, canEstimate, shippingInfo }
  }, [data, effectiveModel, source, collection, deferredSearch, deferredQuantity, allowsFraction, country])

  function close() {
    if (!saving && (!dirty || window.confirm('当前成本或试算参数还未保存，确认放弃吗？'))) onClose()
  }
  function display(content, footer) {
    return scope ? <Modal open drawer width={970} title={'成本与利润 · ' + storefrontCopy(scope.product.name)}
      onClose={saving ? undefined : close} footer={footer}>{content}</Modal> : content
  }
  if (error) return display(<Notice tone="danger">{error}</Notice>)
  if (!model || !computed) return display(<SkeletonRows rows={5} />)
  const { costs } = model
  const { candidates, groups, canEstimate, shippingInfo } = computed
  const marketClosed = !!shippingInfo?.closed
  const marketHint = marketClosed
    ? '该市场暂停配送，不计算订单利润'
    : shippingInfo?.shipping
      ? `${shippingInfo.mode === 'custom' ? '使用市场自定义运费' : '沿用店铺基础运费'}：${money(shippingInfo.shipping.shippingRate)}${shippingInfo.shipping.freeShippingEnabled ? '，满 ' + money(shippingInfo.shipping.freeShippingThreshold) + ' 免邮' : '，无免邮'}`
      : '沿用店铺基础运费'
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

  const showTabs = !scope || source.length > 1
  const filteredTable = <>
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
  </>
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
        {!scope && <Select aria-label="系列" value={collection} style={{ width: 220 }} onChange={e => { setCollection(e.target.value); setFilters?.({collection:e.target.value,fabricType:'',page:1}); filterBy('all') }}>
          <option value="">全部系列</option>
          {collections.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
        </Select>}
        <SearchInput value={search} placeholder="搜索商品、规格或编码" onChange={value => { setSearch(value); setFilters?.({q:value,page:1}); filterBy('all') }} />
        <Input style={{ width: 135 }} aria-label="批量单位成本" inputMode="decimal" placeholder="单位成本（元）" value={bulk} onChange={e => setBulk(e.target.value.trim())} />
        <Button disabled={saving || !validCost(bulk) || !targets.length} onClick={applyBulk}>补填 {targets.length} 个启用规格</Button>
      </div>}
      <div className={s.toolbar}>
        <Field label="配送地区" hint={marketHint}><Select value={country} style={{ width: 200 }} onChange={e => { setCountry(e.target.value); filterBy('all') }}>
          {CHECKOUT_COUNTRIES.map(item => <option key={item.code} value={item.code}>{countryLabel(item.code)}</option>)}
        </Select></Field>
        <Field label={fabric ? '每单米数（0.1 米起）' : mixedQty ? '每单数量（面料可填 0.1 米，其他按整数）' : allowsFraction ? '每单米数（0.1 米起）' : '每单同规格数量'}><Input style={{ width: 120 }} inputMode={allowsFraction ? 'decimal' : 'numeric'} value={quantity} onChange={e => { setQuantity(e.target.value); filterBy('all') }} /></Field>
      </div>
      <details className={p.calculation}>
        <summary>利润怎么算？</summary>
        商品毛利率只扣商品成本。订单利润按含运费实收金额，扣除货品、物流、包装及支付费用后计算。未计折扣、税费、广告和退货。订单运费按所选配送地区的市场规则计算；暂停配送的地区不试算。美国按物流上限判断是否达标。
      </details>
      {marketClosed && <Notice tone="warning">当前配送地区暂停配送，无法试算订单利润。请在“全球市场”中开启配送，或改选其他配送地区。</Notice>}
      {!ready && <Notice tone="warning">填入汇率和单位成本即可看商品毛利率。补齐包装、支付费率和固定手续费后显示订单利润，无费用请填 0。</Notice>}
      {!validQty && <Notice tone="danger">{fabric ? '米数请填 0.1 至 999，最多一位小数。' : mixedQty ? '数量请填 1 至 999 的整数；面料可填 0.1 至 999 米（最多一位小数），试算小数时只显示面料规格。' : allowsFraction ? '米数请填 0.1 至 999，最多一位小数。' : '数量请填 1 至 999 的整数。'}</Notice>}
      {showTabs && <Tabs idPrefix="profit-filter" value={selection?.key || 'all'} onChange={filterBy} tabs={[
        { key: 'all', label: '全部规格', count: candidates.length },
        { key: 'missing', label: '待补成本', count: groups.missing.length },
        { key: 'loss', label: '亏损风险', count: canEstimate ? groups.loss.length : marketClosed ? '暂停配送' : '待试算' },
        { key: 'below', label: '低于目标', count: !model.target ? '未设目标' : canEstimate ? groups.below.length : marketClosed ? '暂停配送' : '待试算' },
      ]} />}
      {showTabs
        ? <TabPanel idPrefix="profit-filter" tabKey={selection?.key || 'all'}>{filteredTable}</TabPanel>
        : filteredTable}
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
