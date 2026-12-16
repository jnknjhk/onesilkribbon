'use client'
import { useMemo, useState } from 'react'
import { Button, Card, Input, Modal, Notice, Select, useToast, styles as s } from '../../ui'
import { applyMatrix, matrixModel, planMatrix } from './sku-matrix'
import p from './products.module.css'

export function matrixBatchScope(model, filters = {}, group = '') {
  const scope = {}
  for (const dimension of model?.dimensions || []) {
    if (!dimension?.name) continue
    // Keep '' (未填写) selections: absence from scope means "all", while '' is
    // an explicit filter for rows whose attribute value is blank.
    if (dimension.selected != null) scope[dimension.name] = dimension.selected
  }
  const rowName = model?.axes?.[0]
  if (rowName && group !== '' && group != null && model?.rows?.[Number(group)] != null) {
    scope[rowName] = model.rows[Number(group)]
  }
  return scope
}

export default function SkuMatrix({ skus, names, fabric, field, setSkus, onUpdate, onList, onBatch }) {
  const [filters, setFilters] = useState({})
  const [group, setGroup] = useState('')
  const [action, setAction] = useState(null)
  const [applied, setApplied] = useState(null)
  const [value, setValue] = useState('')
  const toast = useToast()
  const model = useMemo(() => matrixModel(skus, names, filters), [skus, names, filters])
  const {rows, columns, indices, dimensions, axes} = model
  const label = field === 'price_gbp' ? (fabric ? '价格（£/米）' : '价格（£）') : fabric ? '库存（米）' : '库存'
  const step = field === 'price_gbp' ? 0.01 : fabric ? 0.1 : 1

  function preview(params) {
    try {
      const changes = planMatrix({model, skus, field, fabric, ...params})
      setAction({...params, changes})
    } catch (e) { toast.error(e.message) }
  }
  function fill(fill, row, col) {
    setValue('')
    setAction({ fill, row, col })
  }
  if (model.sparse) return <Notice>规格组合过多，请切换列表查看。<Button onClick={onList}>用列表编辑</Button></Notice>
  if (model.duplicate) return <Notice tone="warning">有规格名称重复，无法安全映射。<Button onClick={onList}>用列表编辑</Button></Notice>
  return <Card title={label} actions={<Button size="sm" icon="edit" onClick={() => onBatch?.(matrixBatchScope(model, filters, group))}>批量调整</Button>}
    subtitle="点行名或列名统一填写。可从 Excel 粘贴多格，空白格跳过。">
    <div className={s.toolbar}>
      {dimensions.map(({name,options,selected}) => <label key={name}>{name}
        <Select value={selected} onChange={e => setFilters({...filters,[name]:e.target.value})}>
          {options.map(v => <option value={v} key={v}>{v || '未填写'}</option>)}
        </Select>
      </label>)}
      {rows.length > 1 && <Select aria-label="只看一组" style={{width:180}} value={group} onChange={e => setGroup(e.target.value)}>
        <option value="">全部{axes[0] || '规格'}</option>
        {rows.map((name,r) => <option key={name} value={String(r)}>{name || '未填写'}</option>)}
      </Select>}
    </div>
    {applied?.field === field && <div role="status" className={s.summaryLine}>已修改 {applied.count} 项{label}，保存后生效</div>}
    <div className={p.scroll}>
      <table className={p.matrix}>
        <thead><tr><th>{axes.slice(0,2).join('/') || '规格'}</th>
          {columns.map((name,c) => <th scope="col" key={name}>
            <button aria-label={'整列填写 ' + name} disabled={!!group} onClick={() => fill('col',0,c)}>{name || '未填'} ↧</button>
          </th>)}
        </tr></thead>
        <tbody>{rows.map((name,r) => group && rows[Number(group)] != null && group !== String(r) ? null :
          <tr key={name}>
            <th scope="row"><button aria-label={'整行填写 ' + name} onClick={() => fill('row',r,0)}>{name || '未填'} →</button></th>
            {indices[r].map((index,c) => {
              const sku = skus[index]
              const stock = field === 'stock_qty'
              return <td key={c} data-empty={stock && sku && Number(sku.stock_qty) === 0}>
                {!sku ? '—' : sku.is_active === false ? '已停用' :
                  <Input type="number" min="0" step={step} aria-label={[name,columns[c],label].join(' ')}
                    value={sku[field] ?? ''} onChange={e => onUpdate(index,{[field]:e.target.value})}
                    onPaste={e => {
                      const text = e.clipboardData.getData('text')
                      if (/[\t\r\n]/.test(text)) {
                        e.preventDefault()
                        if (group && /\n./.test(text.trim())) return toast.error('请先选择全部分组再粘贴多行')
                        preview({text,row:r,col:c})
                      }
                    }}/>}
                {stock && sku?.id && Number(sku.stock_qty) !== Number(sku._loaded_stock_qty) &&
                  <small>原 {sku._loaded_stock_qty ?? 0}</small>}
              </td>
            })}
          </tr>)}</tbody>
      </table>
    </div>
    <Modal open={!!action} title={action?.changes ? '核对修改 · ' + label : label + ' · ' + (action?.fill === 'row' ? rows[action.row] + ' 整行' : columns[action?.col] + ' 整列')}
      onClose={() => setAction(null)} footer={<>
        <Button onClick={() => setAction(null)}>取消</Button>
        {action?.changes ? <Button variant="primary" onClick={() => {
          setSkus(applyMatrix(skus,field,action.changes))
          setAction(null)
          setApplied({field,count:action.changes.length})
        }}>应用 {action.changes.length} 项</Button> :
          <Button variant="primary" disabled={!value} onClick={() => preview({...action,text:value})}>预览修改</Button>}
      </>}>
      {action?.changes ? action.changes.map(item => <div className={p.change} key={item.index}>
        <span>{item.label}</span><strong>{item.before ?? '—'} → {item.next}</strong>
      </div>) : <>
        <p>仅修改当前规格组合中已启用的{action?.fill === 'col' ? '整列' : '整行'}。</p>
        <Input type="number" aria-label="统一填入" min="0" step={step} value={value} onChange={e => setValue(e.target.value)}/>
      </>}
    </Modal>
  </Card>
}
