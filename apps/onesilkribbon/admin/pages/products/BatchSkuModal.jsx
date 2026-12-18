'use client'
// SKU 批量调整：先按属性圈定范围，再统一改价格/库存，或批量启用/停用。
// 只算出新的 skus 数组交回编辑页（onApply），真正写库要等编辑页点"保存"。
// 修改前先核对预览；金额/库存按精确十进制计算，不静默四舍五入。
import { useState } from 'react'
import { Modal, Button, Field, Select, Input, Segmented, Notice, styles as s } from '../../ui'
import {
  BATCH_FILTER_ALL, batchFilterSummary, batchFilterTargets, encodeBatchFilterOption,
  matrixValue, normalizeBatchFilter, setBatchFilterOption,
} from './sku-matrix'

function fieldLabel(field, fabricMode) {
  if (field === 'price_gbp') return fabricMode ? '价格 (£/米)' : '价格 (£)'
  return fabricMode ? '库存（米）' : '库存'
}

function parseDecimal(raw) {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(raw).trim())
  if (!match) return null
  const fraction = (match[3] || '').replace(/0+$/, '')
  const digits = BigInt(match[2] + fraction)
  return { negative: match[1] === '-' && digits !== 0n, digits, scale: fraction.length }
}

function formatUnits(units, scaleLimit) {
  const digits = units.toString().padStart(scaleLimit + 1, '0')
  if (!scaleLimit) return digits
  const whole = digits.slice(0, -scaleLimit)
  const fraction = digits.slice(-scaleLimit).replace(/0+$/, '')
  return fraction ? `${whole}.${fraction}` : whole
}

function skuLabel(sku) {
  const values = Object.values(sku.attributes || {}).filter(Boolean)
  return values.length ? values.join(' / ') : sku.colour || sku.sku_code || '规格'
}

// 纯计算，方便测试：返回每行修改前后和新的 skus 数组；精度不合法时返回 error，不做任何舍入。
export function planBatchAdjustment({ skus, targets, field, mode, value, fabricMode }) {
  const raw = String(value ?? '').trim()
  const decimal = parseDecimal(raw)
  if (!decimal) return { error: '请输入有效数字' }
  const label = field === 'price_gbp' ? '价格' : '库存'
  const scaleLimit = field === 'price_gbp' ? 2 : fabricMode ? 1 : 0
  const precisionHint = field === 'price_gbp' ? '价格最多两位小数' : fabricMode ? '库存按 0.1 米填写' : '库存须为整数'
  if (mode === 'multiply' && (decimal.negative || decimal.digits === 0n)) return { error: '倍数必须大于 0' }
  if (mode === 'set' && decimal.negative) return { error: `${label}不能为负数` }
  if (mode !== 'multiply' && decimal.scale > scaleLimit) return { error: precisionHint }

  const targetSet = new Set(targets)
  const factor = 10n ** BigInt(scaleLimit)
  const divisor = 10n ** BigInt(decimal.scale)
  const signed = decimal.negative ? -decimal.digits : decimal.digits
  const nextSkus = []
  const changes = []
  let clamped = 0
  for (const sku of skus) {
    if (!targetSet.has(sku)) { nextSkus.push(sku); continue }
    const currentNumber = Number(sku[field] ?? 0)
    const currentUnits = Number.isFinite(currentNumber) ? Math.round(currentNumber * 10 ** scaleLimit) : 0
    const current = BigInt(currentUnits)
    let next
    if (mode === 'set') next = decimal.digits * factor / divisor
    else if (mode === 'add') next = current + signed * factor / divisor
    else {
      const product = current * decimal.digits
      if (product % divisor !== 0n) {
        return { error: `乘以 ${raw} 会有超过${field === 'price_gbp' ? '两位小数' : fabricMode ? '一位小数' : '整数'}的结果，无法精确计算，请调整数值或改用“设为”` }
      }
      next = product / divisor
    }
    if (next < 0n) { clamped += 1; next = 0n }
    const nextText = formatUnits(next, scaleLimit)
    if (matrixValue(nextText, field, fabricMode) === null) return { error: '调整后的数值超出有效范围' }
    const beforeText = sku[field] == null || sku[field] === '' ? '' : String(sku[field])
    const changed = beforeText === '' || Number(beforeText) !== Number(nextText)
    if (!changed) { nextSkus.push(sku); continue }
    nextSkus.push({ ...sku, [field]: nextText })
    changes.push({ label: skuLabel(sku), before: beforeText || '未填', after: nextText })
  }
  if (!changes.length) return { error: '没有可应用的修改' }
  return { nextSkus, changes, clamped, label, fieldLabel: fieldLabel(field, fabricMode) }
}

function normalizeFilter(value) {
  return normalizeBatchFilter(value)
}

