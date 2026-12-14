import test from 'node:test'
import assert from 'node:assert/strict'
import {Sessions} from '../../src/account/session.ts'
import {digest} from '../../src/sync/protocol.ts'
import {createLanTestPair,establishLanChannels} from '../../src/sync/lan/test-support.mjs'
import {reviewedSeed} from './seed.mjs'
import v1 from '../../contracts/sync/v1/pilot.json' with {type:'json'}

const selection = entityId => [{kind:'cloud'},[entityId]]

async function mount(t, operations, {onRead = row => row} = {}) {
  const {host,client}=await createLanTestPair()
  t.after(()=>{host.close();client.close()})
  const {hostChannel}=await establishLanChannels(host,client)
  const sessions=new Sessions()
  const owner=sessions.open({project:'demo-studyflow',uid:'ownerA',workspace:'pilot1',device:'pc1',googleSub:'synthetic'})
  const pair={kind:'peer',peerId:'phone1',pairId:hostChannel.pairId}
  const [source]=selection()
  const row={revision:1,data:{
    version:1,project:owner.project,activation:2,mode:pair,
    journal:{ownerUid:owner.uid,workspaceId:owner.workspace,changes:operations.map(entry=>entry.operation)},
    local:[],reviews:[],
    routes:[{route:source,cursor:operations.length,entries:operations},
      {route:pair,cursor:0,entries:[],provisional:[]}],
  }}
  let target, reads=0
  const store={async read(){return structuredClone(target)},async readReplica(){
    return structuredClone(onRead(row,++reads))
  },async seed(expected, prior, value, check){
    check()
    assert.equal(expected,row.revision)
    assert.equal(prior,0)
    target={data:value,revision:1}
    return 1
  }}
  return {pair,source,baseline:reviewedSeed(sessions,owner,hostChannel,store),readTarget:()=>target}
}

function entry(operation,sequence,revision=1) {
  return {operation,sequence,revision}
}

async function operation(input, patch, fields) {
  const value = {...structuredClone(input),...patch}
  if (fields) value.changedFields = fields
  value.payloadDigest = await digest(value)
  return value
}

test('a source tombstone added between preview recheck and native seed blocks the write', async t=>{
  const subject=v1.operations.subject
  const deleted=await operation(subject,{operationId:'subject-removed',action:'delete',baseRevision:1},{})
  const {pair,source,baseline,readTarget}=await mount(t,[entry(subject,1)],{onRead(row, count){
    if (count===3) {
      row.revision++
      row.data.routes[0].entries.push(entry(deleted,2,2))
      row.data.routes[0].cursor++
      row.data.journal.changes.push(deleted)
    }
    return row
  }})
  const preview=await baseline.preview({pair,source,entityIds:[subject.entityId]})
  await assert.rejects(baseline.approve(preview),/deleted|changed|stale/)
  assert.equal(readTarget(),undefined)
})

test('baseline dependency preview includes supported recurrence exceptions', async t=>{
  const {subject,planner}=v1.operations
  const recurrence={...planner.changedFields,taskId:null,seriesId:'series-1',recurrence:'weekly',exceptionIds:[]}
  const prior=await operation(planner,{operationId:'P2-created',entityId:'P2'},
    {...recurrence,date:'2026-12-08',originalDate:'2026-12-08'})
  const selected=await operation(planner,{operationId:'P1-created'},
    {...recurrence,originalDate:recurrence.date,exceptionIds:[prior.entityId]})
  const {pair,source,baseline}=await mount(t,[entry(subject,1),entry(prior,2),entry(selected,3)])
  const preview=await baseline.preview({pair,source,entityIds:[selected.entityId]})
  assert.deepEqual(preview.affectedEntityIds,[subject.entityId,prior.entityId,selected.entityId])
})
