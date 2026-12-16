const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
const tick = () => new Promise(resolve => setImmediate(resolve))

function createHooks() {
  const states = [], refs = [], effects = []
  let stateIndex = 0, refIndex = 0
  return {
    states, refs, effects,
    useRef(value) {
      const index = refIndex++
      if (!(index in refs)) refs[index] = { current: value }
      return refs[index]
    },
    useState(value) {
      const index = stateIndex++
      if (!(index in states)) states[index] = value
      return [states[index], next => { states[index] = typeof next === 'function' ? next(states[index]) : next }]
    },
  }
}

function createCountsModule({ api, document, intervals, errors = [] }) {
  const source = read('admin/shell/AdminCounts.jsx')
  const start = source.indexOf('const AdminCountsCtx = createContext')
  const end = source.indexOf('  return <AdminCountsCtx.Provider')
  const body = source.slice(start, end).replace(/^export /gm, '') + '  return { refresh }\n}\n'
  let current = null
  const bindings = {
    createContext: () => ({}),
    useCallback: fn => fn,
    useContext: () => ({}),
    useEffect: (callback, deps) => current.effects.push({ callback, deps }),
    useRef: value => current.useRef(value),
    useState: value => current.useState(value),
    api,
    document,
    setInterval: (fn, ms) => { const entry = { fn, ms, cleared: false }; intervals.push(entry); return entry },
    clearInterval: entry => { entry.cleared = true },
    AbortController,
    Date,
    console: { error: (...args) => errors.push(args) },
  }
  const { AdminCountsProvider } = new Function(...Object.keys(bindings), body + ';return { AdminCountsProvider }')(...Object.values(bindings))
  return {
    mount() {
      const hooks = createHooks()
      current = hooks
      const result = AdminCountsProvider({ children: null })
      const effect = hooks.effects[0]
      current = null
      return { ...hooks, result, effect, cleanup: effect.callback() }
    },
  }
}

function createApi() {
  const requests = []
  const api = (url, options = {}) => new Promise((resolve, reject) => {
    requests.push({ url, signal: options.signal, resolve, reject })
  })
  return { requests, api }
}

function createDocument() {
  const listeners = []
  return {
    hidden: false,
    listeners,
    addEventListener(type, fn) { listeners.push({ type, fn }) },
    removeEventListener(type, fn) {
      const index = listeners.findIndex(item => item.type === type && item.fn === fn)
      if (index !== -1) listeners.splice(index, 1)
    },
    fireVisibility() { for (const item of listeners.filter(item => item.type === 'visibilitychange')) item.fn() },
  }
}

test('admin counts refreshes on visibility and every 60s without aborting on route cleanup', async () => {
  const { requests, api } = createApi()
  const intervals = []
  const document = createDocument()
  const errors = []
  const mod = createCountsModule({ api, document, intervals, errors })
  const provider = mod.mount()

  assert.equal(requests.length, 1)
  assert.equal(requests[0].url, '/api/admin/orders?countsOnly=1')
  assert.equal(intervals.length, 1)
  assert.equal(intervals[0].ms, 60_000)
  assert.equal(document.listeners.filter(item => item.type === 'visibilitychange').length, 1)
  assert.equal(provider.states[0], null)

  requests[0].resolve({ counts: { to_ship: 2 } })
  await tick()
  assert.deepEqual(provider.states[0], { to_ship: 2 })
  assert.equal(provider.refs[0].current, null)

  intervals[0].fn()
  assert.equal(requests.length, 2)
  assert.equal(requests[1].url, '/api/admin/orders?countsOnly=1')

  document.hidden = true
  intervals[0].fn()
  document.fireVisibility()
  assert.equal(requests.length, 2)

  document.hidden = false
  document.fireVisibility()
  assert.equal(requests.length, 3)
  assert.equal(requests[1].signal.aborted, true)

  provider.cleanup()
  assert.equal(document.listeners.length, 0)
  assert.equal(intervals[0].cleared, true)
  assert.equal(requests[2].signal.aborted, true)
  assert.equal(errors.length, 0)
})

test('force refresh bypasses the 30s cache and a failed refresh stops serving stale counts', async () => {
  const { requests, api } = createApi()
  const intervals = []
  const document = createDocument()
  const errors = []
  const mod = createCountsModule({ api, document, intervals, errors })

  const first = mod.mount()
  requests[0].resolve({ counts: { to_ship: 1 } })
  await tick()
  first.result.refresh()
  assert.equal(requests.length, 2)
  requests[1].reject(new Error('offline'))
  await tick()
  assert.deepEqual(first.states[0], { to_ship: 1 })
  assert.equal(errors.length, 1)
  first.cleanup()

  const second = mod.mount()
  assert.equal(requests.length, 3)
  requests[2].resolve({ counts: { to_ship: 5 } })
  await tick()
  assert.deepEqual(second.states[0], { to_ship: 5 })
  second.cleanup()

  const third = mod.mount()
  assert.equal(requests.length, 3)
  assert.deepEqual(third.states[0], { to_ship: 5 })
  third.cleanup()
})

