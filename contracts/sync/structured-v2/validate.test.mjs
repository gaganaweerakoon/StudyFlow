import test from 'node:test'
import assert from 'node:assert/strict'
import vectors from './vectors.json' with {type:'json'}
import v1 from '../v1/pilot.json' with {type:'json'}
import {validate as validateV1} from '../../../src/sync/protocol.ts'
import {localResourceAvailability,previewTaskRemoval,validateCandidate,validateTransition} from './validate.mjs'

const {candidate,now} = vectors
const owner = candidate.owner
const options = {enabled:true,now}
const fresh = () => structuredClone(candidate)
const record = (snapshot,id) => snapshot.records.find(row => row.id === id)
const valid = {status:'valid'}

test('separate explicit opt-in and exact verified owner fence',async () => {
  assert.deepEqual(validateCandidate(candidate,owner),{status:'disabled'})
  assert.deepEqual(validateCandidate(candidate,owner,options),valid)
  assert.match(record(candidate,'subject-1').title,/ශ්‍රී/u)
  for (const field of ['project','uid','workspace']) {
    assert.deepEqual(validateCandidate(candidate,{...owner,[field]:'other'},options),{status:'denied'})
  }
  assert.deepEqual(validateCandidate({...candidate,schemaVersion:1},owner,options),{status:'version'})
  assert.deepEqual(validateCandidate({...candidate,schemaVersion:3},owner,options),{status:'version'})
  assert.deepEqual(validateCandidate(v1.operations.subject,owner,options),{status:'version'})
  assert.equal(await validateV1(v1.operations.subject),undefined)
  assert.equal(await validateV1({...v1.operations.subject,protocolVersion:2}),'version')
  assert.deepEqual(validateCandidate({...candidate,enabled:true},owner),{status:'disabled'})
})

test('portable negative vectors reject corrupt links and hidden fields without echoing them',() => {
  for (const {id,patch,status} of vectors.negativePatches) {
    const snapshot = fresh()
    Object.assign(record(snapshot,id),patch)
    assert.deepEqual(validateCandidate(snapshot,owner,options),{status},JSON.stringify({id,patch}))
    assert.equal(JSON.stringify(validateCandidate(snapshot,owner,options)).includes('CANARY'),false)
  }
  const snapshot = fresh()
  record(snapshot,'task-1').subjectId = 'subjectFromAnotherOwner'
  assert.deepEqual(validateCandidate(snapshot,owner,options),{status:'link'})
  record(snapshot,'task-1').title = 'Private direction override \u202E'
  assert.deepEqual(validateCandidate(snapshot,owner,options),{status:'invalid'})
})

test('bounds Unicode bytes, record counts and facts outside the owner snapshot',() => {
  const snapshot = fresh()
  const extra = remaining => Array.from({length:remaining},(_,index) => ({
    type:'card',id:`card-extra-${index}`,deckId:'deck-1',front:'測'.repeat(240),back:'測'.repeat(240),
  }))
  snapshot.records.push(...extra(110))
  assert.deepEqual(validateCandidate(snapshot,owner,options),{status:'invalid'})
  snapshot.records = [...candidate.records,...extra(257)]
  assert.deepEqual(validateCandidate(snapshot,owner,options),{status:'invalid'})
  snapshot.records = [...candidate.records,structuredClone(record(candidate,'task-1'))]
  assert.deepEqual(validateCandidate(snapshot,owner,options),{status:'conflict'})
  assert.deepEqual(validateCandidate(candidate,owner,{...options,now:0}),{status:'link'})
})

test('preview and explicitly detach exact task dependencies without dropping the plan or historical credit',() => {
  assert.deepEqual(previewTaskRemoval(candidate,owner,'task-1',options),{status:'preview',links:vectors.taskPreview})
  assert.deepEqual(previewTaskRemoval(candidate,{...owner,uid:'ownerB'},'task-1',options),{status:'denied'})
  const next = fresh()
  next.records = next.records.filter(row => row.id !== 'task-1' && row.id !== 'subtask-1')
  next.retiredIds = ['task-1','subtask-1']
  assert.deepEqual(validateTransition(candidate,next,owner,options),{status:'link'})
  record(next,'planned-task').taskId = null
  record(next,'focus-1').taskId = null
  Object.assign(record(next,'milestone-1'),{taskId:null,done:true})
  assert.deepEqual(validateTransition(candidate,next,owner,options),valid)
  assert.deepEqual(record(next,'planned-unrelated'),record(candidate,'planned-unrelated'))
  assert.deepEqual(record(next,'focus-1').breaks,record(candidate,'focus-1').breaks)

  const swept = structuredClone(next)
  swept.records = swept.records.filter(row => row.id !== 'planned-task')
  swept.retiredIds.push('planned-task')
  assert.deepEqual(validateTransition(candidate,swept,owner,options),{status:'conflict'})
  assert.deepEqual(validateTransition(next,candidate,owner,options),{status:'conflict'})
})

