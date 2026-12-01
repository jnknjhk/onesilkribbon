const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')

function hookHarness() {
  const states = []
  const effects = []
  let stateIndex = 0
  const useState = initial => {
    const index = stateIndex++
    if (!(index in states)) states[index] = initial
    return [states[index], value => {
      states[index] = typeof value === 'function' ? value(states[index]) : value
    }]
  }
  const useEffect = callback => { effects.push(callback) }
  return { states, effects, useState, useEffect, begin() { stateIndex = 0; effects.length = 0 } }
}

function loadHook(api) {
  const source = read('admin/lib/use-customer-detail.js')
    .replace(/^import .*$/gm, '')
    .replace(/'use client'/, '')
    .replace(/^export function/gm, 'function')
  const h = hookHarness()
  const useCustomerDetail = new Function('useState', 'useEffect', 'api', source + ';return useCustomerDetail')(h.useState, h.useEffect, api)
  return { h, useCustomerDetail }
}

const flush = () => new Promise(resolve => setImmediate(resolve))

test('a late response for the previous customer can never populate the next customer', async () => {
  const pending = new Map()
  const signals = []
  const api = (url, options) => {
    signals.push(options.signal)
    return new Promise((resolve, reject) => pending.set(url, { resolve, reject }))
  }
  const { h, useCustomerDetail } = loadHook(api)
  h.begin()
  useCustomerDetail('a@example.test')
  const cleanupA = h.effects[0]()
  assert.equal(signals[0].aborted, false)

  h.begin()
  useCustomerDetail('b@example.test')
  cleanupA()
  assert.equal(signals[0].aborted, true, 'switching customers aborts the old request')
  h.effects[0]()
  pending.get('/api/admin/customers?email=a%40example.test').resolve({ customer: { email: 'a@example.test' } })
  await flush()
  assert.equal(h.states[0], null, 'the stale response is ignored')

  pending.get('/api/admin/customers?email=b%40example.test').resolve({ customer: { email: 'b@example.test' } })
  await flush()
  assert.deepEqual(h.states[0], { customer: { email: 'b@example.test' } })
})

test('an aborted request never surfaces as an error', async () => {
  const pending = []
  const api = (url, options) => new Promise((resolve, reject) => pending.push({ url, resolve, reject, signal: options.signal }))
  const { h, useCustomerDetail } = loadHook(api)
  h.begin()
  useCustomerDetail('a@example.test')
  const cleanup = h.effects[0]()
  cleanup()
  const abort = new Error('aborted')
  abort.name = 'AbortError'
  pending[0].reject(abort)
  await flush()
  assert.equal(h.states[1], '')
})

test('returning to a previous customer starts from an empty detail state', async () => {
  const pending = []
  const api = (url, options) => new Promise((resolve, reject) => pending.push({ url, resolve, reject, signal: options.signal }))
  const { h, useCustomerDetail } = loadHook(api)
  h.begin(); useCustomerDetail('a@example.test'); const cleanupA = h.effects[0]()
  pending[0].resolve({ customer: { email: 'a@example.test' } })
  await flush()
  assert.deepEqual(h.states[0], { customer: { email: 'a@example.test' } })

  h.begin(); useCustomerDetail('b@example.test'); cleanupA(); const cleanupB = h.effects[0]()
  pending[1].resolve({ customer: { email: 'b@example.test' } })
  await flush()
  assert.deepEqual(h.states[0], { customer: { email: 'b@example.test' } })

  h.begin(); useCustomerDetail('a@example.test'); cleanupB(); h.effects[0]()
  assert.equal(h.states[0], null, 'the previous customer is not reused while loading')
  pending[2].resolve({ customer: { email: 'a@example.test' } })
  await flush()
  assert.deepEqual(h.states[0], { customer: { email: 'a@example.test' } })
})

test('customer detail, contact and deletion actions are keyed to the loaded customer', () => {
  const page = read('admin/pages/customers/CustomersPage.jsx')
  assert.match(page, /<CustomerDetail key=\{email\}/)
  assert.match(page, /useCustomerDetail\(email\)/)
  assert.match(page, /onClick=\{\(\) => setEraseOpen\(true\)\}/)
  assert.match(page, /<EraseDialog email=\{c\.email\}/)
  assert.match(page, /const mailHref = `\/admin\/marketing\?tab=email&to=\$\{encodeURIComponent\(c\.email\)\}/)
  assert.doesNotMatch(page, /setData\(null\); setError\(''\)/)
})