test('Tools closes its modal when the route changes', () => {
  const tools = read('admin/shell/Tools.jsx')
  assert.match(tools, /import \{ usePathname \} from 'next\/navigation'/)
  assert.match(tools, /const pathname = usePathname\(\)/)
  assert.match(tools, /useEffect\(\(\) => \{ open\(''\) \}, \[pathname\]\)/)
  assert.match(tools, /onClickCapture=\{e => \{ if \(e\.target\.closest\('a'\) && !e\.defaultPrevented\) open\(''\) \}\}/)
})

test('product editor page keeps the editor on refresh failure and offers retry', () => {
  const page = read('admin/pages/products/ProductEditorPage.jsx')
  assert.match(page, /if \(!data\) \{/)
  assert.match(page, /刷新商品数据失败：\{error\}/)
  assert.match(page, /const retry = async \(\) => \{ if \(await load\(\)\) setVersion\(v => v \+ 1\) \}/)
  assert.match(page, /const refreshAfterSave = useCallback\(async \(\) => \{/)
  assert.match(page, /onSaved=\{refreshAfterSave\}/)
  assert.match(page, /if \(await load\(\)\) setVersion\(v => v \+ 1\)/)
  assert.match(page, /<Button size="sm" style=\{\{ marginLeft: 8 \}\} onClick=\{\(\) => \{ setError\(''\); load\(\) \}\}>重试<\/Button>/)
  assert.match(page, /<Button size="sm" style=\{\{ marginLeft: 8 \}\} onClick=\{retry\}>重试<\/Button>/)
})

test('product images card offers move buttons for touch and keyboard sorting', () => {
  const card = read('admin/pages/products/ProductImagesCard.jsx')
  assert.match(card, /拖动或使用箭头排序商品图/)
  assert.match(card, /aria-label=\{'前移商品图 ' \+ \(i\+1\)\}/)
  assert.match(card, /aria-label=\{'后移商品图 ' \+ \(i\+1\)\}/)
  assert.match(card, /disabled=\{index===0\} onClick=\{\(\)=>reorder\(index,index-1\)\}/)
  assert.match(card, /disabled=\{index===images\.length-1\} onClick=\{\(\)=>reorder\(index,index\+1\)\}/)
})

test('specification rows have labels in Chinese and hidden-name accessible labels', () => {
  const card = read('admin/pages/products/ProductSpecificationsCard.jsx')
  assert.match(card, /aria-label=\{`参数名称 \$\{i \+ 1\}`\}/)
  assert.match(card, /aria-label=\{`参数内容 \$\{i \+ 1\}`\}/)
  assert.match(card, /aria-label=\{`删除参数 \$\{i \+ 1\}`\}/)
  assert.match(card, /aria-label="面料类型"/)
  assert.doesNotMatch(card, /aria-label="Fabric type"/)
})

test('profit quantity rules allow 0.1 metre estimates when only a mixed or fabric list is shown', () => {
  const profit = read('admin/pages/products/ProductProfit.jsx')
  const helperSource = profit
    .slice(profit.indexOf('export function profitQuantityRule'), profit.indexOf('export default function ProductProfit'))
    .replace(/^export /gm, '')
  const { profitQuantityRule, profitQuantityValid } = new Function(helperSource + ';return { profitQuantityRule, profitQuantityValid }')()
  const fabricRow = { products: { collection: 'silk-fabric' } }
  const ribbonRow = { products: { collection: 'ribbons' } }

  assert.deepEqual(profitQuantityRule('silk-fabric', [fabricRow]), { fabric: true, allowsFraction: true, mixedQty: false })
  assert.deepEqual(profitQuantityRule('', [fabricRow, ribbonRow]), { fabric: false, allowsFraction: true, mixedQty: true })
  assert.deepEqual(profitQuantityRule('', [fabricRow]), { fabric: false, allowsFraction: true, mixedQty: false })
  assert.deepEqual(profitQuantityRule('', [ribbonRow]), { fabric: false, allowsFraction: false, mixedQty: false })
  assert.deepEqual(profitQuantityRule('ribbons', [ribbonRow]), { fabric: false, allowsFraction: false, mixedQty: false })

  for (const value of ['1', '1.5', '0.1', '999']) assert.equal(profitQuantityValid(true, value), true, value)
  for (const value of ['0', '1.55', '1000', '-1', '', '1e2']) assert.equal(profitQuantityValid(true, value), false, value)
  for (const value of ['1', '999']) assert.equal(profitQuantityValid(false, value), true, value)
  for (const value of ['0', '1.5', '1000', '-1', '']) assert.equal(profitQuantityValid(false, value), false, value)

  assert.match(profit, /useDeferredValue\(search\)/)
  assert.match(profit, /useDeferredValue\(quantity\)/)
  assert.match(profit, /useDeferredValue\(model\)/)
  assert.match(profit, /const savedModelJson = useMemo\(\(\) => data\?\.model \? JSON\.stringify\(data\.model\) : '', \[data\]\)/)
  assert.match(profit, /const modelJson = useMemo\(\(\) => model \? JSON\.stringify\(model\) : '', \[model\]\)/)
  assert.match(profit, /const effectiveModel = deferredModel \?\? model/)
  assert.match(profit, /const computed = useMemo\(\(\) => \{/)
  assert.equal((profit.match(/JSON\.stringify\(/g) || []).length, 2)
  assert.match(profit, /<Tabs idPrefix="profit-filter"/)
  assert.match(profit, /<TabPanel idPrefix="profit-filter" tabKey=\{selection\?\.key \|\| 'all'\}>/)
})