export default function BatchSkuModal({ open, onClose, skus, attrNames, onApply, fabricMode, initialField = 'price_gbp', initialFilter = {} }) {
  // The matrix passes its visible filter/group scope as initialFilter. Until the
  // merchant changes a filter control the modal derives its target set from that
  // prop, so opening with a matrix scope defaults to only the visible rows; any
  // manual edit overrides it and closing resets back to the next scope.
  const [filterOverride, setFilterOverride] = useState(null)   // attrName -> raw value (absent = all; '' = 未填写)
  const [field, setField] = useState(initialField)
  const [mode, setMode] = useState('set')    // 'set' | 'add' | 'multiply'
  const [value, setValue] = useState('')
  const [step, setStep] = useState('edit')   // 'edit' | 'review'
  const [plan, setPlan] = useState(null)
  const [error, setError] = useState('')
  const [lastBatch, setLastBatch] = useState(null)
  const [showAllChanges, setShowAllChanges] = useState(false)
  const [pendingToggle, setPendingToggle] = useState(null) // null | true | false
  const filter = filterOverride ?? normalizeFilter(initialFilter)
  const setFilter = update => setFilterOverride(
    typeof update === 'function' ? update(filter) : update
  )

  if (!open) return null

  const targets = batchFilterTargets(skus, filter)
  const targetSet = new Set(targets)
  const scoped = Object.keys(filter).length > 0
  const scopeSummary = batchFilterSummary(filter)

  function close() {
    setValue(''); setFilterOverride(null); setStep('edit'); setPlan(null); setError('')
    setShowAllChanges(false); setPendingToggle(null)
    onClose()
  }

  function review() {
    const result = planBatchAdjustment({ skus, targets, field, mode, value, fabricMode })
    if (result.error) { setError(result.error); return }
    setError('')
    setShowAllChanges(false)
    setPendingToggle(null)
    setPlan({
      ...result, field, mode,
      scope: scoped
        ? `按筛选条件选中的 ${targets.length} / ${skus.length} 个规格${scopeSummary ? `（${scopeSummary}）` : ''}`
        : `全部 ${skus.length} 个规格（含停用）`,
    })
    setStep('review')
  }

  function applyPlan() {
    if (!plan) return
    onApply(plan.nextSkus, `已调整 ${plan.changes.length} 个规格的${plan.label}`)
    setLastBatch({ before: skus, after: plan.nextSkus, count: plan.changes.length, fieldLabel: plan.fieldLabel })
    close()
  }

  function undoLastBatch() {
    if (!lastBatch) return
    onApply(lastBatch.before, `已撤销上次批量调整（${lastBatch.count} 个规格的${lastBatch.fieldLabel}）`)
    setLastBatch(null)
    close()
  }

  function applyToggle(active) {
    const nextSkus = skus.map(sku => targetSet.has(sku) ? { ...sku, is_active: active } : sku)
    onApply(nextSkus, `已${active ? '启用' : '停用'} ${targets.length} 个规格`)
    setLastBatch({ before: skus, after: nextSkus, count: targets.length, fieldLabel: active ? '启用状态' : '停用状态' })
    close()
  }

  const placeholder = mode === 'set' ? '输入新的数值' : mode === 'add' ? '正数增加，负数减少' : '倍数，例如 1.1 = 涨 10%'
  const canUndo = !!lastBatch && skus === lastBatch.after
  const footer = step === 'review' ? <>
    <Button onClick={() => { setStep('edit'); setPlan(null) }}>返回修改</Button>
    <Button variant="primary" disabled={!plan?.changes?.length} onClick={applyPlan}>应用 {plan?.changes?.length || 0} 项修改</Button>
  </> : <>
    <Button onClick={close}>取消</Button>
    <Button variant="primary" disabled={value === '' || !targets.length} onClick={review}>核对修改</Button>
  </>

  return (
    <Modal open title="批量调整规格" onClose={close} width={520} footer={footer}>
      <div className={s.stack}>
        {step === 'review' && plan ? <>
          <Notice tone="info">范围：{plan.scope}。将修改 {plan.changes.length} 个规格的{plan.fieldLabel}。</Notice>
          {plan.clamped > 0 && <Notice tone="warning">其中 {plan.clamped} 个规格会减到 0。</Notice>}
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 8 }}>
              <div className={s.fieldLabel} style={{ margin: 0 }}>
                修改前 → 修改后（{showAllChanges ? `全部 ${plan.changes.length} 项` : `显示前 ${Math.min(5, plan.changes.length)} 项，共 ${plan.changes.length} 项`}）
              </div>
              {plan.changes.length > 5 && (
                <Button size="sm" variant="ghost" onClick={() => setShowAllChanges(v => !v)}>
                  {showAllChanges ? '收起' : `展开全部 ${plan.changes.length} 项`}
                </Button>
              )}
            </div>
            <div className={s.stack} style={{ gap: 6, maxHeight: showAllChanges ? 260 : undefined, overflowY: showAllChanges ? 'auto' : undefined }}>
              {(showAllChanges ? plan.changes : plan.changes.slice(0, 5)).map((change, i) => (
                <div key={i} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 13 }}>
                  <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{change.label}</span>
                  <span className={s.num} style={{ whiteSpace: 'nowrap' }}>{change.before} → {change.after}</span>
                </div>
              ))}
            </div>
          </div>
          <div className={s.fieldHint}>核对无误后点“应用”，再点页面底部的“保存”才会写入。</div>
        </> : <>
          {canUndo && <Notice tone="info">
            上次批量调整了 {lastBatch.count} 个规格的{lastBatch.fieldLabel}。
            <Button size="sm" style={{ marginLeft: 8 }} onClick={undoLastBatch}>撤销上次批量调整</Button>
          </Notice>}
          {scoped && <Notice tone="info">
            当前范围：{scopeSummary}，共 {targets.length} 个规格。
            <Button size="sm" style={{ marginLeft: 8 }} onClick={() => { setFilter({}); setError('') }}>改为全部 {skus.length} 个规格</Button>
          </Notice>}
          {attrNames.length > 0 && (
            <div>
              <div className={s.fieldLabel} style={{ marginBottom: 8 }}>调整哪些规格（不选 = 全部）</div>
              <div className={s.grid2}>
                {attrNames.map(name => {
                  const opts = [...new Set(skus.map(k => String(k.attributes?.[name] ?? '')))]
                  if (Object.hasOwn(filter, name) && !opts.includes(filter[name])) opts.push(filter[name])
                  const selected = Object.hasOwn(filter, name) ? encodeBatchFilterOption(filter[name]) : BATCH_FILTER_ALL
                  return (
                    <Field key={name} label={name}>
                      <Select size="sm" value={selected} onChange={e => { setFilter(p => setBatchFilterOption(p, name, e.target.value)); setError('') }}>
                        <option value={BATCH_FILTER_ALL}>全部</option>
                        {opts.map(o => <option key={o} value={encodeBatchFilterOption(o)}>{o === '' ? '未填写' : o}</option>)}
                      </Select>
                    </Field>
                  )
                })}
              </div>
            </div>
          )}
          <Notice tone={targets.length ? 'info' : 'warning'}>
            {scoped ? `已选中 ${targets.length} / ${skus.length} 个规格` : `未按选项筛选，将调整全部 ${skus.length} 个规格（含停用）`}
          </Notice>

          <Field label="改什么" group>
            <Segmented value={field} onChange={v => { setField(v); setError('') }} options={[
              { value: 'price_gbp', label: fieldLabel('price_gbp', fabricMode) },
              { value: 'stock_qty', label: fieldLabel('stock_qty', fabricMode) },
            ]} />
          </Field>
          <Field label="怎么改" group>
            <Segmented value={mode} onChange={v => { setMode(v); setError('') }} options={[{ value: 'set', label: '设为' }, { value: 'add', label: '增加 / 减少' }, { value: 'multiply', label: '乘以' }]} />
          </Field>
          <Field label="数值" hint={field === 'price_gbp'
            ? '价格最多两位小数，不会自动四舍五入。'
            : fabricMode ? '库存按 0.1 米填写。' : '库存须为非负整数。'}>
            <Input type="number" step={field === 'price_gbp' ? '0.01' : fabricMode ? '0.1' : '1'} value={value} onChange={e => { setValue(e.target.value); setError('') }} placeholder={placeholder} />
          </Field>
          {error && <Notice tone="danger">{error}</Notice>}

          <div style={{ borderTop: '1px solid var(--border)', paddingTop: 14 }}>
            <div className={s.fieldLabel} style={{ marginBottom: 8 }}>或者批量启用 / 停用</div>
            {pendingToggle === null ? (
              <div style={{ display: 'flex', gap: 8 }}>
                <Button size="sm" icon="check" disabled={!targets.length} onClick={() => setPendingToggle(true)}>启用选中的</Button>
                <Button size="sm" variant="dangerGhost" icon="x" disabled={!targets.length} onClick={() => setPendingToggle(false)}>停用选中的</Button>
              </div>
            ) : (
              <Notice tone={pendingToggle ? 'info' : 'warning'}>
                <div style={{ marginBottom: 8 }}>
                  确定要批量{pendingToggle ? '启用' : '停用'} {scoped ? `筛选出的 ${targets.length}` : `全部 ${targets.length}`} 个规格吗？
                  {!pendingToggle && !scoped && '（当前未筛选，停用全部规格后顾客将无法购买该商品）'}
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <Button size="sm" variant={pendingToggle ? 'primary' : 'danger'} onClick={() => applyToggle(pendingToggle)}>
                    确认{pendingToggle ? '启用' : '停用'} {targets.length} 个规格
                  </Button>
                  <Button size="sm" onClick={() => setPendingToggle(null)}>取消</Button>
                </div>
              </Notice>
            )}
          </div>
          <div className={s.fieldHint}>调整后还需要点页面底部的“保存”才会生效。</div>
        </>}
      </div>
    </Modal>
  )
}