test('series keeps its original occurrence key and reserves removed IDs',() => {
  const movedAgain = fresh()
  Object.assign(record(movedAgain,'planned-move'),{date:'2026-12-29',wallTime:'11:30'})
  assert.deepEqual(validateTransition(candidate,movedAgain,owner,options),valid)
  record(movedAgain,'planned-move').originalDate = '2026-12-31'
  assert.deepEqual(validateCandidate(movedAgain,owner,options),valid)
  assert.deepEqual(validateTransition(candidate,movedAgain,owner,options),{status:'conflict'})

  const duplicated = fresh()
  duplicated.records.push({...record(candidate,'planned-remove'),id:'planned-duplicate'})
  record(duplicated,'series-1').exceptionIds.push('planned-duplicate')
  assert.deepEqual(validateCandidate(duplicated,owner,options),{status:'link'})
  const restored = fresh()
  record(restored,'planned-remove').state = 'scheduled'
  record(restored,'series-1').exceptionIds.pop()
  assert.deepEqual(validateCandidate(restored,owner,options),valid)
  assert.deepEqual(validateTransition(candidate,restored,owner,options),{status:'conflict'})
})

test('append future question and key versions while keeping historical attempt and review facts',() => {
  const next = fresh()
  next.records.push(
    {...record(next,'question-2-v'),id:'question-3-v',version:3,prompt:'Choose a unit magnitude.'},
    {...record(next,'answer-3-v'),id:'answer-4-v',version:1,questionVersionId:'question-3-v'},
  )
  Object.assign(record(next,'question-1'),{currentVersionId:'question-3-v',currentAnswerVersionId:'answer-4-v'})
  assert.deepEqual(validateTransition(candidate,next,owner,options),valid)
  assert.deepEqual(record(next,'attempt-1'),record(candidate,'attempt-1'))
  for (const [id,change] of [
    ['question-1-v',{prompt:'New wording'}],
    ['answer-1-v',{response:{optionIds:['b'],shortText:null}}],
    ['attempt-1',{submittedAt:'2026-12-30T19:00:00.000Z'}],
    ['review-1',{rating:'easy'}],
  ]) {
    const changed = structuredClone(next)
    Object.assign(record(changed,id),change)
    assert.deepEqual(validateCandidate(changed,owner,options),valid)
    assert.deepEqual(validateTransition(candidate,changed,owner,options),{status:'conflict'})
  }
})

test('resource availability is local to the verified workspace and carries no local locator',() => {
  const registry = {owner,availableIds:['resource-note']}
  assert.deepEqual(localResourceAvailability(candidate,owner,registry,options),
    {status:'resolved',resources:vectors.availability})
  assert.deepEqual(localResourceAvailability(candidate,owner,{...registry,owner:{...owner,uid:'ownerB'}},options),
    {status:'denied'})
  assert.deepEqual(localResourceAvailability(candidate,owner,{...registry,path:'C:/Private'},options),
    {status:'denied'})
})

test('task approval matches the exact private snapshot and cannot sweep unrelated rows',async()=>{
  const {prepareTaskRemoval}=await import('./validate.mjs')
  const apply=approval=>prepareTaskRemoval(candidate,owner,'task-1',approval,options)
  const approval={confirmed:true,taskId:'task-1',links:vectors.taskPreview,reviewedSnapshot:fresh()}
  for (const patch of [{confirmed:false},{links:[]},{taskId:'task-2'},{reviewedSnapshot:{}}])
    assert.deepEqual(apply({...approval,...patch}),{status:'review'})
  const {status,next}=apply(approval)
  assert.equal(status,'prepared')
  assert.equal(record(next,'focus-1').taskId,null)
  assert.equal(record(next,'milestone-1').done,true)
  assert.equal(record(candidate,'focus-1').taskId,'task-1')
  next.retiredIds.push('planned-unrelated')
  next.records=next.records.filter(r=>r.id!=='planned-unrelated')
  assert.deepEqual(validateTransition(candidate,next,owner,options),{status:'conflict'})
})

test('reject conventional local paths and multiline titles',()=>{
  for (const title of ['C:\\Private\\CANARY.pdf','/home/synthetic/CANARY.txt','One\u2028Two','One\u2029Two']) {
    const next=fresh()
    record(next,'subject-1').title=title
    assert.deepEqual(validateCandidate(next,owner,options),{status:'invalid'})
  }
})
