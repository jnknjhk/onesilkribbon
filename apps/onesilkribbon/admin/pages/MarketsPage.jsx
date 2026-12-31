'use client'

import { useEffect, useState } from 'react'
import { CHECKOUT_COUNTRIES } from '@/lib/checkout-countries'
import { currencies, foreignCurrencies, templates, deliveryFor, rateFor, validMarkets, calculateSettlementTotals, formatMinorCurrency } from '@/lib/markets'
import { calculateTotals, formatGBP } from '@/lib/pricing'
import { api } from '../lib/api'
import {
  PageHeader, Card, DataTable, Badge, Button, ButtonLink, Field, Input, Select, Checkbox, Tabs, TabPanel,
  Notice, SaveBar, SkeletonRows, Stat, useToast, useUnsavedWarning, styles as s,
} from '../ui'

const endpoint = '/api/admin/markets'
const names = new Intl.DisplayNames(['zh-CN'], { type: 'region' })
const title = code => names.of(code) + ' · ' + code
const tabs = [{ key: 'shipping', label: '国家与配送' }, { key: 'rates', label: '汇率管理' }]
const modeLabel = { inherit: '沿用店铺', custom: '自定义', closed: '暂停配送' }
const validAmount = value => /^\d{1,5}(?:\.\d{1,2})?$/.test(value)
const validRateValue = value => /^\d{1,5}(?:\.\d{1,6})?$/.test(value) && Number(value) > 0

export default function MarketsPage() {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    api(endpoint, { signal: controller.signal, cache: 'no-store' })
      .then(result => { if (!controller.signal.aborted) setData(result) })
      .catch(err => { if (!controller.signal.aborted) setError(err.message) })
    return () => controller.abort()
  }, [])
  return <>
    <PageHeader title="全球市场" subtitle="按收货国家计算配送费用，支持顾客按本地货币直接结算（邮费向上取整至 .9，免邮门槛向上取整至 9）"
      actions={<ButtonLink href="/admin/settings">店铺基础运费</ButtonLink>} />
    {error ? <Notice tone="danger">{error} <Button onClick={() => window.location.reload()}>重试</Button></Notice>
      : data ? <Editor data={data} onSaved={setData} /> : <SkeletonRows rows={6} />}
  </>
}

