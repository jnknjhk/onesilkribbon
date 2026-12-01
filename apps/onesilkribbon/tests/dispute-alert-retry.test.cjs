const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { PGlite } = require('@electric-sql/pglite')
const fs = require('node:fs')
const path = require('node:path')
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')

function loadDisputes(bindings) {
  const source = read('lib/payment-disputes.js')
    .replace(/^import .*$/gm, '')
    .replace(/^export \{.*\} from .*$/gm, '')
    .replace(/^export (?=const |function |async function)/gm, '')
  return new Function(...Object.keys(bindings), source + ';return { recordAndNotifyDispute, retryDisputeAlert, sendDisputeAlert, disputeAlertState }')(...Object.values(bindings))
}

function statefulDb({ claim = true, failUpdate = false, outboxV2 = true } = {}) {
  const state = { row: null, updates: [], upserts: [], claims: 0, claimSeq: 0 }
  const matches = (row, filters) => Object.entries(filters).every(([column, value]) => row?.[column] === value)
  const supabaseAdmin = {
    from(table) {
      const filters = {}
      let pendingPatch = null
      const q = {
        select: () => q,
        eq: (column, value) => { filters[column] = value; return q },
        maybeSingle: async () => ({ data: table === 'payment_disputes' ? state.row : null, error: null }),
        single: async () => ({ data: table === 'payment_disputes' ? state.row : null, error: null }),
        upsert: row => {
          state.upserts.push(row)
          // Like an upsert that only writes the provided columns: existing
          // alert outbox fields survive a dispute status update.
          state.row = { ...(state.row || {}), ...row, id: 'd1' }
          return q
        },
        update: patch => { pendingPatch = patch; return q },
        then: (resolve, reject) => {
          if (pendingPatch) {
            state.updates.push({ patch: pendingPatch, filters: { ...filters } })
            if (!failUpdate && state.row && matches(state.row, filters)) {
              Object.assign(state.row, pendingPatch)
            }
          }
          return Promise.resolve({ data: null, error: failUpdate ? Error('db down') : null }).then(resolve, reject)
        },
      }
      return q
    },
    rpc: async (name, args) => {
      if (name === 'claim_dispute_alert_v2' && outboxV2) {
        state.claims++
        state.lastClaim = args
        if (!claim || state.row?.status !== args.p_status) {
          return { data: { claimed: false, claim_id: null }, error: null }
        }
        const claimId = `claim-${++state.claimSeq}`
        Object.assign(state.row, {
          alert_status: 'sending', alert_for_status: args.p_status,
          alert_attempted_at: new Date().toISOString(), alert_claim_id: claimId, alert_error: null,
        })
        return { data: { claimed: true, claim_id: claimId }, error: null }
      }
      if (name !== 'claim_dispute_alert') return { data: null, error: null }
      state.claims++
      state.lastClaim = args
      return { data: claim, error: null }
    },
  }
  return { state, supabaseAdmin }
}

const input = {
  provider: 'stripe', disputeId: 'dp_1', orderNumber: 'OSR-1', paymentId: 'pi_1',
  status: 'needs_response', reason: 'fraudulent', amountPence: 2599, currency: 'GBP',
  evidenceDueBy: '2026-12-10T00:00:00.000Z',
}

function binding({ db, sendEmail }) {
  return loadDisputes({
    supabaseAdmin: db.supabaseAdmin,
    escapeHtml: value => String(value ?? ''),
    OWNER_EMAIL: 'owner@example.test',
    sendEmail,
    isResolvedDispute: status => ['won', 'lost', 'resolved', 'cancelled', 'charge_refunded', 'prevented', 'warning_closed'].includes(String(status).toLowerCase()),
  })
}

