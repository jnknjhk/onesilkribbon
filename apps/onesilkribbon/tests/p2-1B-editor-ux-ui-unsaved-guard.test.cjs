const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8').replace(/\r\n/g, '\n')
const uiSource = read('admin/ui/index.jsx')
const guardSource = uiSource.slice(uiSource.indexOf('const UNSAVED_MESSAGE')).replace(/^export /gm, '')

function makeTarget() {
  const listeners = []
  return {
    listeners,
    addEventListener(type, fn, capture) { listeners.push({ type, fn, capture: !!capture }) },
    removeEventListener(type, fn, capture) {
      const index = listeners.findIndex(item => item.type === type && item.fn === fn && item.capture === !!capture)
      if (index !== -1) listeners.splice(index, 1)
    },
  }
}

function createEnv({ href = 'https://admin.example/admin/products', state = { __NA: true, tree: 'products' } } = {}) {
  let locUrl = new URL(href)
  const location = {}
  function syncLocation() {
    Object.assign(location, {
      href: locUrl.href, origin: locUrl.origin, pathname: locUrl.pathname, search: locUrl.search, hash: locUrl.hash,
    })
  }
  syncLocation()
  function setLocation(next) {
    locUrl = new URL(next, locUrl.href)
    syncLocation()
  }
  const counts = { push: 0, replace: 0 }
  const history = {
    state,
    pushState(data, unused, url) {
      counts.push += 1
      history.state = data
      if (url) setLocation(url)
    },
    replaceState(data, unused, url) {
      counts.replace += 1
      history.state = data
      if (url) setLocation(url)
    },
  }
  const winTarget = makeTarget()
  const docTarget = makeTarget()
  const answers = []
  const confirmCalls = []
  const win = {
    ...winTarget,
    location,
    history,
    confirm(message) {
      confirmCalls.push(message)
      return answers.length ? answers.shift() : true
    },
  }
  const doc = { ...docTarget }
  const hooks = { currentId: null, pendingEffect: null }
  const bindings = {
    useId: () => hooks.currentId,
    useEffect: fn => { hooks.pendingEffect = fn },
  }
  const api = new Function(
    'window', 'document', 'useId', 'useEffect',
    guardSource + '\n;return { shouldConfirmLinkClick, confirmLeaveUnsaved, hasUnsavedChanges, useUnsavedWarning }'
  )(win, doc, bindings.useId, bindings.useEffect)
  return {
    win, doc, history, counts, answers, confirmCalls, api, location,
    setLocation,
    renderHook(id, dirty) {
      hooks.currentId = id
      hooks.pendingEffect = null
      api.useUnsavedWarning(dirty)
      return hooks.pendingEffect ? hooks.pendingEffect() : undefined
    },
  }
}

function anchor(href, { target = '', download = false, absolute = false } = {}) {
  return {
    target,
    href: absolute ? href : undefined,
    getAttribute(name) { return name === 'href' ? href : null },
    hasAttribute(name) { return name === 'download' ? download : false },
  }
}

function clickEvent(a, overrides = {}) {
  const event = {
    target: { closest: selector => selector === 'a[href]' ? a : null },
    button: 0, metaKey: false, ctrlKey: false, shiftKey: false,
    preventDefault() { event.defaultPrevented = true },
    stopPropagation() { event.propagationStopped = true },
    ...overrides,
  }
  return event
}

function fireClick(env, event) {
  for (const listener of env.doc.listeners.filter(item => item.type === 'click')) listener.fn(event)
  return event
}

function popTo(env, href, state) {
  env.setLocation(href)
  env.win.history.state = state
  const event = { state, stopped: false, stopImmediatePropagation() { event.stopped = true } }
  const subscribers = env.win.listeners.filter(item => item.type === 'popstate')
  for (const listener of subscribers.filter(item => item.capture)) if (!event.stopped) listener.fn(event)
  for (const listener of subscribers.filter(item => !item.capture)) if (!event.stopped) listener.fn(event)
  return event
}

test('in-app link filtering ignores mailto:, same-page and external links', () => {
  const env = createEnv()
  const loc = new URL('https://admin.example/admin/products?status=low')
  const event = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false }
  const check = (href, options) => env.api.shouldConfirmLinkClick(anchor(href, options), event, loc)

  assert.equal(check('/admin/orders'), true)
  assert.equal(check('https://admin.example/admin/products?status=low'), false)
  assert.equal(check('https://admin.example/admin/products?status=low#top'), false)
  assert.equal(check('https://admin.example/admin/products'), true)
  assert.equal(check('mailto:customer@example.com'), false)
  assert.equal(check('tel:+441234567890'), false)
  assert.equal(check('javascript:void(0)'), false)
  assert.equal(check('https://evil.example/admin/orders'), false)
  assert.equal(check('/admin/orders', { target: '_blank' }), false)
  assert.equal(check('/admin/orders', { download: true }), false)
  assert.equal(check('#admin-main'), false)
  assert.equal(check('/admin/orders', { absolute: true }), true)
  assert.equal(env.api.shouldConfirmLinkClick(anchor('/admin/orders'), { ...event, metaKey: true }, loc), false)
  assert.equal(env.api.shouldConfirmLinkClick(anchor('/admin/orders'), { ...event, button: 1 }, loc), false)
})

