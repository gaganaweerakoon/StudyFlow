import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {submit,digest,validate} from './protocol.ts'
import {Sessions} from '../account/session.ts'
import {tsImport} from 'tsx/esm/api'
const {prepareStudySync}=await tsImport('./study.ts',import.meta.url)
import pilot from '../../contracts/sync/v1/pilot.json' with {type:'json'}
import assistant from '../../contracts/sync/v1/manual-focus.json' with {type:'json'}

test('preserve the 21 Kotlin expectations byte for byte',()=>{
  assert.equal(pilot.steps.length,21)
  assert.equal(createHash('sha256').update(readFileSync(new URL('../../contracts/sync/v1/pilot.json',import.meta.url))).digest('hex'),
    'e8d7f91e3805692bdcf5e59b70248f154d64cb923633c3335e04400a4e603130')
})
test('D and E projection keeps private data and snapshot revisions local',async()=>{
  const sessions=new Sessions()
  const s=sessions.open({project:'demo-studyflow',uid:'ownerA',workspace:'pilot1',device:'pc1',googleSub:'private'})
  const owner={ownerUid:s.uid,workspaceId:s.workspace,project:s.project}
  let study={...owner,revision:4,subjects:['S1'],tasks:[],history:[],blocks:[],receipts:[],goals:[]}
  let journal={ownerUid:s.uid,workspaceId:s.workspace,changes:[pilot.operations.subject]}
  const run=async(operationId,action)=>{
    const result=await prepareStudySync(sessions,s,study,journal,{...owner,baseRevision:study.revision,
      action,operationId},Date.parse(assistant.operation.createdAt))
    assert.equal(result.status,'prepared')
    assert.doesNotMatch(JSON.stringify(result.operation),/CANARY|private|grant|approval|note|pip|alarm|request/)
    journal=result.journal
    study=result.next
    return result.operation
  }
  const past={...pilot.operations.past.changedFields,source:'pip',grant:'CANARY'}
  const op=await run('manual1',{kind:'record',id:'F1',past})
  assert.deepEqual(op,assistant.operation)
  const actor={uid:s.uid,workspaceId:s.workspace,deviceId:s.device}
  assert.deepEqual(await submit(journal,actor,op,Date.parse(op.createdAt)),assistant.expected)
  assert.equal(study.history[0].versions[0].source,'pip')
  assert.equal(study.revision,5)
  const task=await run('t1',{kind:'createTask',task:{id:'T1',subjectId:'S1',title:'Vectors',status:'todo',
    priority:'high',estimatedMinutes:20,description:'CANARY',subtasks:[],dueDate:'',dueLabel:''}})
  assert.deepEqual(task.changedFields,pilot.operations.task.changedFields)
  const block=await run('p1',{kind:'schedule',block:{id:'P1',title:'Vectors',subjectId:'S1',linkedTaskId:'T1',
    date:'2026-12-15',startHour:8.5,durationHours:0.5,zone:'Asia/Colombo',notes:'CANARY',alarms:['CANARY']}})
  assert.deepEqual(block.changedFields,pilot.operations.planner.changedFields)
  assert.equal((await run('done',{kind:'complete',id:'T1'})).baseRevision,1)
  assert.equal(study.revision,8)
  await run('cancel',{kind:'cancel',id:'F1'})
  const undo=await prepareStudySync(sessions,s,study,journal,{...owner,baseRevision:study.revision,
    operationId:'undo',action:{kind:'undo',id:'F1'}},Date.parse(op.createdAt))
  assert.equal(undo.status,'local-review')
  assert.equal(undo.next.history[0].versions.at(-1).source,'pip')
  assert.equal(undo.operation,undefined)
})
test('new schemas pause before parsing and Planner occurrence keys survive moves',async()=>{
  assert.equal(await validate({protocolVersion:2,unknown:true}),'version')
  const journal={ownerUid:'ownerA',workspaceId:'pilot1',changes:[pilot.operations.subject,pilot.operations.task]}
  const actor=pilot.steps[0].principal
  const create=async(id,date,exceptions=[])=>{
    const op=structuredClone(pilot.operations.planner)
    op.operationId=op.entityId=id
    Object.assign(op.changedFields,{taskId:null,seriesId:'s',recurrence:'weekly',originalDate:'2026-12-15',date,exceptionIds:exceptions})
    op.payloadDigest=await digest(op)
    return (await submit(journal,actor,op)).status
  }
  assert.equal((await submit(journal,actor,pilot.operations.planner)).status,'accepted')
  const clone={...pilot.operations.planner,entityId:'copy',operationId:'copy'}
  clone.payloadDigest=await digest(clone)
  assert.equal((await submit(journal,actor,clone)).status,'link')
  assert.equal(await create('p1','2026-12-16',['T1']),'link')
  assert.equal(await create('p1','2026-12-16'),'accepted')
  assert.equal(await create('p2','2026-12-17'),'link')
})