test('a new dispute sends one owner alert with the evidence deadline and records it as sent', async () => {
  const sent = []
  const db = statefulDb()
  const { recordAndNotifyDispute } = binding({ db, sendEmail: async message => { sent.push(message) } })
  await recordAndNotifyDispute(input)
  assert.equal(sent.length, 1)
  assert.match(sent[0].subject, /needs_response/)
  assert.match(sent[0].subject, /OSR-1/)
  assert.match(sent[0].html, /10 December 2026/)
  assert.equal(db.state.row.alert_status, 'sent')
  assert.equal(db.state.row.alert_for_status, 'needs_response')
  assert.equal(db.state.row.alert_error, null)
})

test('duplicate webhooks for the same status do not send or claim another alert', async () => {
  const sent = []
  const db = statefulDb()
  const { recordAndNotifyDispute } = binding({ db, sendEmail: async message => { sent.push(message) } })
  await recordAndNotifyDispute(input)
  const claims = db.state.claims
  await recordAndNotifyDispute({ ...input, reason: null, amountPence: null })
  assert.equal(sent.length, 1)
  assert.equal(db.state.claims, claims)
})

test('a new status gets its own alert even after the previous status was notified', async () => {
  const sent = []
  const db = statefulDb()
  const { recordAndNotifyDispute } = binding({ db, sendEmail: async message => { sent.push(message) } })
  await recordAndNotifyDispute(input)
  await recordAndNotifyDispute({ ...input, status: 'under_review' })
  assert.equal(sent.length, 2)
  assert.match(sent[1].subject, /under_review/)
  assert.equal(db.state.row.alert_for_status, 'under_review')
})

test('a failed alert is recorded as failed and can be retried successfully', async () => {
  const db = statefulDb()
  let attempts = 0
  const sendEmail = async () => { attempts++; if (attempts === 1) throw Error('email outage') }
  const { recordAndNotifyDispute, retryDisputeAlert } = binding({ db, sendEmail })
  await recordAndNotifyDispute(input)
  assert.equal(db.state.row.alert_status, 'failed')
  assert.match(db.state.row.alert_error, /email outage/)
  // The caller can see the failed state through the recovery list.
  const retried = await retryDisputeAlert({ ...db.state.row, provider: 'stripe', dispute_id: 'dp_1' })
  assert.equal(retried.sent, true)
  assert.equal(db.state.row.alert_status, 'sent')
  assert.equal(attempts, 2)
})

test('a claimed alert cannot be sent twice by a concurrent worker', async () => {
  const sent = []
  const db = statefulDb({ claim: false })
  const { retryDisputeAlert } = binding({ db, sendEmail: async message => { sent.push(message) } })
  const result = await retryDisputeAlert({ ...input, dispute_id: 'dp_1' })
  assert.deepEqual(result, { sent: false, already: true })
  assert.equal(sent.length, 0)
})

test('the back-office state follows the current dispute status, not the last sent status', () => {
  const { disputeAlertState } = binding({ db: statefulDb(), sendEmail: async () => {} })
  assert.equal(disputeAlertState({
    status: 'under_review', alert_status: 'sent', alert_for_status: 'needs_response',
  }), 'pending')
  assert.equal(disputeAlertState({
    status: 'needs_response', alert_status: 'sent', alert_for_status: 'needs_response',
  }), 'sent')
  assert.equal(disputeAlertState({
    status: 'needs_response', alert_status: 'failed', alert_for_status: 'needs_response',
    alert_error: 'outage',
  }), 'failed')
  assert.equal(disputeAlertState({
    status: 'needs_response', alert_status: 'sending', alert_for_status: 'needs_response',
    alert_attempted_at: new Date().toISOString(),
  }), 'sending')
  assert.equal(disputeAlertState({
    status: 'needs_response', alert_status: 'sending', alert_for_status: 'needs_response',
    alert_attempted_at: new Date(Date.now() - 20 * 60 * 1000).toISOString(),
  }), 'timed_out')
})