function Editor({ data, onSaved }) {
  const toast = useToast()
  const [model, setModel] = useState(data.model)
  const [selected, setSelected] = useState('US')
  const [subtotal, setSubtotal] = useState('49')
  const [tab, setTab] = useState('shipping')
  const [saving, setSaving] = useState(false)
  const { rules, manual } = model
  const { base, fx } = data
  const dirty = JSON.stringify(model) !== JSON.stringify(data.model)
  useUnsavedWarning(dirty)
  const countries = CHECKOUT_COUNTRIES.map(({ code }) => code)
  const active = countries.filter(c => rules[c]?.mode !== 'closed').length
  const custom = countries.filter(c => rules[c]?.mode === 'custom').length
  const valid = validMarkets(model)
  const invalidCountries = countries.filter(code => {
    const r = rules[code]
    if (!r || r.mode !== 'custom') return false
    if (!validAmount(String(r.shipping ?? ''))) return true
    if (r.free && !validAmount(String(r.threshold ?? ''))) return true
    return false
  })
  const invalidRates = foreignCurrencies.filter(unit => manual[unit] && !validRateValue(String(manual[unit])))
  const current = rules[selected] || { mode: 'inherit', shipping: String(base.shippingRate),
    threshold: String(base.freeShippingThreshold), free: base.freeShippingEnabled }
  const currency = currencies[selected]
  const rate = rateFor(model, fx, currency)
  const delivery = deliveryFor(base, rules, selected)
  const totals = delivery && valid && validAmount(subtotal) ? calculateTotals(subtotal, delivery) : null
  const settledPreview = delivery && valid && validAmount(subtotal) && rate
    ? calculateSettlementTotals({ subtotalGbp: subtotal, shippingSettings: delivery, currency, rate })
    : null
  const invalidParts = [
    invalidCountries.length ? `配送参数异常：${invalidCountries.map(c => title(c)).join('、')}` : '',
    invalidRates.length ? `手动汇率异常：${invalidRates.join('、')}` : '',
  ].filter(Boolean)
  const invalid = !valid
    ? (invalidParts.length
      ? `${invalidParts.join('；')}（运费/门槛须为非负数且最多两位小数；手动汇率须大于 0 且最多六位小数）`
      : '运费和门槛需为非负数，最多两位小数。手动汇率必须大于零，最多六位小数。')
    : ''
  const changed = countries.filter(code => JSON.stringify(rules[code]) !== JSON.stringify(data.model.rules[code]))
  const changedRates = foreignCurrencies.filter(unit => manual[unit] !== data.model.manual[unit])

  function patch(values) {
    if (selected === 'GB') return
    const nextRule = { ...current, ...values }
    // Normalize disabled fields back to valid base defaults so clearing a field
    // and then toggling off free-shipping or switching out of custom mode can
    // never leave a hidden invalid value that deadlocks SaveBar.
    if (nextRule.mode !== 'custom' && !validAmount(String(nextRule.shipping ?? ''))) {
      nextRule.shipping = String(base.shippingRate)
    }
    if ((nextRule.mode !== 'custom' || !nextRule.free) && !validAmount(String(nextRule.threshold ?? ''))) {
      nextRule.threshold = String(base.freeShippingThreshold)
    }
    setModel({ ...model, rules: { ...rules, [selected]: nextRule } })
  }
  function setRate(unit, value) {
    const next = { ...manual }
    if (value) next[unit] = value
    else delete next[unit]
    setModel({ ...model, manual: next })
  }
  async function save() {
    const summary = changed.map(c => title(c) + ' · ' + modeLabel[rules[c].mode] +
      (rules[c].mode === 'custom' ? ' £' + rules[c].shipping + (rules[c].free ? ' · 满 £' + rules[c].threshold + ' 免邮' : ' · 不免邮') : ''))
    if (changedRates.length) summary.push('更新参考汇率 ' + changedRates.join('、'))
    const rateWarnings = foreignCurrencies
      .filter(unit => manual[unit] && fx?.rates?.[unit])
      .map(unit => {
        const manualVal = Number(manual[unit])
        const autoVal = Number(fx.rates[unit])
        const diffPct = autoVal > 0 ? Math.abs(manualVal - autoVal) / autoVal * 100 : 0
        return diffPct > 15 ? `⚠ ${unit} 手动汇率 ${manualVal} 与自动参考汇率 ${autoVal} 偏差 ${diffPct.toFixed(1)}%` : null
      })
      .filter(Boolean)
    if (rateWarnings.length) summary.push('', ...rateWarnings)
    if (!window.confirm(summary.join('\n') + '\n保存后将影响新订单及顾客看到的报价。确认发布？')) return
    setSaving(true)
    try {
      const { revision } = await api(endpoint, { method: 'POST', body: { model, revision: data.revision } })
      onSaved({ ...data, revision, model })
      toast.success('市场设置已发布')
    } catch (err) { toast.error(err.message) }
    finally { setSaving(false) }
  }

  return <div className={s.stack}>
    <div className={s.grid3}>
      <Stat label="开放配送" value={active + ' / ' + countries.length} sub={'独立运费 ' + custom + ' 个市场'} />
      <Stat label="参考货币（含英镑）" value={1 + foreignCurrencies.filter(c => rateFor(model, fx, c)).length}
        sub={'手动汇率 ' + Object.keys(manual).length + ' 个'} />
      <Stat label="自动汇率最近更新" value={fx ? new Date(fx.checked).toLocaleDateString('zh-CN') : '暂无'}
        sub="每日首次访问时刷新 · Frankfurter" />
    </div>
    {data.stale && <Notice tone="warning">自动汇率暂未更新。沿用上次有效值，缺少汇率的货币以英镑展示。</Notice>}
    <Card title="订单试算" subtitle="使用当前编辑值预览，保存后生效。邮费自动向上取整至 .90，满免门槛向上取整至个位 9。">
      <div className={s.grid3}>
        <Field label="收货国家或地区"><Select value={selected} onChange={e => setSelected(e.target.value)}>
          {countries.map(c => <option key={c} value={c}>{title(c)} · {currencies[c]}</option>)}
        </Select></Field>
        <Field label="折后商品金额（£）"><Input value={subtotal} inputMode="decimal" onChange={e => setSubtotal(e.target.value)} /></Field>
        <div aria-live="polite">
          {totals ? <><div className={s.cellMain}>英镑基准 {formatGBP(totals.total)} · {totals.freeShipping ? '免邮' : '运费 ' + formatGBP(totals.shipping)}</div>
            <div className={s.cellSub}>{settledPreview
              ? `顾客实付 ${formatMinorCurrency(settledPreview.totalMinor, currency)} · ${settledPreview.freeShipping ? '免邮' : '运费 ' + formatMinorCurrency(settledPreview.shippingMinor, currency)}${delivery?.freeShippingEnabled ? '（满 ' + formatMinorCurrency(settledPreview.thresholdMinor, currency) + ' 免邮）' : ''}`
              : '缺少参考汇率，按 GBP 结算'}</div></>
            : <Badge tone="warning">{delivery ? '请检查金额和参数' : '该市场暂停配送'}</Badge>}
        </div>
      </div>
    </Card>
    <Tabs idPrefix="markets" tabs={tabs} value={tab} onChange={setTab} />
    <TabPanel idPrefix="markets" tabKey={tab} className={s.stack}>
    {tab === 'shipping' ? <>
      <Card title={title(selected) + ' · 配送设置'} subtitle="沿用店铺的市场随基础运费变化。模板只填入当前国家，实际物流成本需另行核实。">
        {selected === 'GB' ? <ButtonLink href="/admin/settings">在店铺设置中调整英国运费</ButtonLink> :
          <div className={s.stack}>
            <div className={s.grid3}>
              <Field label="配送方式"><Select disabled={saving} value={current.mode} onChange={e => patch({ mode: e.target.value })}>
                {Object.entries(modeLabel).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </Select></Field>
              <Field label="每单运费（£）"><Input inputMode="decimal" disabled={saving || current.mode !== 'custom'}
                value={current.mode === 'custom' ? current.shipping : delivery?.shippingRate ?? ''} onChange={e => patch({ shipping: e.target.value.trim() })} /></Field>
              <Field label="免邮门槛（£）"><Input inputMode="decimal" disabled={saving || current.mode !== 'custom' || !current.free}
                value={current.mode === 'custom' ? current.threshold : delivery?.freeShippingThreshold ?? ''} onChange={e => patch({ threshold: e.target.value.trim() })} /></Field>
            </div>
            {current.mode === 'custom' && <Checkbox checked={current.free} disabled={saving} onChange={free => patch({ free })}>达到门槛免邮</Checkbox>}
            <div className={s.toolbar}>
              {Object.entries(templates).map(([id, t]) => <Button key={id} size="sm" disabled={saving}
                onClick={() => patch({ mode: 'custom', free: true, shipping: t.shipping, threshold: t.threshold })}>
                {t.label} £{t.shipping} / £{t.threshold}</Button>)}
            </div>
          </div>}
      </Card>
      <Card title="全部市场" subtitle="选择市场，查看上方试算与配送设置。金额以英镑计。">
        <div className={s.tiles}>
          {countries.map(code => {
            const shipping = deliveryFor(base, rules, code)
            const mode = rules[code]?.mode || 'inherit'
            const hasError = invalidCountries.includes(code)
            return <button className={s.market} key={code} aria-pressed={selected === code}
              style={hasError ? { borderColor: '#b42318', boxShadow: '0 0 0 1px #b42318' } : undefined}
              onClick={() => { setSelected(code); window.scrollTo(0, 0) }}>
              <strong>{title(code)} · {currencies[code]}</strong>
              <Badge tone={hasError ? 'danger' : !shipping ? 'danger' : mode === 'custom' ? 'success' : 'neutral'}>{hasError ? '参数错误' : modeLabel[mode]}</Badge>
              <span>{shipping ? '运费 £' + shipping.shippingRate + (shipping.freeShippingEnabled ? ' · 满 £' + shipping.freeShippingThreshold + ' 免邮' : ' · 无免邮') : '暂停配送'}</span>
            </button>
          })}
        </div>
      </Card>
    </> :
      <Card title="1 英镑可兑换的当地货币" subtitle="同一货币共用汇率。清空手动值后恢复自动换算，只改变参考显示。">
        <DataTable rowKey="unit" rows={foreignCurrencies.map(unit => ({ unit }))} columns={[
          { key: 'unit', header: '货币', primary: true, render: r => r.unit },
          { key: 'auto', header: '参考汇率', render: r => fx?.rates[r.unit] ?? '—' },
          { key: 'date', header: '数据日期', render: r => fx?.dates[r.unit] || '—' },
          { key: 'manual', header: '手动汇率', render: r => {
            const bad = invalidRates.includes(r.unit)
            return <Input aria-label={r.unit + ' 手动汇率'} aria-invalid={bad || undefined}
              style={{ maxWidth: 145, ...(bad ? { borderColor: '#b42318' } : {}) }}
              disabled={saving} value={manual[r.unit] || ''} placeholder="自动" inputMode="decimal" onChange={e => setRate(r.unit, e.target.value.trim())} />
          } },
          { key: 'actual', header: '当前值', render: r => rateFor(model, fx, r.unit) ?? '—' },
        ]} />
      </Card>}
    </TabPanel>
    {dirty && <div><Button disabled={saving} onClick={() => { if (window.confirm('放弃所有未保存的市场调整？')) setModel(data.model) }}>撤销全部修改</Button></div>}
    <SaveBar dirty={dirty} saving={saving} error={invalid} disabled={!dirty || !valid} onSave={save}>发布市场设置</SaveBar>
  </div>
}
