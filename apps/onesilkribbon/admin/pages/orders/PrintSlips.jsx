'use client'
// 装箱单：一单一页，打印时自动隐藏后台的侧边栏和按钮
import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { useAdminConfig } from '../../config'
import { storefrontCopy } from '../../../lib/storefront-copy'
import { api } from '../../lib/api'
import { date, orderCurrency, hasForeignSettlement, orderSettledMoney } from '../../lib/format'
import { ORDER_STATUS } from '../../lib/status'
import { Button, ButtonLink, Notice, SkeletonRows, styles as s } from '../../ui'

const NON_SHIPPABLE_STATUSES = new Set(['cancelled', 'refunded', 'pending'])

function isMetreItem(it) {
  if (it?.unit === 'm') return true
  if (/\bcontinuous cut\b/i.test(String(it?.sku_description || ''))) return true
  const q = Number(it?.quantity)
  return Number.isFinite(q) && !Number.isInteger(q)
}

function fmtQty(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return '0'
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100)
}

function stripCutLength(desc) {
  return String(desc || '').replace(/\s*·\s*continuous cut\s+[\d.]+\s*m\b/i, '').trim()
}

export default function PrintSlips() {
  const cfg = useAdminConfig()
  const numbers = useSearchParams().get('numbers') || ''
  const [orders, setOrders] = useState(null)
  const [shippableOnly, setShippableOnly] = useState(false)
  const [showPickingList, setShowPickingList] = useState(false)
  const [showAmounts, setShowAmounts] = useState(true)
  const [error, setError] = useState('')

  const requestedNumbers = useMemo(
    () => numbers.split(',').map(v => v.trim()).filter(Boolean),
    [numbers],
  )

  useEffect(() => {
    if (!numbers) { setOrders([]); return }
    api(`/api/admin/orders?numbers=${encodeURIComponent(numbers)}`)
      .then(d => setOrders(d.orders || []))
      .catch(e => setError(e.message))
  }, [numbers])

  if (error) return <Notice tone="danger">{error}</Notice>
  if (!orders) return <SkeletonRows rows={8} />

  const abnormalOrders = orders.filter(o => NON_SHIPPABLE_STATUSES.has(o.status))
  const foundSet = new Set(orders.map(o => o.order_number))
  const missingNumbers = requestedNumbers.slice(0, 100).filter(n => !foundSet.has(n))
  const truncated = requestedNumbers.length > 100
  const visibleOrders = shippableOnly ? orders.filter(o => !NON_SHIPPABLE_STATUSES.has(o.status)) : orders
  const pickingRows = (() => {
    const map = new Map()
    for (const o of visibleOrders) {
      for (const it of o.items || []) {
        const metre = isMetreItem(it)
        const baseDesc = metre ? stripCutLength(it.sku_description) : (it.sku_description || '')
        const key = `${it.product_name || ''}||${baseDesc}||${metre ? 'm' : 'pcs'}`
        const prev = map.get(key) || { product_name: it.product_name || '—', sku_description: baseDesc, metre, qty: 0, cuts: [], orders: 0 }
        const q = Number(it.quantity) || 0
        prev.qty = Math.round((prev.qty + q) * 100) / 100
        if (metre && q > 0) prev.cuts.push(fmtQty(q))
        prev.orders += 1
        map.set(key, prev)
      }
    }
    return [...map.values()].sort((a, b) => a.product_name.localeCompare(b.product_name) || a.sku_description.localeCompare(b.sku_description))
  })()

  return (
    <div>
      <div className={s.noPrint} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16, gap: 12, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <ButtonLink href="/admin/orders" size="sm" icon="arrowLeft">返回订单列表</ButtonLink>
          <span className={s.muted}>{visibleOrders.length} 张装箱单</span>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Button size="sm" onClick={() => setShowAmounts(v => !v)}>
            {showAmounts ? '隐藏金额（礼品单）' : '显示订单金额'}
          </Button>
          {visibleOrders.length > 1 && (
            <Button size="sm" onClick={() => setShowPickingList(v => !v)}>
              {showPickingList ? '隐藏汇总拣货单' : '附带汇总拣货单'}
            </Button>
          )}
          {abnormalOrders.length > 0 && (
            <Button size="sm" onClick={() => setShippableOnly(v => !v)}>
              {shippableOnly ? `显示全部（含 ${abnormalOrders.length} 单异常）` : '仅保留可发货订单'}
            </Button>
          )}
          <Button variant="primary" icon="printer" onClick={() => window.print()} disabled={!visibleOrders.length}>打印</Button>
        </div>
      </div>
      {abnormalOrders.length > 0 && !shippableOnly && (
        <div className={s.noPrint} style={{ marginBottom: 16 }}>
          <Notice tone="danger">
            当前打印列表包含 {abnormalOrders.length} 笔不可发货订单（
            {abnormalOrders.map(o => `${o.order_number}：${ORDER_STATUS[o.status]?.label || o.status}`).join('、')}
            ）。为避免误发已取消/已退款/未付款包裹，请点击上方「仅保留可发货订单」后再打印。
          </Notice>
        </div>
      )}
      {(truncated || missingNumbers.length > 0) && (
        <div className={s.noPrint} style={{ marginBottom: 16 }}>
          <Notice tone="warning">
            {truncated ? `单次最多打印 100 张，已自动截断超出部分（共选择 ${requestedNumbers.length} 单）。` : ''}
            {missingNumbers.length > 0 ? `以下订单未找到：${missingNumbers.join('、')}。` : ''}
          </Notice>
        </div>
      )}
      {visibleOrders.length === 0 && <Notice tone="info">没有找到要打印的订单。</Notice>}
      {showPickingList && pickingRows.length > 0 && (
        <div className={s.slip}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, alignItems: 'flex-start' }}>
            <div>
              <h2>汇总拣货单 / Batch Picking List</h2>
              <div style={{ fontSize: 12, color: '#555', marginTop: 4 }}>共 {visibleOrders.length} 笔订单 · {pickingRows.length} 种规格（此页仅供仓库配货，勿放入顾客包裹）</div>
            </div>
            <div style={{ textAlign: 'right', fontSize: 12, color: '#555' }}>
              {visibleOrders.map(o => o.order_number).join(', ')}
            </div>
          </div>
          <table>
            <thead><tr><th>商品</th><th>规格</th><th style={{ textAlign: 'right' }}>涉及订单</th><th style={{ textAlign: 'right' }}>总计数量</th><th style={{ width: 40 }}>✓</th></tr></thead>
            <tbody>
              {pickingRows.map((row, idx) => (
                <tr key={idx}>
                  <td>{row.product_name}</td>
                  <td>{row.sku_description || '—'}</td>
                  <td style={{ textAlign: 'right' }}>{row.orders}</td>
                  <td style={{ textAlign: 'right', fontWeight: 600 }}>
                    {row.metre
                      ? (row.cuts.length > 1
                        ? `${row.cuts.map(c => `${c} m`).join(' + ')}（共 ${fmtQty(row.qty)} m，分剪 ${row.cuts.length} 段）`
                        : `${fmtQty(row.qty)} m`)
                      : fmtQty(row.qty)}
                  </td>
                  <td>☐</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {visibleOrders.map(o => {
        const foreign = hasForeignSettlement(o)
        const settledCurr = orderCurrency(o)
        const hasDiscount = foreign
          ? parseFloat(o.settlement_discount || 0) > 0
          : parseFloat(o.discount_gbp || 0) > 0
        const freeShip = foreign
          ? parseFloat(o.settlement_shipping || 0) === 0
          : parseFloat(o.shipping_gbp || 0) === 0
        return (
        <div key={o.order_number} className={s.slip}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, alignItems: 'flex-start' }}>
            <div>
              <h2>{cfg.brand}</h2>
              <div style={{ fontSize: 12, color: '#555', marginTop: 4 }}>{cfg.siteUrl.replace(/^https?:\/\//, '')} · {cfg.ownerEmail}</div>
            </div>
            <div style={{ textAlign: 'right', fontSize: 13 }}>
              <div style={{ fontWeight: 600 }}>装箱单 / Packing Slip</div>
              <div className={s.mono}>{o.order_number}</div>
              <div>{date(o.created_at)}{showAmounts ? ` · ${settledCurr}` : ''}</div>
            </div>
          </div>

          <div style={{ marginTop: 24, fontSize: 14, lineHeight: 1.6 }}>
            <div style={{ fontSize: 12, color: '#555', marginBottom: 4 }}>Ship to</div>
            <div style={{ fontWeight: 600 }}>{o.shipping_name}</div>
            <div>{o.shipping_line1}</div>
            {o.shipping_line2 && <div>{o.shipping_line2}</div>}
            <div>{[o.shipping_city, o.shipping_state, o.shipping_postcode].filter(Boolean).join(' ')}</div>
            <div>{o.shipping_country}</div>
            {o.phone && <div>{o.phone}</div>}
          </div>

          <table>
            <thead><tr><th>Item</th><th>Option</th><th style={{ textAlign: 'right' }}>Qty</th><th style={{ width: 40 }}>✓</th></tr></thead>
            <tbody>
              {(o.items || []).map(it => (
                <tr key={it.id}>
                  <td>{storefrontCopy(it.product_name)}</td>
                  <td>{storefrontCopy(it.sku_description)}</td>
                  <td style={{ textAlign: 'right' }}>{isMetreItem(it) ? `${fmtQty(it.quantity)} m` : fmtQty(it.quantity)}</td>
                  <td>☐</td>
                </tr>
              ))}
              {(!o.items || o.items.length === 0) && <tr><td colSpan={4} style={{ color: '#b42318' }}>没有商品明细，请先核对</td></tr>}
            </tbody>
          </table>

          {showAmounts && (
            <div style={{ marginTop: 18, marginLeft: 'auto', maxWidth: 260, fontSize: 13, lineHeight: 1.8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', color: '#555' }}>
                <span>Subtotal</span>
                <span className={s.num}>{orderSettledMoney(o, 'subtotal')}</span>
              </div>
              {hasDiscount && (
                <div style={{ display: 'flex', justifyContent: 'space-between', color: '#555' }}>
                  <span>Discount</span>
                  <span className={s.num}>−{orderSettledMoney(o, 'discount')}</span>
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'space-between', color: '#555' }}>
                <span>Shipping</span>
                <span className={s.num}>{freeShip ? 'Free' : orderSettledMoney(o, 'shipping')}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 600, borderTop: '1px solid #ddd', marginTop: 4, paddingTop: 4 }}>
                <span>Total Paid ({settledCurr})</span>
                <span className={s.num}>{orderSettledMoney(o, 'total')}</span>
              </div>
            </div>
          )}

          {/* 不打印内部备注：装箱单是放进包裹给顾客看的 */}
          <div style={{ marginTop: 32, fontSize: 13, color: '#555' }}>Thank you for your order — {cfg.brand}</div>
        </div>
        )
      })}
    </div>
  )
}