test('a late failure from an older claim cannot overwrite the newer retry', async () => {
  const db = statefulDb()
  db.state.row = {
    id: 'd1', provider: 'stripe', dispute_id: 'dp_1', status: 'needs_response',
    alert_status: 'sent', alert_for_status: 'needs_response',
    alert_sent_at: '2026-12-01T09:00:00.000Z', alert_claim_id: null,
  }
  let signalFirstSend
  let releaseFirst
  const firstSendStarted = new Promise(resolve => { signalFirstSend = resolve })
  const firstGate = new Promise(resolve => { releaseFirst = resolve })
  let attempts = 0
  const sendEmail = async () => {
    attempts++
    if (attempts === 1) {
      signalFirstSend()
      await firstGate
      throw Error('late transport failure')
    }
  }
  const { retryDisputeAlert } = binding({ db, sendEmail })

  const first = retryDisputeAlert({ ...input, dispute_id: 'dp_1' })
  await firstSendStarted
  assert.equal(db.state.row.alert_claim_id, 'claim-1')

  // The first attempt outlives the retry window and is reclaimed.
  db.state.row.alert_attempted_at = new Date(Date.now() - 20 * 60 * 1000).toISOString()
  const second = await retryDisputeAlert({ ...input, dispute_id: 'dp_1' })
  assert.equal(second.sent, true)
  const currentClaim = db.state.row.alert_claim_id
  assert.equal(currentClaim, 'claim-2')
  assert.equal(db.state.row.alert_status, 'sent')

  releaseFirst()
  const late = await first
  assert.equal(late.sent, false)
  assert.equal(db.state.row.alert_status, 'sent', 'the late failure does not replace the newer success')
  assert.equal(db.state.row.alert_claim_id, currentClaim)
  assert.equal(db.state.row.alert_error, null)
  assert.equal(attempts, 2)
})

test('a new dispute status with no send attempt is shown as pending and can be sent', async () => {
  const sent = []
  const db = statefulDb()
  const { recordAndNotifyDispute, retryDisputeAlert } = binding({
    db, sendEmail: async message => { sent.push(message) },
  })
  await recordAndNotifyDispute(input)
  assert.equal(db.state.row.alert_status, 'sent')

  // The status changed, but the process died before claiming the new alert.
  db.state.row = {
    ...db.state.row,
    status: 'under_review',
    alert_status: 'sent',
    alert_for_status: 'needs_response',
  }
  const { disputeAlertState } = binding({ db, sendEmail: async () => {} })
  assert.equal(disputeAlertState(db.state.row), 'pending')

  const retried = await retryDisputeAlert({ ...db.state.row, ...input, status: 'under_review' })
  assert.equal(retried.sent, true)
  assert.equal(sent.length, 2)
  assert.equal(db.state.row.alert_for_status, 'under_review')
  assert.equal(db.state.row.alert_status, 'sent')
})

