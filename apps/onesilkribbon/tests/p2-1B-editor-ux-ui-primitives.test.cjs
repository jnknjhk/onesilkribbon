const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
const ui = read('admin/ui/index.jsx')
const css = read('admin/ui/admin.module.css')

function contrast(hexA, hexB) {
  const luminance = hex => {
    const channels = hex.replace('#', '').match(/.{2}/g).map(part => {
      const value = parseInt(part, 16) / 255
      return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]
  }
  const a = luminance(hexA)
  const b = luminance(hexB)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

test('SaveBar announces errors and dirty state through live regions', () => {
  assert.match(ui, /<span className=\{s\.saveBarMsg\} role=\{error \? 'alert' : 'status'\} aria-live=\{error \? 'assertive' : 'polite'\} aria-atomic="true">/)
  assert.match(ui, /<span className=\{s\.textDanger\} tabIndex=\{-1\}>\{error\}<\/span>/)
})

test('Modal and horizontal option navigation ignore IME composition events', () => {
  const focusBlock = ui.slice(ui.indexOf('function focusHorizontalOption'), ui.indexOf('// ── 页签'))
  assert.match(focusBlock, /if \(e\.isComposing \|\| e\.keyCode === 229\) return/)
  const modalStart = ui.indexOf('export function Modal')
  const onKeyBlock = ui.slice(ui.indexOf('const onKey = e => {', modalStart), ui.indexOf("document.addEventListener('keydown', onKey)", modalStart))
  assert.match(onKeyBlock, /if \(e\.isComposing \|\| e\.keyCode === 229\) return/)
  assert.ok(onKeyBlock.indexOf('isComposing') < onKeyBlock.indexOf("e.key === 'Escape'"))
})

test('Tabs link to panels with ids and TabPanel exposes the tabpanel role', () => {
  assert.ok(ui.includes('export function tabsPrefixFor(idPrefix, contextPrefix)'))
  assert.ok(ui.includes('export function tabsTabAria(prefix, tabKey, active)'))
  assert.ok(ui.includes('export function tabsPanelAria(prefix, tabKey)'))
  assert.ok(ui.includes('const prefix = tabsPrefixFor(idPrefix, contextPrefix)'))
  assert.ok(ui.includes('...tabsTabAria(prefix, t.key, active)'))
  assert.ok(ui.includes('export function TabPanel({ tabKey, idPrefix, children, ...rest })'))
  assert.ok(ui.includes('{...tabsPanelAria(prefix, tabKey)}'))
  assert.ok(ui.includes('tabIndex={0}'))
  assert.doesNotMatch(ui, /const autoId = useId\(\)\n  const prefix = idPrefix \|\| autoId/)
})

test('Field group labels name Segmented radio groups accessibly', () => {
  assert.ok(ui.includes("const FieldLabelCtx = createContext('')"))
  assert.ok(ui.includes('const labelId = useId()'))
  assert.ok(ui.includes('{label && <span id={labelId} className={s.fieldLabel}>'))
  assert.ok(ui.includes("<FieldLabelCtx.Provider value={group ? labelId : ''}>{children}</FieldLabelCtx.Provider>"))
  assert.ok(ui.includes('const fieldLabelId = useContext(FieldLabelCtx)'))
  assert.ok(ui.includes('aria-labelledby={!label ? (labelledBy || fieldLabelId || undefined) : undefined}'))
})

test('compact sidebar keeps the order badge visible and warning colours meet WCAG AA', () => {
  assert.ok(css.includes('.compact .navItem span:not(.navBadge)'))
  assert.doesNotMatch(css, /\.compact \.navItem span,/)
  assert.ok(css.includes('.compact .navBadge {display:inline-flex'))
  assert.ok(css.includes('--warning: #8A5A0F;  --warning-soft: #FCF1DD;'))
  assert.ok(contrast('#8A5A0F', '#FCF1DD') >= 4.5)
  assert.ok(contrast('#8A5A0F', '#ffffff') >= 4.5)
})
