import test from 'node:test'
import assert from 'node:assert/strict'
import pilot from '../../contracts/sync/v1/pilot.json' with {type:'json'}
import {submit, records, digest} from './protocol.ts'

const actor = pilot.steps[0].principal
const fresh = () => ({ownerUid:actor.uid,workspaceId:actor.workspaceId,changes:[]})
const now = Date.parse('2026-12-14T02:00:00Z')
test('Windows and Android v1 trace survives restart after lost receipt', async()=>{
  let j = fresh()
  for (const step of pilot.steps) {
    const result = await submit(j,step.principal,pilot.operations[step.operation],now)
    assert.deepEqual(result,step.expected,step.operation)
    if (step.loseReply) j = JSON.parse(JSON.stringify(j))
  }
  const rows = records(j), task = rows.get('T1'), f = rows.get('F1').fields
  assert.equal(rows.size,4)
  assert.equal(task.fields.title,'Algebra')
  assert.equal(task.fields.completed,true)
  assert.deepEqual({changes:j.changes.length,taskRevision:task.revision,taskDeleted:task.deleted,
    plannerTaskId:rows.get('P1').fields.taskId,
    focusSeconds:(Date.parse(f.end)-Date.parse(f.start)-f.breaks.reduce((n,b)=>
      n+Date.parse(b.end)-Date.parse(b.start),0))/1000},pilot.final)
})
test('no nested or rich local fields, forged links, future time, unknown versions or changed bytes',async()=>{
  const j=fresh()
  await submit(j,actor,pilot.operations.subject)
  for (const key of ['note','pdf','chat','token','ocr','ink','pairKey','total']) {
    const op=structuredClone(pilot.operations.past)
    op.changedFields.breaks[0][key]='CANARY'
    op.payloadDigest=await digest(op)
    assert.equal((await submit(j,pilot.steps[6].principal,op)).status,'invalid')
  }
  for (const [patch,status] of [[{title:'<img>'},'invalid'],[{title:'x'.repeat(121)},'invalid'],
    [{subjectId:'missing'},'link'],[{title:{note:'CANARY'}},'invalid']]) {
    const op=structuredClone(pilot.operations.task)
    Object.assign(op.changedFields,patch)
    op.payloadDigest=await digest(op)
    assert.equal((await submit(j,actor,op)).status,status)
  }
  const op=pilot.operations.task
  assert.equal((await submit(j,actor,{...op,operationId:'swap'})).status,'digest')
  assert.equal((await submit(j,actor,{...op,protocolVersion:2})).status,'version')
  assert.equal((await submit(j,pilot.steps[6].principal,pilot.operations.past,0)).status,'invalid')
  assert.equal(j.changes.length,1)
})

import compatibility from '../../contracts/sync/v1/compatibility.json' with {type:'json'}
test('future or malformed envelopes cannot reserve IDs, advance state or disclose version across owners',async()=>{
  const journal=fresh()
  for (const step of compatibility.steps) {
    const op=compatibility.operations[step.operation]
    assert.equal(op.payloadDigest,await digest(op))
    const before=structuredClone(journal)
    assert.deepEqual(await submit(journal,step.principal,op,now),step.expected)
    if (step.expected.status!=='accepted') assert.deepEqual(journal,before)
  }
  assert.equal(journal.changes.length,compatibility.final.changes)
})