// ── SQL claim semantics ────────────────────────────────────────────────────
let pg
before(async () => {
  pg = new PGlite()
  await pg.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb);
    create or replace function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
  `)
  await pg.exec(read('supabase/schema.sql'))
  await pg.exec(read('supabase/migrations/2026-11-25-payment-disputes.sql'))
  await pg.exec(read('supabase/migrations/2026-11-30-dispute-alert-outbox.sql'))
  await pg.exec(read('supabase/migrations/2026-12-01-dispute-alert-claim-token.sql'))
})
after(async () => { await pg?.close() })

const claim = (status = 'needs_response') => pg.query(
  'select claim_dispute_alert($1,$2,$3) claimed', ['stripe', 'dp_sql', status],
)

test('claim_dispute_alert deduplicates a status, allows a new status and re-claims failures', async () => {
  await pg.query(`insert into payment_disputes(provider,dispute_id,status) values('stripe','dp_sql','needs_response')`)
  assert.equal((await claim()).rows[0].claimed, true)
  assert.equal((await claim()).rows[0].claimed, false)
  await pg.query("update payment_disputes set status='under_review' where dispute_id='dp_sql'")
  assert.equal((await claim('under_review')).rows[0].claimed, true)
  await pg.query("update payment_disputes set alert_status='failed', alert_error='outage' where dispute_id='dp_sql'")
  assert.equal((await claim('under_review')).rows[0].claimed, true)
})

test('a crashed sending claim is reclaimable only after the retry window', async () => {
  await pg.query("update payment_disputes set alert_status='sending', alert_for_status='under_review', alert_attempted_at=now() where dispute_id='dp_sql'")
  assert.equal((await claim('under_review')).rows[0].claimed, false)
  await pg.query("update payment_disputes set alert_attempted_at=now()-interval '20 minutes' where dispute_id='dp_sql'")
  assert.equal((await claim('under_review')).rows[0].claimed, true)
})

const claimV2 = (status = 'needs_response') => pg.query(
  'select claim_dispute_alert_v2($1,$2,$3) result', ['stripe', 'dp_v2', status],
)

test('claim v2 returns a fence token and reclaims a timed-out attempt with a new token', async () => {
  await pg.query(`insert into payment_disputes(provider,dispute_id,status)
    values('stripe','dp_v2','needs_response')`)
  const first = (await claimV2()).rows[0].result
  assert.equal(first.claimed, true)
  assert.ok(first.claim_id)
  const duplicate = (await claimV2()).rows[0].result
  assert.equal(duplicate.claimed, false)
  assert.equal(duplicate.claim_id, null)

  await pg.query("update payment_disputes set status='under_review' where dispute_id='dp_v2'")
  const nextStatus = (await claimV2('under_review')).rows[0].result
  assert.equal(nextStatus.claimed, true)
  assert.notEqual(nextStatus.claim_id, first.claim_id)

  await pg.query(`update payment_disputes set alert_status='sending',
    alert_for_status='under_review', alert_attempted_at=now()-interval '20 minutes'
    where dispute_id='dp_v2'`)
  const reclaimed = (await claimV2('under_review')).rows[0].result
  assert.equal(reclaimed.claimed, true)
  assert.notEqual(reclaimed.claim_id, nextStatus.claim_id)
})

test('two concurrent claims for one dispute status produce exactly one sender', async () => {
  await pg.query("update payment_disputes set status='concurrent', alert_status='pending' where dispute_id='dp_v2'")
  const results = await Promise.all([claimV2('concurrent'), claimV2('concurrent')])
  assert.equal(results.map(result => result.rows[0].result.claimed).filter(Boolean).length, 1)
})

test('the displayed alert state matches the stored row for current, sent and changed statuses', async () => {
  const { disputeAlertState } = loadDisputes({
    supabaseAdmin: {}, escapeHtml: value => value, OWNER_EMAIL: 'owner@example.test',
    sendEmail: async () => {}, isResolvedDispute: () => false,
  })
  await pg.query(`update payment_disputes set status='needs_response',
    alert_status='sending', alert_for_status='needs_response', alert_attempted_at=now()
    where dispute_id='dp_v2'`)
  let row = (await pg.query("select * from payment_disputes where dispute_id='dp_v2'")).rows[0]
  assert.equal(disputeAlertState(row), 'sending')

  await pg.query(`update payment_disputes set alert_status='sent',
    alert_sent_at=now(), alert_error=null where dispute_id='dp_v2'`)
  row = (await pg.query("select * from payment_disputes where dispute_id='dp_v2'")).rows[0]
  assert.equal(disputeAlertState(row), 'sent')

  await pg.query("update payment_disputes set status='under_review' where dispute_id='dp_v2'")
  row = (await pg.query("select * from payment_disputes where dispute_id='dp_v2'")).rows[0]
  assert.equal(disputeAlertState(row), 'pending', 'an old sent alert is not the new status alert')
})

test('the payment recovery list exposes the derived alert state for the back office', () => {
  const route = read('app/api/admin/payment-recovery/route.js')
  const page = read('admin/pages/settings/PaymentRecovery.jsx')
  assert.match(route, /disputeAlertState/)
  assert.match(route, /alert_retryable/)
  assert.match(page, /alert_retryable/)
  assert.match(page, /timed_out/)
  assert.match(page, /重试通知/)
})
