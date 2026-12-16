const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { create } = require('zustand')
const { persist } = require('zustand/middleware')

const root = path.resolve(__dirname, '..')
const readSource = file => fs.readFileSync(path.join(root, 'lib', file), 'utf8')
  .replace(/^import .*$/gm, '').replace(/^export /gm, '')
const source = ['fabric.js', 'pricing.js', 'cart.js'].map(readSource).join('\n')
const makeCart = () => new Function('create', 'persist', source + ';return useCart')(create, persist)
const item = { skuId: 'test-sku', productId: 'test-product', name: 'Test silk', qty: 2, price: 9 }

function withLocalStorage(descriptor, run) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, ...descriptor })
  return Promise.resolve().then(run).finally(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else delete globalThis.localStorage
  })
}

function runCheckoutHydrationEffect(useCartValue) {
  const page = fs.readFileSync(path.join(root, 'app/checkout/page.jsx'), 'utf8').replace(/\r\n/g, '\n')
  const match = page.match(/useEffect\(\(\) => \{\n    const persist = useCart\.persist[\s\S]*?\n  \}, \[\]\)/)
  assert.ok(match, 'checkout hydration effect is missing')
  const setCalls = []
  const timers = new Map()
  let nextTimer = 1
  let cleanup
  const useEffect = callback => { cleanup = callback() }
  const setTimeoutFake = (callback, delay) => {
    const id = nextTimer++
    timers.set(id, { callback, delay })
    return id
  }
  const clearTimeoutFake = id => { timers.delete(id) }
  new Function('useEffect', 'useCart', 'setHydrated', 'setTimeout', 'clearTimeout', match[0])(
    useEffect, useCartValue, value => setCalls.push(value), setTimeoutFake, clearTimeoutFake
  )
  return { setCalls, timers, cleanup: () => cleanup?.() }
}

test('corrupt saved cart JSON still completes hydration as an empty basket', () => withLocalStorage({
  value: {
    getItem: key => key === 'osr-cart' ? '{not-valid-json' : null,
    setItem: () => {},
    removeItem: () => {},
  },
}, async () => {
  const cart = makeCart()
  let finished = 0
  cart.persist.onFinishHydration(() => { finished++ })
  await cart.persist.rehydrate()
  assert.equal(cart.persist.hasHydrated(), true)
  assert.equal(finished, 1)
  assert.deepEqual(cart.getState().items, [])
  assert.equal(cart.getState().addItem({ ...item, qty: 1 }), true)
  assert.equal(cart.getState().items.length, 1)
}))

test('blocked localStorage getter or throwing storage still finishes hydration', async () => {
  await withLocalStorage({
    get() { throw new Error('SecurityError: storage blocked') },
  }, async () => {
    const cart = makeCart()
    let finished = 0
    cart.persist.onFinishHydration(() => { finished++ })
    await cart.persist.rehydrate()
    assert.equal(cart.persist.hasHydrated(), true)
    assert.equal(finished, 1)
    assert.deepEqual(cart.getState().items, [])
    assert.doesNotThrow(() => cart.getState().addItem({ ...item, qty: 1 }))
  })
  await withLocalStorage({
    value: {
      getItem() { throw new Error('SecurityError') },
      setItem() { throw new Error('QuotaExceededError') },
      removeItem() { throw new Error('SecurityError') },
    },
  }, async () => {
    const cart = makeCart()
    let finished = 0
    cart.persist.onFinishHydration(() => { finished++ })
    await cart.persist.rehydrate()
    assert.equal(cart.persist.hasHydrated(), true)
    assert.equal(finished, 1)
    assert.deepEqual(cart.getState().items, [])
    assert.doesNotThrow(() => cart.getState().addItem({ ...item, qty: 1 }))
  })
})

test('older cart schema version still restores items instead of stalling hydration', () => withLocalStorage({
  value: (() => {
    const values = new Map([['osr-cart', JSON.stringify({ state: { items: [item] }, version: 0 })]])
    return {
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
      removeItem: key => values.delete(key),
    }
  })(),
}, async () => {
  const cart = makeCart()
  let finished = 0
  cart.persist.onFinishHydration(() => { finished++ })
  await cart.persist.rehydrate()
  assert.equal(cart.persist.hasHydrated(), true)
  assert.equal(finished, 1)
  assert.deepEqual(cart.getState().items, [item])
}))

test('checkout hydration effect falls back if no hydration event ever fires', () => {
  let unsubscribed = false
  let listener = null
  const { setCalls, timers, cleanup } = runCheckoutHydrationEffect({
    persist: {
      hasHydrated: () => false,
      onFinishHydration: callback => {
        listener = callback
        return () => { unsubscribed = true }
      },
    },
  })
  assert.deepEqual(setCalls, [])
  assert.equal(timers.size, 1)
  // Firing the fallback unblocks the checkout even though hydration never finished.
  const fallbackTimer = timers.values().next().value
  assert.equal(fallbackTimer.delay, 1500)
  fallbackTimer.callback()
  assert.deepEqual(setCalls, [true])
  assert.equal(typeof listener, 'function')
  cleanup()
  assert.equal(unsubscribed, true)
  assert.equal(timers.size, 0)
})

test('checkout hydration effect completes immediately when persist is unavailable or already hydrated', () => {
  const unavailable = runCheckoutHydrationEffect({ persist: undefined })
  assert.deepEqual(unavailable.setCalls, [true])
  assert.equal(unavailable.timers.size, 0)
  const hydrated = runCheckoutHydrationEffect({ persist: { hasHydrated: () => true } })
  assert.deepEqual(hydrated.setCalls, [true])
  assert.equal(hydrated.timers.size, 0)
})