test('multiple dirty forms share one listener set and ask for confirmation once', () => {
  const env = createEnv()
  const baseLink = anchor('/admin/orders')
  assert.equal(env.api.hasUnsavedChanges(), false)
  assert.equal(env.api.confirmLeaveUnsaved(), true)
  assert.equal(env.confirmCalls.length, 0)

  const cleanupA = env.renderHook('form-a', true)
  const cleanupB = env.renderHook('form-b', true)
  assert.equal(env.api.hasUnsavedChanges(), true)
  assert.equal(env.doc.listeners.filter(item => item.type === 'click').length, 1)
  assert.equal(env.win.listeners.filter(item => item.type === 'beforeunload').length, 1)
  assert.equal(env.win.listeners.filter(item => item.type === 'popstate').length, 1)

  env.answers.push(false)
  const cancelled = fireClick(env, clickEvent(baseLink))
  assert.equal(env.confirmCalls.length, 1)
  assert.equal(cancelled.defaultPrevented, true)
  assert.equal(cancelled.propagationStopped, true)

  const allowed = fireClick(env, clickEvent(baseLink))
  assert.equal(env.confirmCalls.length, 2)
  assert.equal(allowed.defaultPrevented, undefined)

  const unload = env.win.listeners.find(item => item.type === 'beforeunload').fn
  const unloadEvent = { returnValue: '', preventDefault() { unloadEvent.prevented = true } }
  unload(unloadEvent)
  assert.equal(unloadEvent.prevented, true)

  cleanupB()
  assert.equal(env.doc.listeners.filter(item => item.type === 'click').length, 1)
  assert.equal(env.api.hasUnsavedChanges(), true)
  cleanupA()
  assert.equal(env.doc.listeners.filter(item => item.type === 'click').length, 0)
  assert.equal(env.win.listeners.filter(item => item.type === 'beforeunload').length, 0)
  assert.equal(env.api.hasUnsavedChanges(), false)
  assert.equal(env.api.confirmLeaveUnsaved(), true)
})

test('browser back asks once, restores the editor URL when cancelled and does not reach the router', () => {
  const env = createEnv()
  const routerEvents = []
  env.win.addEventListener('popstate', event => routerEvents.push(event))
  const cleanup = env.renderHook('editor', true)
  const initialState = env.history.state
  env.answers.push(false)

  const event = popTo(env, 'https://admin.example/admin/orders', { __NA: true, tree: 'orders' })
  assert.equal(env.confirmCalls.length, 1)
  assert.match(env.confirmCalls[0], /有修改还没保存/)
  assert.equal(event.stopped, true)
  assert.equal(routerEvents.length, 0)
  assert.equal(env.location.href, 'https://admin.example/admin/products')
  assert.equal(env.history.state, initialState)
  assert.equal(env.counts.push, 1)
  cleanup()
})

test('confirming browser back lets the router navigate and keeps tracking later history', () => {
  const env = createEnv()
  const routerEvents = []
  env.win.addEventListener('popstate', event => routerEvents.push(event))
  const cleanup = env.renderHook('editor', true)
  env.answers.push(true, false)

  const first = popTo(env, 'https://admin.example/admin/orders', { __NA: true, tree: 'orders' })
  assert.equal(first.stopped, false)
  assert.equal(routerEvents.length, 1)
  assert.equal(env.location.href, 'https://admin.example/admin/orders')
  assert.equal(env.counts.push, 0)

  const ordersState = env.history.state
  popTo(env, 'https://admin.example/admin', { __NA: true, tree: 'home' })
  assert.equal(routerEvents.length, 1)
  assert.equal(env.location.href, 'https://admin.example/admin/orders')
  assert.equal(env.history.state, ordersState)
  assert.equal(env.counts.push, 1)
  cleanup()
})

test('same-page query changes while dirty are restored on cancelled back, hash changes never ask', () => {
  const env = createEnv({ href: 'https://admin.example/admin/products?status=low' })
  const cleanup = env.renderHook('editor', true)
  env.answers.push(false)

  // 页面内切换筛选只改地址不卸载页面：守卫应跟踪最新地址
  env.win.history.pushState({ __NA: true, tree: 'filtered' }, '', '/admin/products?status=all')
  const filteredState = env.history.state
  popTo(env, 'https://admin.example/admin/products?status=low', { __NA: true, tree: 'low' })
  assert.equal(env.confirmCalls.length, 1)
  assert.equal(env.location.href, 'https://admin.example/admin/products?status=all')
  assert.equal(env.history.state, filteredState)

  // 仅 hash 变化（跳到主要内容）不算离开页面
  env.answers.push(false)
  const routerEvents = []
  env.win.addEventListener('popstate', event => routerEvents.push(event))
  const hashEvent = popTo(env, 'https://admin.example/admin/products?status=all#admin-main', filteredState)
  assert.equal(env.confirmCalls.length, 1)
  assert.equal(hashEvent.stopped, false)
  assert.equal(routerEvents.length, 1)
  cleanup()
})
