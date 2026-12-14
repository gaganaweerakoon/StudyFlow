import test from 'node:test'
import assert from 'node:assert/strict'
import {sharedDatabases as db} from '../../src/sync/environment.ts'
import {createSharedQuota} from './quota.mjs'

test('group aggregates per-database usage and alerts at seventy and ninety percent', () => {
  const now = Date.UTC(2026,11,14)
  const quota = createSharedQuota({now:() => now})
  assert.deepEqual(quota.diagnostic().limits,{reads:50_000,writes:40_000,updates:50_000})
  assert.equal(quota.charge(db.A,{reads:10_000}),true)
  assert.equal(quota.observe(db.B,now,{reads:20_000}),true)
  assert.equal(quota.observe(db.C,now,{reads:5_000}),true)
  assert.equal(quota.diagnostic().level,'70%')
  assert.equal(quota.observe(db.B,now,{reads:30_000}),true)
  quota.observe(db.B,now,{reads:20_000})
  quota.observe(db.C,now,{reads:5_000})
  assert.equal(quota.diagnostic().used.reads,45_000)
  assert.equal(quota.diagnostic().level,'90%')
  assert.equal(quota.charge(db.A,{reads:5_001}),false)
  assert.equal(quota.charge(db.B,{writes:1}),false)
  assert.equal(quota.diagnostic().level,'exhausted')
})

test('hard write and update limits reset only when the UTC bucket advances', () => {
  const start = Date.UTC(2026,11,14)
  let now = start + 1
  const quota = createSharedQuota({
    allowances:{reads:100,writes:10,updates:20},
    now:() => now,
  })
  assert.equal(quota.charge(db.A,{writes:10}),true)
  assert.equal(quota.diagnostic().level,'exhausted')
  now = start
  assert.equal(quota.charge(db.C,{reads:1}),false)
  now = quota.diagnostic().resetAt
  assert.deepEqual(quota.diagnostic().used,{reads:0,writes:0,updates:0})
  assert.equal(quota.observe(db.B,start,{writes:10}),false)
  assert.equal(quota.charge(db.B,{updates:19}),true)
  assert.equal(quota.diagnostic().level,'90%')
  assert.equal(quota.observe(db.C,now,{updates:1}),true)
  assert.equal(quota.charge(db.A,{reads:1}),false)
  assert.throws(() => quota.charge('(default)',{reads:1}),/Invalid quota/)
  assert.throws(() => quota.charge(db.A,{writes:-1}),/Invalid quota/)
})
