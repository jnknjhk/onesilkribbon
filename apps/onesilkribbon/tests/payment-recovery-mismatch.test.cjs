const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
function load(file, bindings, exported) {
  const source = read(file)
    .replace(/^import .*$/gm, '')
    .replace(/^export (?=const |function |async function)/gm, '')
  return new Function(...Object.keys(bindings), source + `;return ${exported}`)(...Object.values(bindings))
}

function recoveryMock({ mismatch = [], rpcError = null } = {}) {
  const calls = []
  const empty = () => {
    const query = {
      select: () => query, eq: () => query, is: () => query, or: () => query,
      order: () => query, limit: () => query,
      then: (resolve, reject) => Promise.resolve({ data: [], error: null }).then(resolve, reject),
    }
    return query
  }
  return {
    calls,
    from(table) { calls.push(table); return empty() },
    async rpc(name) {
      calls.push(name)
      if (name === 'refund_state_mismatches') {
        return rpcError ? { data: null, error: rpcError } : { data: mismatch, error: null }
      }
      return { data: null, error: null }
    },
  }
}

function route(mock) {
  return load('app/api/admin/payment-recovery/route.js', {
    verifyAdmin: async () => ({ email: 'owner@example.test' }),
    supabaseAdmin: mock,
    fetchAll: async query => {
      const result = await query()
      return { data: result?.data || [], error: result?.error || null }
    },
    isMissingRelation: error => ['PGRST205', '42P01'].includes(error?.code),
    isMissingRpc: error => ['PGRST202', '42883'].includes(error?.code),
    errorResponse: (err, options) => Response.json({ error: err.message }, { status: options?.status || 500 }),
    disputeAlertState: () => 'pending',
    completeOrder: async () => {}, deliverNotifications: async () => {}, recoverPayPal: async () => {},
    reconcileStripeReservation: async () => {}, retryDisputeAlert: async () => {},
  }, '({ GET })')
}

test('payment recovery exposes refund state mismatches without changing orders', async () => {
  const mismatch = [{
    order_number: 'OSR-MISMATCH', payment_method: 'paypal', total_gbp: 20,
    effective_refund_pence: 1000, refund_reason: '支付平台退款（外部）',
    created_at: '2026-12-01T00:00:00Z',
  }]
  const mock = recoveryMock({ mismatch })
  const response = await route(mock).GET()
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.deepEqual(body.refundStateMismatches, mismatch)
  assert.ok(mock.calls.includes('refund_state_mismatches'))
})

test('payment recovery tolerates the reconciliation function before its migration', async () => {
  const mock = recoveryMock({ rpcError: { code: 'PGRST202', message: 'function not found' } })
  const response = await route(mock).GET()
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.deepEqual(body.refundStateMismatches, [])
})
